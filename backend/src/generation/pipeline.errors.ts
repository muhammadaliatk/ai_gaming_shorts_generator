import { AnimationFailedError } from '../ai-providers/animation-orchestrator.service';
import { EngineError } from '../video-engine/video-engine.client';

/** A failure inside the generation pipeline with retry semantics. */
export class PipelineError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly retryable: boolean,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'PipelineError';
  }
}

/** Normalizes any thrown value into a PipelineError. */
export function toPipelineError(err: unknown): PipelineError {
  if (err instanceof PipelineError) return err;
  if (err instanceof EngineError) return new PipelineError(err.code, err.message, err.retryable, err.details);
  if (err instanceof AnimationFailedError) return new PipelineError(err.code, err.message, err.retryable);
  const e = err as { code?: string; message?: string };
  // Prisma connection problems etc. are transient
  return new PipelineError(
    typeof e?.code === 'string' && e.code.startsWith('P1') ? 'DATABASE_UNAVAILABLE' : 'INTERNAL_ERROR',
    e?.message ?? String(err),
    true,
  );
}
