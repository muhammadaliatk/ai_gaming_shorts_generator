import { Inject, Injectable, Logger } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../config/configuration';
import { EngineErrorInfo, EngineHealth, EngineTask, ProbeResult } from './video-engine.types';

/** Error raised for anything that goes wrong talking to / inside the video engine. */
export class EngineError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly retryable: boolean,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'EngineError';
  }

  static from(info: EngineErrorInfo): EngineError {
    return new EngineError(info.code, info.message, info.retryable, info.details);
  }
}

export interface RunTaskOptions {
  /** Idempotency key: re-submitting the same key returns the existing task. */
  key: string;
  timeoutMs: number;
  pollIntervalMs?: number;
  onProgress?: (fraction: number, message: string | null) => void | Promise<void>;
  signal?: AbortSignal;
}

/**
 * HTTP client for the Python video engine (FastAPI).
 * Heavy operations are asynchronous "tasks": POST to start, then poll.
 */
@Injectable()
export class VideoEngineClient {
  private readonly logger = new Logger(VideoEngineClient.name);
  private readonly baseUrl: string;
  private readonly token: string;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.baseUrl = config.engine.url;
    this.token = config.engine.token;
  }

  async health(): Promise<EngineHealth> {
    return this.request<EngineHealth>('GET', '/health', undefined, 5_000);
  }

  async probe(relativePath: string): Promise<ProbeResult> {
    return this.request<ProbeResult>('POST', '/v1/probe', { path: relativePath }, 20_000);
  }

  async startTask<T>(type: string, key: string, payload: Record<string, unknown>): Promise<EngineTask<T>> {
    return this.request<EngineTask<T>>('POST', `/v1/tasks/${encodeURIComponent(type)}`, { key, payload }, 15_000);
  }

  async getTask<T>(taskId: string): Promise<EngineTask<T>> {
    return this.request<EngineTask<T>>('GET', `/v1/tasks/${encodeURIComponent(taskId)}`, undefined, 10_000);
  }

  /** Start a task and wait for it to finish, reporting real progress. */
  async runTask<T>(type: string, payload: Record<string, unknown>, opts: RunTaskOptions): Promise<T> {
    const poll = opts.pollIntervalMs ?? 1000;
    const deadline = Date.now() + opts.timeoutMs;
    let task = await this.startTask<T>(type, opts.key, payload);
    let lastProgress = -1;
    let transientFailures = 0;

    while (task.status === 'queued' || task.status === 'running') {
      if (opts.signal?.aborted) throw new EngineError('ABORTED', 'Task polling aborted', false);
      if (Date.now() > deadline) {
        throw new EngineError('ENGINE_TIMEOUT', `Engine task "${type}" exceeded ${opts.timeoutMs / 1000}s`, true);
      }
      await sleep(poll);
      try {
        task = await this.getTask<T>(task.id);
        transientFailures = 0;
      } catch (err) {
        // Tolerate short engine hiccups while polling; a restarted engine loses
        // its in-memory tasks, which surfaces as TASK_NOT_FOUND (retryable).
        if (err instanceof EngineError && err.code === 'ENGINE_UNAVAILABLE' && ++transientFailures < 5) continue;
        throw err;
      }
      if (opts.onProgress && task.progress !== lastProgress) {
        lastProgress = task.progress;
        await opts.onProgress(task.progress, task.message);
      }
    }

    if (task.status === 'failed') {
      throw task.error
        ? EngineError.from(task.error)
        : new EngineError('ENGINE_TASK_FAILED', `Engine task "${type}" failed`, true);
    }
    if (task.result === null) throw new EngineError('ENGINE_BAD_RESPONSE', 'Engine returned no result', true);
    return task.result;
  }

  private async request<T>(method: 'GET' | 'POST', path: string, body: unknown, timeoutMs: number): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: {
          'content-type': 'application/json',
          'x-engine-token': this.token,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      const reason = (err as Error).name === 'TimeoutError' ? 'timed out' : (err as Error).message;
      throw new EngineError(
        'ENGINE_UNAVAILABLE',
        `Video engine is not reachable at ${this.baseUrl} (${reason}). Is it running?`,
        true,
      );
    }
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      /* non-JSON */
    }
    if (!res.ok) {
      const errInfo = (json as { error?: EngineErrorInfo } | null)?.error;
      if (errInfo) throw EngineError.from(errInfo);
      throw new EngineError(
        res.status === 401 ? 'ENGINE_AUTH_FAILED' : 'ENGINE_HTTP_ERROR',
        `Video engine responded ${res.status}: ${text.slice(0, 300)}`,
        res.status >= 500,
      );
    }
    return json as T;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
