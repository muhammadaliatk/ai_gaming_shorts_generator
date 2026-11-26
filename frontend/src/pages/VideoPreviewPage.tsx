import { Captions, Download, Music2, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { SceneReport } from '../components/SceneReport';
import { Alert, PageHeader, Spinner, StatusBadge } from '../components/ui';
import { useAsync } from '../hooks/useAsync';
import { api, ApiError } from '../services/api';
import { categoryLabel, formatBytes, formatDuration, MODE_LABELS } from '../services/format';
import type { AnimationMode } from '../types/api';

export function VideoPreviewPage() {
  const { projectId } = useParams();
  const navigate = useNavigate();
  const { data: project, error, loading } = useAsync(() => api.getProject(projectId!), [projectId]);
  const [regenMode, setRegenMode] = useState<AnimationMode | ''>('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (loading) return <Spinner />;
  if (error || !project) return <Alert tone="error">{error?.message ?? 'Project not found'}</Alert>;

  const job = project.latestJob;
  const video = project.video;
  const running = job && (job.status === 'QUEUED' || job.status === 'RUNNING');

  const regenerate = async () => {
    setBusy(true);
    setActionError(null);
    try {
      const r = await api.generate(project.id, regenMode || undefined);
      navigate(`/projects/${project.id}/progress/${r.job.id}`);
    } catch (err) {
      setActionError(err instanceof ApiError ? err.fullMessage : (err as Error).message);
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!confirm(`Delete "${project.name}" and all of its files? This cannot be undone.`)) return;
    try {
      await api.deleteProject(project.id);
      navigate('/projects');
    } catch (err) {
      setActionError((err as Error).message);
    }
  };

  return (
    <div>
      <PageHeader
        title={project.name}
        subtitle={`${categoryLabel(project.category)} · ${MODE_LABELS[project.animationMode]}`}
        actions={
          <>
            <StatusBadge status={project.status} />
          </>
        }
      />
      {running && (
        <div className="mb-4">
          <Alert tone="info" title="A new version is being generated">
            <Link className="underline" to={`/projects/${project.id}/progress/${job!.id}`}>
              View progress ({job!.progress}%)
            </Link>
          </Alert>
        </div>
      )}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,380px)_1fr]">
        <div>
          {video ? (
            <div className="border-line overflow-hidden rounded-2xl border bg-black shadow-[0_0_60px_-20px_rgb(168_85_247/0.6)]">
              <video
                key={video.updatedAt}
                src={`${video.streamUrl}?v=${encodeURIComponent(video.updatedAt)}`}
                controls
                playsInline
                preload="metadata"
                className="aspect-[9/16] w-full bg-black"
              />
            </div>
          ) : (
            <div className="card text-muted grid aspect-[9/16] place-items-center p-6 text-center text-sm">
              {project.status === 'FAILED' ? 'No video - the last generation failed.' : 'No video generated yet.'}
            </div>
          )}
        </div>

        <div className="space-y-4">
          {job?.status === 'FAILED' && job.error && (
            <Alert tone="error" title={`Last generation failed (${job.error.code})`}>
              <p>{job.error.message}</p>
              {typeof job.error.details?.failedStage === 'string' && (
                <p className="text-muted mt-1 text-xs">Stage: {String(job.error.details.failedStage).toLowerCase().replace(/_/g, ' ')}</p>
              )}
              {video && <p className="mt-1 text-xs">The video shown is from the previous successful generation.</p>}
            </Alert>
          )}

          {video && (
            <section className="card space-y-4 p-5">
              <div className="flex flex-wrap gap-2">
                <a href={video.downloadUrl} className="btn-primary" download>
                  <Download className="size-4" /> Download MP4
                </a>
                {video.subtitlesUrl && (
                  <a href={video.subtitlesUrl} className="btn-ghost" download>
                    <Captions className="size-4" /> Subtitles (.srt)
                  </a>
                )}
              </div>
              <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
                {[
                  ['Resolution', `${video.width}x${video.height}`],
                  ['Duration', formatDuration(video.durationSec)],
                  ['Frame rate', `${Math.round(video.fps)} fps`],
                  ['Codecs', `${video.videoCodec.toUpperCase()} / ${video.audioCodec.toUpperCase()}`],
                  ['File size', formatBytes(video.sizeBytes)],
                  ['Voice length', formatDuration(video.voiceDuration)],
                ].map(([k, v]) => (
                  <div key={k}>
                    <dt className="text-muted text-xs">{k}</dt>
                    <dd className="font-semibold">{v}</dd>
                  </div>
                ))}
              </dl>
              <div className="text-muted flex flex-wrap gap-4 text-xs">
                <span className="inline-flex items-center gap-1">
                  <Music2 className="size-3.5" /> {video.hasMusic ? `Music: ${video.animationSummary.musicSource ?? 'yes'}` : 'No music'}
                </span>
                <span className="inline-flex items-center gap-1">
                  <Captions className="size-3.5" /> {video.hasSubtitles ? 'Subtitles burned in' : 'No subtitles'}
                </span>
                <span>
                  {video.animationSummary.ai} AI scene(s) · {video.animationSummary.cinematic} cinematic scene(s)
                </span>
              </div>
            </section>
          )}

          {job?.sceneReport && job.status === 'COMPLETED' && (
            <section className="card p-5">
              <div className="label">How each scene was animated</div>
              <SceneReport scenes={job.sceneReport} />
            </section>
          )}

          {job?.warnings && job.warnings.length > 0 && (
            <Alert tone="warning" title="Notes">
              <ul className="list-disc pl-4">
                {job.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </Alert>
          )}

          {video?.transcript && video.transcript.length > 0 && (
            <section className="card p-5">
              <div className="label">Transcript</div>
              <div className="max-h-48 space-y-1 overflow-y-auto text-sm">
                {video.transcript.map((s, i) => (
                  <p key={i}>
                    <span className="text-muted mr-2 font-mono text-xs">{formatDuration(s.start)}</span>
                    {s.text}
                  </p>
                ))}
              </div>
            </section>
          )}

          <section className="card space-y-3 p-5">
            <div className="label">Regenerate</div>
            <div className="flex flex-wrap items-center gap-2">
              <select className="input w-auto" value={regenMode} onChange={(e) => setRegenMode(e.target.value as AnimationMode | '')} disabled={!!running}>
                <option value="">Same mode ({MODE_LABELS[project.animationMode]})</option>
                {(['CINEMATIC', 'BOTH', 'AI'] as AnimationMode[]).map((m) => (
                  <option key={m} value={m}>
                    {MODE_LABELS[m]}
                  </option>
                ))}
              </select>
              <button className="btn-primary" onClick={() => void regenerate()} disabled={busy || !!running}>
                <RotateCcw className="size-4" /> Regenerate
              </button>
              <Link to={`/create?projectId=${project.id}`} className={`btn-ghost ${running ? 'pointer-events-none opacity-50' : ''}`}>
                <Pencil className="size-4" /> Edit images / voice
              </Link>
              <button className="btn-danger ml-auto" onClick={() => void remove()} disabled={!!running}>
                <Trash2 className="size-4" /> Delete
              </button>
            </div>
            <p className="text-muted text-xs">Regenerating replaces the current MP4 (no duplicate files are kept).</p>
            {actionError && <Alert tone="error">{actionError}</Alert>}
          </section>
        </div>
      </div>
    </div>
  );
}
