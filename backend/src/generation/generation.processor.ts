import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job, UnrecoverableError } from 'bullmq';
import { buildConfig } from '../config/configuration';
import { GENERATION_QUEUE, GenerationJobData } from './generation.constants';
import { GenerationPipeline } from './generation-pipeline.service';
import { toPipelineError } from './pipeline.errors';

const cfg = buildConfig();

/**
 * BullMQ worker. Retries transient failures (engine restart, timeouts,
 * rate limits) with exponential backoff; permanent failures (voice too long,
 * missing files, AI not configured) fail immediately via UnrecoverableError.
 */
@Processor(GENERATION_QUEUE, {
  concurrency: cfg.generation.concurrency,
  // Renders take minutes; renew the lock well within the duration
  lockDuration: 120_000,
  stalledInterval: 60_000,
  maxStalledCount: 2,
})
export class GenerationProcessor extends WorkerHost {
  private readonly logger = new Logger(GenerationProcessor.name);

  constructor(private readonly pipeline: GenerationPipeline) {
    super();
  }

  async process(job: Job<GenerationJobData>): Promise<void> {
    const attempt = job.attemptsMade + 1;
    const maxAttempts = job.opts.attempts ?? 1;
    this.logger.log(`Starting job ${job.data.generationJobId} (attempt ${attempt}/${maxAttempts})`);
    try {
      await this.pipeline.run(job.data.generationJobId, attempt);
    } catch (raw) {
      const err = toPipelineError(raw);
      const final = !err.retryable || attempt >= maxAttempts;
      this.logger.error(`Job ${job.data.generationJobId} attempt ${attempt} failed: ${err.code} ${err.message}`);
      await this.pipeline.recordFailure(job.data.generationJobId, err, final, attempt).catch((e: Error) =>
        this.logger.error(`Could not record failure: ${e.message}`),
      );
      if (!err.retryable) throw new UnrecoverableError(`${err.code}: ${err.message}`);
      throw err;
    }
  }

  @OnWorkerEvent('error')
  onError(err: Error): void {
    // Redis disconnects surface here; BullMQ reconnects automatically.
    this.logger.error(`Worker error: ${err.message}`);
  }
}
