import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../services/api';
import type { Job } from '../types/api';

const TERMINAL = new Set(['COMPLETED', 'FAILED', 'CANCELLED']);

/** Polls the backend for real job progress until the job finishes. */
export function useJobPolling(jobId: string | undefined, intervalMs = 1500) {
  const [job, setJob] = useState<Job | null>(null);
  const [error, setError] = useState<string | null>(null);
  const failures = useRef(0);

  useEffect(() => {
    if (!jobId) return;
    let cancelled = false;
    let timer: number | undefined;

    const tick = async () => {
      try {
        const j = await api.getJob(jobId);
        if (cancelled) return;
        failures.current = 0;
        setError(null);
        setJob(j);
        if (TERMINAL.has(j.status)) return;
      } catch (err) {
        if (cancelled) return;
        failures.current += 1;
        if (err instanceof ApiError && err.status === 404) {
          setError('This job no longer exists.');
          return;
        }
        if (failures.current >= 3) setError('Lost connection to the backend - retrying...');
      }
      timer = window.setTimeout(tick, failures.current ? Math.min(10_000, intervalMs * 2 ** failures.current) : intervalMs);
    };
    void tick();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [jobId, intervalMs]);

  return { job, error };
}
