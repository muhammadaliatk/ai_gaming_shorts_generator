import { InjectQueue } from '@nestjs/bullmq';
import { HttpStatus, Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { AnimationMode, AssetKind, JobStage, JobStatus, Prisma, ProjectStatus } from '@prisma/client';
import { Queue } from 'bullmq';
import { promises as fs } from 'fs';
import * as path from 'path';
import { AnimationOrchestrator } from '../ai-providers/animation-orchestrator.service';
import { AppException } from '../common/errors/app.exception';
import { StorageService } from '../common/storage/storage.service';
import { APP_CONFIG, AppConfig } from '../config/configuration';
import { PrismaService } from '../prisma/prisma.service';
import { toJobView } from '../projects/project.mapper';
import { ProjectsService } from '../projects/projects.service';
import { MAX_VOICE_SECONDS } from '../uploads/uploads.service';
import { GENERATION_QUEUE, GenerationJobData } from './generation.constants';
import { GenerateVideoDto } from './dto/generate.dto';

const ENQUEUE_TIMEOUT_MS = 5000;

@Injectable()
export class GenerationService implements OnApplicationBootstrap {
  private readonly logger = new Logger(GenerationService.name);

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @InjectQueue(GENERATION_QUEUE) private readonly queue: Queue<GenerationJobData>,
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly storage: StorageService,
    private readonly animations: AnimationOrchestrator,
  ) {}

  /**
   * Validates the project, creates a GenerationJob row and enqueues it.
   * Idempotent: if a job is already active for the project it is returned
   * (with `created: false`) instead of starting a duplicate render.
   */
  async generate(userId: string, projectId: string, dto: GenerateVideoDto) {
    const project = await this.projects.getOwnedWithRelations(userId, projectId);

    const active = await this.prisma.generationJob.findFirst({
      where: { projectId, status: { in: [JobStatus.QUEUED, JobStatus.RUNNING] } },
    });
    if (active) return { created: false, job: toJobView(active) };

    const images = project.assets.filter((a) => a.kind === AssetKind.IMAGE);
    const audio = project.assets.find((a) => a.kind === AssetKind.AUDIO);
    const problems: string[] = [];
    if (images.length !== 5) problems.push(`Upload exactly 5 images (currently ${images.length}).`);
    if (!audio) problems.push('Record or upload your voice narration.');
    if (audio?.durationSec && audio.durationSec > MAX_VOICE_SECONDS + 0.25) {
      problems.push(
        `Your recording is ${audio.durationSec.toFixed(1)}s; it must be ${MAX_VOICE_SECONDS}s or less (speech is never cut).`,
      );
    }
    if (problems.length) {
      throw new AppException('PROJECT_INCOMPLETE', problems.join(' '), HttpStatus.UNPROCESSABLE_ENTITY, { problems });
    }

    const mode = dto.animationMode ?? project.animationMode;
    if (mode === AnimationMode.AI) {
      const available = await this.animations.availableAiProviders();
      if (!available.length) {
        throw new AppException(
          'AI_PROVIDER_UNAVAILABLE',
          'No AI image-to-video provider is configured and available. Choose "Cinematic" or "Both" ' +
            '(Both falls back to cinematic), or configure a provider - see README "AI providers".',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }
    }

    let job;
    try {
      job = await this.prisma.$transaction(async (tx) => {
        if (dto.animationMode && dto.animationMode !== project.animationMode) {
          await tx.project.update({ where: { id: projectId }, data: { animationMode: dto.animationMode } });
        }
        await tx.project.update({ where: { id: projectId }, data: { status: ProjectStatus.QUEUED } });
        return tx.generationJob.create({
          data: { projectId, animationMode: mode, stageMessage: 'Waiting for a worker' },
        });
      });
    } catch (err) {
      // Partial unique index "one active job per project" -> a concurrent request won the race.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const existing = await this.prisma.generationJob.findFirst({
          where: { projectId, status: { in: [JobStatus.QUEUED, JobStatus.RUNNING] } },
        });
        if (existing) return { created: false, job: toJobView(existing) };
      }
      throw err;
    }

    try {
      await withTimeout(
        this.queue.add(
          'generate',
          { generationJobId: job.id, projectId },
          {
            jobId: job.id, // BullMQ de-duplicates on jobId
            attempts: this.config.generation.maxAttempts,
            backoff: { type: 'exponential', delay: 15_000 },
            removeOnComplete: { age: 24 * 3600, count: 500 },
            removeOnFail: { age: 7 * 24 * 3600 },
          },
        ),
        ENQUEUE_TIMEOUT_MS,
      );
    } catch (err) {
      this.logger.error(`Could not enqueue job ${job.id}: ${(err as Error).message}`);
      await this.prisma.$transaction([
        this.prisma.generationJob.update({
          where: { id: job.id },
          data: {
            status: JobStatus.FAILED,
            stage: JobStage.FAILED,
            errorCode: 'QUEUE_UNAVAILABLE',
            errorMessage: 'The job queue (Redis) is unavailable. Start Redis and try again.',
            finishedAt: new Date(),
          },
        }),
        this.prisma.project.update({ where: { id: projectId }, data: { status: ProjectStatus.FAILED } }),
      ]);
      throw new AppException(
        'QUEUE_UNAVAILABLE',
        'The job queue (Redis) is unavailable. Start Redis (docker compose up -d) and try again.',
        HttpStatus.SERVICE_UNAVAILABLE,
        { jobId: job.id },
      );
    }
    return { created: true, job: toJobView(job) };
  }

  /**
   * On startup: fail DB jobs whose queue entry vanished (e.g. Redis was wiped)
   * and delete stale temp directories left behind by crashes.
   */
  async onApplicationBootstrap(): Promise<void> {
    void this.reconcile().catch((err: Error) => this.logger.warn(`Startup reconciliation skipped: ${err.message}`));
  }

  private async reconcile(): Promise<void> {
    const active = await this.prisma.generationJob.findMany({
      where: { status: { in: [JobStatus.QUEUED, JobStatus.RUNNING] } },
    });
    for (const j of active) {
      const qJob = await withTimeout(this.queue.getJob(j.id), ENQUEUE_TIMEOUT_MS);
      if (!qJob) {
        this.logger.warn(`Job ${j.id} is ${j.status} in DB but missing from the queue - marking failed`);
        await this.prisma.$transaction([
          this.prisma.generationJob.update({
            where: { id: j.id },
            data: {
              status: JobStatus.FAILED,
              stage: JobStage.FAILED,
              errorCode: 'JOB_LOST',
              errorMessage: 'The job was lost from the queue (Redis restarted without data). Please regenerate.',
              finishedAt: new Date(),
            },
          }),
          this.prisma.project.update({ where: { id: j.projectId }, data: { status: ProjectStatus.FAILED } }),
        ]);
      }
    }
    await this.cleanStaleTemp(24 * 3600 * 1000);
  }

  private async cleanStaleTemp(maxAgeMs: number): Promise<void> {
    const tempRoot = path.join(this.storage.root, 'temp');
    const cutoff = Date.now() - maxAgeMs;
    let entries: string[] = [];
    try {
      entries = await fs.readdir(tempRoot);
    } catch {
      return;
    }
    for (const name of entries) {
      if (name.startsWith('.')) continue;
      const full = path.join(tempRoot, name);
      try {
        const st = await fs.stat(full);
        if (st.isDirectory() && st.mtimeMs < cutoff) {
          await fs.rm(full, { recursive: true, force: true });
          this.logger.log(`Removed stale temp dir ${name}`);
        }
      } catch {
        /* ignore */
      }
    }
  }
}

async function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
