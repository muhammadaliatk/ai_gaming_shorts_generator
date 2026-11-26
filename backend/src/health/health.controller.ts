import { InjectQueue } from '@nestjs/bullmq';
import { Controller, Get, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Queue } from 'bullmq';
import type { Response } from 'express';
import { AnimationOrchestrator } from '../ai-providers/animation-orchestrator.service';
import { GENERATION_QUEUE } from '../generation/generation.constants';
import { PrismaService } from '../prisma/prisma.service';
import { VideoEngineClient } from '../video-engine/video-engine.client';

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly engine: VideoEngineClient,
    private readonly orchestrator: AnimationOrchestrator,
    @InjectQueue(GENERATION_QUEUE) private readonly queue: Queue,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Health of API, database, Redis queue, video engine and AI providers' })
  async health(@Res({ passthrough: true }) res: Response) {
    const [database, redis, engine, providers] = await Promise.all([
      this.prisma.isHealthy(),
      this.checkRedis(),
      this.engine.health().then(
        (h) => ({ up: true, ffmpeg: h.ffmpeg.available, whisperModel: h.whisper.model, whisperLoaded: h.whisper.loaded, activeTasks: h.activeTasks }),
        (err: Error) => ({ up: false, error: err.message }),
      ),
      this.orchestrator.listProviders().catch(() => []),
    ]);
    const critical = database && redis.up;
    const status = critical && engine.up ? 'ok' : critical ? 'degraded' : 'down';
    res.status(status === 'down' ? 503 : 200);
    return {
      status,
      timestamp: new Date().toISOString(),
      services: {
        api: { up: true },
        database: { up: database },
        redis,
        videoEngine: engine,
        aiProviders: providers.map((p) => ({ id: p.id, kind: p.kind, available: p.available, reason: p.reason })),
      },
    };
  }

  private async checkRedis(): Promise<{ up: boolean; waiting?: number; active?: number; error?: string }> {
    try {
      const counts = await Promise.race([
        this.queue.getJobCounts('waiting', 'active'),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error('Redis did not respond within 2s')), 2000)),
      ]);
      return { up: true, waiting: counts.waiting, active: counts.active };
    } catch (err) {
      return { up: false, error: (err as Error).message };
    }
  }
}
