import { Inject, Injectable, Logger } from '@nestjs/common';
import { AssetKind, JobStage, JobStatus, Prisma, ProjectStatus } from '@prisma/client';
import { promises as fs } from 'fs';
import { AnimationOrchestrator, SceneAnimationResult } from '../ai-providers/animation-orchestrator.service';
import { StorageService } from '../common/storage/storage.service';
import { APP_CONFIG, AppConfig } from '../config/configuration';
import { PrismaService } from '../prisma/prisma.service';
import { VideoEngineClient } from '../video-engine/video-engine.client';
import {
  ComposeResult,
  PrepareImagesResult,
  SubtitlesResult,
  VoiceAnalysisResult,
} from '../video-engine/video-engine.types';
import { STAGE_RANGES, TARGET_DURATION_SEC, VOICE_DURATION_TOLERANCE_SEC } from './generation.constants';
import { PipelineError, toPipelineError } from './pipeline.errors';

const ACTIVE: JobStatus[] = [JobStatus.QUEUED, JobStatus.RUNNING];

/**
 * Runs one generation job end-to-end. Every progress value written here comes
 * from a real pipeline step (engine task progress / scene counts), never a timer.
 */
@Injectable()
export class GenerationPipeline {
  private readonly logger = new Logger(GenerationPipeline.name);

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly engine: VideoEngineClient,
    private readonly animations: AnimationOrchestrator,
  ) {}

  async run(jobId: string, attempt: number): Promise<void> {
    const job = await this.prisma.generationJob.findUnique({
      where: { id: jobId },
      include: { project: { include: { assets: true } } },
    });
    if (!job) {
      this.logger.warn(`Generation job ${jobId} no longer exists (project deleted?) - skipping`);
      return;
    }
    if (!ACTIVE.includes(job.status)) {
      this.logger.warn(`Generation job ${jobId} is ${job.status} - skipping`);
      return;
    }
    const project = job.project;
    const images = project.assets.filter((a) => a.kind === AssetKind.IMAGE).sort((a, b) => a.slot - b.slot);
    const audio = project.assets.find((a) => a.kind === AssetKind.AUDIO);
    if (images.length !== 5 || !audio) {
      throw new PipelineError('MISSING_ASSETS', 'Project needs exactly 5 images and a voice recording', false);
    }
    for (const a of [...images, audio]) {
      if (!(await this.storage.exists(a.storagePath))) {
        throw new PipelineError('FILE_MISSING', `Uploaded file "${a.originalName}" is missing from storage`, false);
      }
    }

    await this.prisma.$transaction([
      this.prisma.generationJob.update({
        where: { id: jobId },
        data: {
          status: JobStatus.RUNNING,
          attempts: attempt,
          startedAt: job.startedAt ?? new Date(),
          errorCode: null,
          errorMessage: null,
          errorDetails: Prisma.DbNull,
        },
      }),
      this.prisma.project.update({ where: { id: project.id }, data: { status: ProjectStatus.PROCESSING } }),
    ]);

    // Fresh, attempt-scoped work directory so retries never reuse half-written files.
    const workDir = this.storage.relative('temp', project.id, jobId);
    await fs.rm(this.storage.absolute(workDir), { recursive: true, force: true });
    await fs.mkdir(this.storage.absolute(workDir), { recursive: true });
    const runKey = `${jobId}-a${attempt}`;
    const warnings: string[] = [];
    const progress = new ProgressWriter(this.prisma, jobId);

    try {
      // 1. Voice: convert, measure, transcribe ---------------------------------
      await progress.stage(JobStage.ANALYZING_VOICE, 0, 'Converting and measuring your recording');
      const voice = await this.engine.runTask<VoiceAnalysisResult>(
        'voice-analyze',
        { audioPath: audio.storagePath, workDir, language: 'en' },
        {
          key: `${runKey}:voice`,
          timeoutMs: 20 * 60_000, // first run downloads the Whisper model
          onProgress: (f, m) => progress.stage(JobStage.ANALYZING_VOICE, f, m ?? 'Transcribing voice'),
        },
      );
      await this.prisma.uploadedAsset.update({ where: { id: audio.id }, data: { durationSec: voice.durationSec } });
      if (voice.durationSec > TARGET_DURATION_SEC + VOICE_DURATION_TOLERANCE_SEC) {
        throw new PipelineError(
          'VOICE_TOO_LONG',
          `Your recording is ${voice.durationSec.toFixed(1)} seconds, but the video is ${TARGET_DURATION_SEC} seconds. ` +
            'Speech is never cut automatically. Record or upload a recording of 60 seconds or less.',
          false,
          { voiceDurationSec: voice.durationSec, maxDurationSec: TARGET_DURATION_SEC },
        );
      }
      if (!voice.speechDetected) {
        warnings.push('No speech was detected in the recording; scenes are evenly timed and there are no subtitles.');
      }
      if (voice.durationSec < TARGET_DURATION_SEC - 1) {
        warnings.push(
          `Narration is ${voice.durationSec.toFixed(1)}s; the last ${(TARGET_DURATION_SEC - voice.durationSec).toFixed(1)}s of the video have no voice.`,
        );
      }

      // 2. Images: normalize + scene plan ------------------------------------
      await progress.stage(JobStage.PROCESSING_IMAGES, 0, 'Validating images and planning scenes');
      const prep = await this.engine.runTask<PrepareImagesResult>(
        'prepare-images',
        {
          imagePaths: images.map((i) => i.storagePath),
          workDir,
          segments: voice.segments,
          voiceDuration: voice.durationSec,
          targetDuration: TARGET_DURATION_SEC,
        },
        {
          key: `${runKey}:images`,
          timeoutMs: 5 * 60_000,
          onProgress: (f, m) => progress.stage(JobStage.PROCESSING_IMAGES, f, m ?? 'Processing images'),
        },
      );

      // 3. Animation per scene (AI / cinematic / fallback) --------------------
      await progress.stage(JobStage.GENERATING_ANIMATIONS, 0, 'Animating scenes');
      const clips = await this.animations.animateScenes({
        mode: job.animationMode,
        category: project.category,
        scenes: prep.scenes,
        workDir,
        jobId: runKey,
        onProgress: (f, m) => progress.stage(JobStage.GENERATING_ANIMATIONS, f, m),
      });
      const sceneReport = clips.map((c) => ({
        scene: c.sceneIndex + 1,
        kind: c.kind,
        provider: c.providerId,
        fallbackFrom: c.fallbackFrom ?? null,
        fallbackReason: c.fallbackReason ?? null,
        start: prep.scenes[c.sceneIndex].start,
        end: prep.scenes[c.sceneIndex].end,
        motion: c.kind === 'cinematic' ? prep.scenes[c.sceneIndex].motion : null,
      }));
      const fallbacks = clips.filter((c) => c.fallbackFrom);
      if (fallbacks.length) {
        warnings.push(
          `${fallbacks.length} of 5 scenes used cinematic animation because AI generation was unavailable or failed.`,
        );
      }
      await this.prisma.generationJob.update({
        where: { id: jobId },
        data: { sceneReport: sceneReport as Prisma.InputJsonValue },
      });

      // 4. Subtitles ------------------------------------------------------------
      let subs: SubtitlesResult | null = null;
      if (project.subtitlesEnabled && voice.speechDetected) {
        await progress.stage(JobStage.CREATING_SUBTITLES, 0, 'Creating subtitles');
        subs = await this.engine.runTask<SubtitlesResult>(
          'build-subtitles',
          { segments: voice.segments, workDir, totalDuration: TARGET_DURATION_SEC },
          {
            key: `${runKey}:subs`,
            timeoutMs: 5 * 60_000,
            onProgress: (f, m) => progress.stage(JobStage.CREATING_SUBTITLES, f, m ?? 'Rendering subtitle captions'),
          },
        );
      } else {
        await progress.stage(
          JobStage.CREATING_SUBTITLES,
          1,
          project.subtitlesEnabled ? 'Skipped: no speech detected' : 'Skipped: subtitles disabled',
        );
      }

      // 5. Final render -------------------------------------------------------
      await progress.stage(JobStage.RENDERING, 0, 'Rendering final video');
      const outputPath = this.storage.relative('output', project.id, 'gaming-short.mp4');
      const composed = await this.engine.runTask<ComposeResult>(
        'compose',
        {
          scenes: clips.map((c: SceneAnimationResult) => ({
            clipPath: c.clipPath,
            start: prep.scenes[c.sceneIndex].start,
            end: prep.scenes[c.sceneIndex].end,
          })),
          transitionDuration: prep.transitionDuration,
          voicePath: voice.normalizedAudioPath,
          voiceDuration: voice.durationSec,
          backgroundMusic: project.backgroundMusic,
          category: project.category,
          subtitleOverlayList: subs?.overlayListPath ?? null,
          workDir,
          outputPath,
          duration: TARGET_DURATION_SEC,
          seed: project.id,
        },
        {
          key: `${runKey}:compose`,
          timeoutMs: 45 * 60_000,
          onProgress: (f, m) => progress.stage(JobStage.RENDERING, f, m ?? 'Encoding MP4'),
        },
      );
      if (project.backgroundMusic && !composed.hasMusic) {
        warnings.push('Background music could not be added; the video contains narration only.');
      }

      // 6. Persist results ------------------------------------------------------
      const srtRel = this.storage.relative('output', project.id, 'subtitles.srt');
      if (subs) await fs.copyFile(this.storage.absolute(subs.srtPath), this.storage.absolute(srtRel));
      else await this.storage.deleteFile(srtRel);

      const summary = {
        ai: clips.filter((c) => c.kind === 'ai').length,
        cinematic: clips.filter((c) => c.kind === 'cinematic').length,
        providers: [...new Set(clips.map((c) => c.providerId))],
        musicSource: composed.musicSource,
      };
      const videoData = {
        jobId,
        storagePath: composed.outputPath,
        sizeBytes: BigInt(composed.sizeBytes),
        durationSec: composed.durationSec,
        width: composed.width,
        height: composed.height,
        fps: composed.fps,
        videoCodec: composed.videoCodec,
        audioCodec: composed.audioCodec,
        animationSummary: summary,
        transcript: voice.segments.map((s) => ({ start: s.start, end: s.end, text: s.text })) as Prisma.InputJsonValue,
        voiceDuration: voice.durationSec,
        hasMusic: composed.hasMusic,
        hasSubtitles: !!subs && subs.cues.length > 0,
      };
      await this.prisma.$transaction([
        this.prisma.generatedVideo.upsert({
          where: { projectId: project.id },
          create: { projectId: project.id, ...videoData },
          update: videoData,
        }),
        this.prisma.generationJob.update({
          where: { id: jobId },
          data: {
            status: JobStatus.COMPLETED,
            stage: JobStage.COMPLETED,
            progress: 100,
            stageMessage: 'Video ready',
            warnings,
            finishedAt: new Date(),
          },
        }),
        this.prisma.project.update({ where: { id: project.id }, data: { status: ProjectStatus.COMPLETED } }),
      ]);
      this.logger.log(`Job ${jobId} completed: ${composed.outputPath} (${summary.ai} AI / ${summary.cinematic} cinematic)`);
      await this.cleanup(project.id, jobId);
    } catch (err) {
      // keep warnings collected so far for diagnostics
      await this.prisma.generationJob
        .update({ where: { id: jobId }, data: { warnings } })
        .catch(() => undefined);
      throw toPipelineError(err);
    }
  }

  /** Called by the worker after a failed attempt. */
  async recordFailure(jobId: string, err: PipelineError, final: boolean, attempt: number): Promise<void> {
    const job = await this.prisma.generationJob.findUnique({ where: { id: jobId } });
    if (!job) return;
    if (final) {
      await this.prisma.$transaction([
        this.prisma.generationJob.update({
          where: { id: jobId },
          data: {
            status: JobStatus.FAILED,
            stage: JobStage.FAILED,
            stageMessage: `Failed during ${humanStage(job.stage)}`,
            errorCode: err.code,
            errorMessage: err.message,
            errorDetails: { ...(err.details ?? {}), failedStage: job.stage } as Prisma.InputJsonValue,
            attempts: attempt,
            finishedAt: new Date(),
          },
        }),
        this.prisma.project.update({ where: { id: job.projectId }, data: { status: ProjectStatus.FAILED } }),
      ]);
      await this.cleanup(job.projectId, jobId);
    } else {
      await this.prisma.generationJob.update({
        where: { id: jobId },
        data: {
          status: JobStatus.QUEUED,
          stage: JobStage.QUEUED,
          progress: 0,
          attempts: attempt,
          stageMessage: `Attempt ${attempt} failed (${err.code}: ${err.message.slice(0, 200)}). Retrying shortly...`,
        },
      });
    }
  }

  private async cleanup(projectId: string, jobId: string): Promise<void> {
    if (!this.config.storage.cleanupTemp) return;
    try {
      await this.storage.deleteProjectDir('temp', projectId, jobId);
    } catch (err) {
      this.logger.warn(`Temp cleanup failed for ${jobId}: ${(err as Error).message}`);
    }
  }
}

function humanStage(stage: JobStage): string {
  return stage.toLowerCase().replace(/_/g, ' ');
}

/** Maps stage-local progress (0..1) to overall progress and throttles DB writes. */
class ProgressWriter {
  private lastWrite = 0;
  private lastValue = -1;
  private lastStage: JobStage | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jobId: string,
  ) {}

  async stage(stage: JobStage, fraction: number, message: string): Promise<void> {
    const [lo, hi] = STAGE_RANGES[stage];
    const value = Math.round(lo + (hi - lo) * Math.min(1, Math.max(0, fraction)));
    const now = Date.now();
    const stageChanged = stage !== this.lastStage;
    if (!stageChanged && (value === this.lastValue || now - this.lastWrite < 750) && fraction < 1) return;
    this.lastWrite = now;
    this.lastStage = stage;
    this.lastValue = Math.max(value, stageChanged ? value : this.lastValue);
    await this.prisma.generationJob.update({
      where: { id: this.jobId },
      data: { stage, progress: this.lastValue, stageMessage: message.slice(0, 500) },
    });
  }
}
