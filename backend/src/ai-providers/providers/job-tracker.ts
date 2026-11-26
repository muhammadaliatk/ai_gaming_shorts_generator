import { ProviderError, ProviderJobStatus } from '../image-to-video-provider.interface';

interface TrackedJob {
  status: ProviderJobStatus;
  result?: Buffer;
  createdAt: number;
}

/**
 * Wraps request/response style APIs (one long HTTP call) into the
 * start / poll / download contract. Jobs live in memory and expire after
 * `ttlMs`; a backend restart loses them, which surfaces as UNKNOWN_JOB and
 * makes the pipeline retry or fall back.
 */
export class InMemoryJobTracker {
  private readonly jobs = new Map<string, TrackedJob>();

  constructor(
    private readonly providerId: string,
    private readonly ttlMs = 60 * 60 * 1000,
  ) {}

  /** Runs `work` in the background, tracking its state under `jobId`. */
  start(jobId: string, work: (update: (p: Partial<ProviderJobStatus>) => void) => Promise<Buffer>): void {
    this.prune();
    const existing = this.jobs.get(jobId);
    if (existing && existing.status.state !== 'failed') return; // idempotent re-submit
    const job: TrackedJob = {
      status: { state: 'queued', progress: null, message: 'Submitted' },
      createdAt: Date.now(),
    };
    this.jobs.set(jobId, job);
    const update = (p: Partial<ProviderJobStatus>) => {
      if (job.status.state === 'succeeded' || job.status.state === 'failed') return;
      job.status = { ...job.status, ...p };
    };
    work(update).then(
      (buf) => {
        job.result = buf;
        job.status = { state: 'succeeded', progress: 1, message: 'Completed' };
      },
      (err: unknown) => {
        const pe =
          err instanceof ProviderError ? err : new ProviderError('FAILED', (err as Error).message, true, this.providerId);
        job.status = { state: 'failed', progress: null, message: pe.message, error: pe };
      },
    );
  }

  status(jobId: string): ProviderJobStatus {
    const job = this.jobs.get(jobId);
    if (!job) throw new ProviderError('UNKNOWN_JOB', `Unknown ${this.providerId} job ${jobId}`, true, this.providerId);
    return job.status;
  }

  /** Returns the finished clip bytes and forgets the job. */
  take(jobId: string): Buffer {
    const job = this.jobs.get(jobId);
    if (!job) throw new ProviderError('UNKNOWN_JOB', `Unknown ${this.providerId} job ${jobId}`, true, this.providerId);
    if (job.status.state !== 'succeeded' || !job.result) {
      throw new ProviderError('BAD_OUTPUT', 'Clip is not ready', true, this.providerId);
    }
    this.jobs.delete(jobId);
    return job.result;
  }

  private prune(): void {
    const cutoff = Date.now() - this.ttlMs;
    for (const [id, job] of this.jobs) if (job.createdAt < cutoff) this.jobs.delete(id);
  }
}

/** Basic sanity check that bytes look like an MP4/WebM/GIF video container. */
export function looksLikeVideo(buf: Buffer): boolean {
  if (buf.length < 1024) return false;
  const ftyp = buf.subarray(4, 8).toString('ascii') === 'ftyp';
  const ebml = buf.readUInt32BE(0) === 0x1a45dfa3;
  const gif = buf.subarray(0, 3).toString('ascii') === 'GIF';
  return ftyp || ebml || gif;
}

/** Maps HTTP status codes from AI services to provider error codes. */
export function errorFromHttpStatus(providerId: string, status: number | undefined, message: string): ProviderError {
  if (status === 402) {
    return new ProviderError('QUOTA_EXCEEDED', `Free inference credits exhausted: ${message}`, false, providerId);
  }
  if (status === 429) return new ProviderError('RATE_LIMITED', `Rate limited: ${message}`, true, providerId);
  if (status === 401 || status === 403) {
    return new ProviderError('NOT_CONFIGURED', `Token rejected (${status}): ${message}`, false, providerId);
  }
  if (status === 503 || status === 502 || status === 504) {
    return new ProviderError('UNAVAILABLE', `Service unavailable (${status}): ${message}`, true, providerId);
  }
  if (status === 408) return new ProviderError('TIMEOUT', message, true, providerId);
  return new ProviderError('FAILED', message, true, providerId);
}
