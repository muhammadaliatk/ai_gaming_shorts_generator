import { Check, Loader2, X } from 'lucide-react';
import { PIPELINE_STEPS } from '../services/format';
import type { Job, JobStage } from '../types/api';

type StepState = 'done' | 'active' | 'pending' | 'failed';

function stepStates(job: Job): StepState[] {
  const order = PIPELINE_STEPS.map((s) => s.stage);
  if (job.status === 'COMPLETED') return order.map(() => 'done');
  const failedStage = (job.error?.details?.failedStage as JobStage | undefined) ?? null;
  const current: JobStage = job.status === 'FAILED' ? (failedStage ?? 'QUEUED') : job.stage;
  const idx = current === 'QUEUED' ? 1 : order.indexOf(current);
  return order.map((_, i) => {
    if (i === 0) return 'done'; // uploading happens before the job exists
    if (i < idx) return 'done';
    if (i === idx) return job.status === 'FAILED' ? 'failed' : job.status === 'QUEUED' ? 'pending' : 'active';
    return 'pending';
  });
}

export function StageTimeline({ job }: { job: Job }) {
  const states = stepStates(job);
  return (
    <ol className="space-y-1">
      {PIPELINE_STEPS.map((step, i) => {
        const st = states[i];
        return (
          <li key={step.stage} className="flex items-center gap-3 rounded-lg px-2 py-2">
            <span
              className={`grid size-7 shrink-0 place-items-center rounded-full ring-1 ${
                st === 'done'
                  ? 'bg-ok/15 text-ok ring-ok/40'
                  : st === 'active'
                    ? 'bg-neon/20 text-neon ring-neon shadow-[0_0_16px_-2px_rgb(168_85_247)]'
                    : st === 'failed'
                      ? 'bg-bad/15 text-bad ring-bad/50'
                      : 'text-muted ring-line'
              }`}
            >
              {st === 'done' && <Check className="size-4" />}
              {st === 'active' && <Loader2 className="size-4 animate-spin" />}
              {st === 'failed' && <X className="size-4" />}
              {st === 'pending' && <span className="text-xs">{i + 1}</span>}
            </span>
            <span className={`text-sm ${st === 'pending' ? 'text-muted' : 'font-semibold'}`}>{step.label}</span>
            {st === 'active' && job.stageMessage && <span className="text-muted ml-auto truncate pl-2 text-xs">{job.stageMessage}</span>}
          </li>
        );
      })}
    </ol>
  );
}
