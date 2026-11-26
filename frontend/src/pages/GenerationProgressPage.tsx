import { ArrowRight, Pencil, RotateCcw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { SceneReport } from '../components/SceneReport';
import { StageTimeline } from '../components/StageTimeline';
import { Alert, PageHeader, ProgressBar, Spinner } from '../components/ui';
import { useJobPolling } from '../hooks/useJobPolling';
import { api, ApiError } from '../services/api';
import { MODE_LABELS } from '../services/format';

export function GenerationProgressPage() {
  const { projectId, jobId } = useParams();
  const navigate = useNavigate();
  const { job, error } = useJobPolling(jobId);
  const [projectName, setProjectName] = useState<string>('');
  const [retryError, setRetryError] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    if (projectId) api.getProject(projectId).then((p) => setProjectName(p.name), () => undefined);
  }, [projectId]);

  // Elapsed wall-clock time (informational only; progress comes from the backend).
  useEffect(() => {
    if (!job?.startedAt || job.finishedAt) return;
    const start = new Date(job.startedAt).getTime();
    const t = window.setInterval(() => setElapsed((Date.now() - start) / 1000), 1000);
    return () => window.clearInterval(t);
  }, [job?.startedAt, job?.finishedAt]);

  useEffect(() => {
    if (job?.status === 'COMPLETED') {
      const t = window.setTimeout(() => navigate(`/projects/${projectId}`), 2500);
      return () => window.clearTimeout(t);
    }
  }, [job?.status, navigate, projectId]);

  const retry = async () => {
    setRetryError(null);
    try {
      const r = await api.generate(projectId!);
      navigate(`/projects/${projectId}/progress/${r.job.id}`, { replace: true });
    } catch (err) {
      setRetryError(err instanceof ApiError ? err.fullMessage : (err as Error).message);
    }
  };

  if (!job) return error ? <Alert tone="error">{error}</Alert> : <Spinner label="Connecting to job..." />;

  const running = job.status === 'QUEUED' || job.status === 'RUNNING';
  return (
    <div>
      <PageHeader title={projectName || 'Generating video'} subtitle={`${MODE_LABELS[job.animationMode]} · job ${job.id.slice(0, 8)}`} />
      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <section className="card space-y-5 p-6">
          <div className="flex items-end justify-between gap-4">
            <div>
              <div className="text-muted text-xs font-semibold tracking-wider uppercase">
                {job.status === 'COMPLETED' ? 'Done' : job.status === 'FAILED' ? 'Failed' : job.status === 'QUEUED' ? 'Waiting in queue' : 'In progress'}
              </div>
              <div className="font-display text-5xl font-bold tabular-nums">{job.progress}%</div>
            </div>
            {running && job.startedAt && (
              <div className="text-muted text-right text-xs">
                Elapsed {Math.floor(elapsed / 60)}m {Math.floor(elapsed % 60)}s
                <br />
                CPU rendering usually takes a few minutes
              </div>
            )}
          </div>
          <ProgressBar value={job.progress} active={running} />
          <p className="text-muted min-h-5 text-sm">{job.stageMessage}</p>
          {error && <Alert tone="warning">{error}</Alert>}

          {job.status === 'FAILED' && job.error && (
            <Alert tone="error" title={`Generation failed (${job.error.code})`}>
              {job.error.message}
            </Alert>
          )}
          {job.warnings.length > 0 && (
            <Alert tone="warning" title="Notes">
              <ul className="list-disc pl-4">
                {job.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </Alert>
          )}
          {job.sceneReport && (
            <div>
              <div className="label">Scene animation</div>
              <SceneReport scenes={job.sceneReport} />
            </div>
          )}
          {job.status === 'COMPLETED' && (
            <Link to={`/projects/${projectId}`} className="btn-primary">
              Watch your video <ArrowRight className="size-4" />
            </Link>
          )}
          {job.status === 'FAILED' && (
            <div className="flex flex-wrap gap-2">
              <button className="btn-primary" onClick={() => void retry()}>
                <RotateCcw className="size-4" /> Try again
              </button>
              <Link to={`/create?projectId=${projectId}`} className="btn-ghost">
                <Pencil className="size-4" /> Edit images / voice
              </Link>
            </div>
          )}
          {retryError && <Alert tone="error">{retryError}</Alert>}
        </section>
        <aside className="card p-4">
          <StageTimeline job={job} />
          {job.attempts > 1 && <p className="text-muted mt-3 px-2 text-xs">Attempt {job.attempts}</p>}
        </aside>
      </div>
    </div>
  );
}
