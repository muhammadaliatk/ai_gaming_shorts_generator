import { Loader2, Rocket } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AnimationModePicker } from '../components/AnimationModePicker';
import { checkImageFile, ImageSlots, type SlotState } from '../components/ImageSlots';
import { Alert, PageHeader, ProgressBar, Spinner, Toggle } from '../components/ui';
import { VoiceInput, type VoiceState } from '../components/VoiceInput';
import { api, ApiError } from '../services/api';
import { CATEGORIES, MAX_VOICE_SECONDS } from '../services/format';
import type { AnimationMode, GameCategory, ProviderInfo } from '../types/api';

const EMPTY_SLOTS: SlotState[] = Array.from({ length: 5 }, () => ({ kind: 'empty' }));

export function CreateVideoPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [projectId, setProjectId] = useState<string | null>(params.get('projectId'));
  const [loadingProject, setLoadingProject] = useState(!!params.get('projectId'));

  const [name, setName] = useState('');
  const [category, setCategory] = useState<GameCategory>('GTA');
  const [mode, setMode] = useState<AnimationMode>('CINEMATIC');
  const [music, setMusic] = useState(true);
  const [subtitles, setSubtitles] = useState(true);
  const [slots, setSlots] = useState<SlotState[]>(EMPTY_SLOTS);
  const [pendingDeletes, setPendingDeletes] = useState<Set<number>>(new Set());
  const [voice, setVoice] = useState<VoiceState>({ kind: 'none' });
  const [providers, setProviders] = useState<ProviderInfo[] | null>(null);

  const [errors, setErrors] = useState<string[]>([]);
  const [slotError, setSlotError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [uploadStep, setUploadStep] = useState('');
  const [uploadProgress, setUploadProgress] = useState(0);

  useEffect(() => {
    api.providers().then((r) => setProviders(r.providers), () => setProviders(null));
  }, []);

  // Load an existing project for editing / fixing before (re)generation.
  useEffect(() => {
    const id = params.get('projectId');
    if (!id) return;
    api.getProject(id).then(
      (p) => {
        setName(p.name);
        setCategory(p.category);
        setMode(p.animationMode);
        setMusic(p.backgroundMusic);
        setSubtitles(p.subtitlesEnabled);
        const next: SlotState[] = Array.from({ length: 5 }, () => ({ kind: 'empty' }));
        p.images.forEach((a) => (next[a.slot] = { kind: 'remote', asset: a }));
        setSlots(next);
        if (p.audio) setVoice({ kind: 'remote', url: p.audio.url, name: p.audio.originalName, durationSec: p.audio.durationSec });
        setLoadingProject(false);
      },
      () => {
        setErrors(['Could not load that project.']);
        setLoadingProject(false);
      },
    );
    // only on first mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Revoke object URLs of local previews when they are replaced/unmounted.
  useEffect(
    () => () =>
      slots.forEach((s) => {
        if (s.kind === 'local') URL.revokeObjectURL(s.previewUrl);
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const setSlot = async (index: number, file: File) => {
    setSlotError(null);
    try {
      const dims = await checkImageFile(file);
      setSlots((prev) => {
        const next = [...prev];
        const old = next[index];
        if (old.kind === 'local') URL.revokeObjectURL(old.previewUrl);
        next[index] = { kind: 'local', file, previewUrl: URL.createObjectURL(file), ...dims };
        return next;
      });
      setPendingDeletes((d) => {
        const n = new Set(d);
        n.delete(index);
        return n;
      });
    } catch (err) {
      setSlotError((err as Error).message);
    }
  };

  const addMany = async (files: File[]) => {
    const free = slots.map((s, i) => (s.kind === 'empty' ? i : -1)).filter((i) => i >= 0);
    if (files.length > free.length) setSlotError(`Only ${free.length} free slot(s); extra images were ignored.`);
    for (const [k, f] of files.slice(0, free.length).entries()) await setSlot(free[k], f);
  };

  const removeSlot = (index: number) => {
    setSlots((prev) => {
      const next = [...prev];
      const old = next[index];
      if (old.kind === 'local') URL.revokeObjectURL(old.previewUrl);
      if (old.kind === 'remote') setPendingDeletes((d) => new Set(d).add(index));
      next[index] = { kind: 'empty' };
      return next;
    });
  };

  const validation = useMemo(() => {
    const list: string[] = [];
    if (!name.trim()) list.push('Enter a project name.');
    const filled = slots.filter((s) => s.kind !== 'empty').length;
    if (filled !== 5) list.push(`Add ${5 - filled} more image${5 - filled === 1 ? '' : 's'} (exactly 5 are required).`);
    if (voice.kind === 'none') list.push('Record your voice or upload an audio file.');
    if (voice.kind !== 'none' && voice.durationSec !== null && voice.durationSec > MAX_VOICE_SECONDS + 0.25) {
      list.push(`Voice is ${voice.durationSec.toFixed(1)}s; it must be ${MAX_VOICE_SECONDS}s or less.`);
    }
    return list;
  }, [name, slots, voice]);

  const submit = async () => {
    setErrors(validation);
    if (validation.length) return;
    setSubmitting(true);
    setUploadProgress(0);
    try {
      const settings = { name: name.trim(), category, animationMode: mode, backgroundMusic: music, subtitlesEnabled: subtitles };
      let pid = projectId;
      setUploadStep(pid ? 'Saving project settings' : 'Creating project');
      if (pid) await api.updateProject(pid, settings);
      else {
        pid = (await api.createProject(settings)).id;
        setProjectId(pid);
        setParams({ projectId: pid }, { replace: true });
      }

      for (const slot of pendingDeletes) await api.deleteImage(pid, slot).catch(() => undefined);
      setPendingDeletes(new Set());

      const locals = slots.map((s, i) => ({ s, i })).filter((x) => x.s.kind === 'local') as { s: Extract<SlotState, { kind: 'local' }>; i: number }[];
      const audioBytes = voice.kind === 'local' ? voice.blob.size : 0;
      const imageBytes = locals.reduce((n, x) => n + x.s.file.size, 0);
      const total = Math.max(1, audioBytes + imageBytes);

      if (locals.length) {
        setUploadStep(`Uploading ${locals.length} image${locals.length > 1 ? 's' : ''}`);
        const assets = await api.uploadImages(
          pid,
          locals.map((x) => x.s.file),
          locals.map((x) => x.i),
          (f) => setUploadProgress(((f * imageBytes) / total) * 100),
        );
        setSlots((prev) => {
          const next = [...prev];
          for (const a of assets) {
            const old = next[a.slot];
            if (old.kind === 'local') URL.revokeObjectURL(old.previewUrl);
            next[a.slot] = { kind: 'remote', asset: a };
          }
          return next;
        });
      }
      if (voice.kind === 'local') {
        setUploadStep('Uploading voice');
        const a = await api.uploadAudio(pid, voice.blob, voice.name, (f) =>
          setUploadProgress(((imageBytes + f * audioBytes) / total) * 100),
        );
        setVoice({ kind: 'remote', url: a.url, name: a.originalName, durationSec: a.durationSec ?? voice.durationSec });
      }
      setUploadProgress(100);
      setUploadStep('Starting generation');
      const { job } = await api.generate(pid, mode);
      navigate(`/projects/${pid}/progress/${job.id}`);
    } catch (err) {
      setErrors([err instanceof ApiError ? err.fullMessage : (err as Error).message]);
      setSubmitting(false);
    }
  };

  if (loadingProject) return <Spinner label="Loading project..." />;

  return (
    <div>
      <PageHeader
        title={projectId ? 'Edit & generate' : 'Create a gaming short'}
        subtitle="5 screenshots + your voice → a 60-second 1080x1920 vertical video, ready for YouTube Shorts."
      />
      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="space-y-6">
          <section className="card space-y-4 p-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="name">
                  Project name
                </label>
                <input id="name" className="input" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Clutch 1v4 in Erangel" disabled={submitting} />
              </div>
              <div>
                <label className="label" htmlFor="category">
                  Game category
                </label>
                <select id="category" className="input" value={category} onChange={(e) => setCategory(e.target.value as GameCategory)} disabled={submitting}>
                  {CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </section>

          <section className="card p-5">
            <ImageSlots slots={slots} onSet={setSlot} onAddMany={addMany} onRemove={removeSlot} disabled={submitting} />
            {slotError && (
              <div className="mt-3">
                <Alert tone="warning">{slotError}</Alert>
              </div>
            )}
          </section>

          <section className="card p-5">
            <VoiceInput voice={voice} onChange={setVoice} disabled={submitting} />
          </section>

          <section className="card p-5">
            <AnimationModePicker value={mode} onChange={setMode} providers={providers} disabled={submitting} />
          </section>
        </div>

        <aside className="space-y-4 lg:sticky lg:top-8 lg:self-start">
          <section className="card space-y-3 p-5">
            <div>
              <span className="label">Video duration</span>
              <div className="border-line bg-panel-2 flex items-center justify-between rounded-xl border p-3.5 text-sm">
                <span className="font-semibold">60 seconds</span>
                <span className="text-muted text-xs">fixed in v1 · 1080x1920 · 30 fps</span>
              </div>
            </div>
            <Toggle checked={music} onChange={setMusic} label="Background music" description="Royalty-free, quieter than your voice" />
            <Toggle checked={subtitles} onChange={setSubtitles} label="Subtitles" description="Burned-in captions from your voice" />
          </section>

          {errors.length > 0 && (
            <Alert tone="error" title="Can't generate yet">
              <ul className="list-disc space-y-0.5 pl-4">
                {errors.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            </Alert>
          )}

          {submitting ? (
            <div className="card space-y-3 p-5">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Loader2 className="text-neon size-4 animate-spin" /> {uploadStep}
              </div>
              <ProgressBar value={uploadProgress} active />
              <p className="text-muted text-xs">{Math.round(uploadProgress)}% uploaded</p>
            </div>
          ) : (
            <button type="button" className="btn-primary w-full py-3.5 text-base" onClick={() => void submit()}>
              <Rocket className="size-5" /> Generate video
            </button>
          )}
          {!submitting && validation.length > 0 && errors.length === 0 && (
            <p className="text-muted text-center text-xs">{validation.length} item(s) left before you can generate.</p>
          )}
        </aside>
      </div>
    </div>
  );
}
