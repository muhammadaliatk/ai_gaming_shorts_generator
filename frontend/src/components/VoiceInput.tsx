import { Mic, Square, Trash2, Upload } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useVoiceRecorder } from '../hooks/useVoiceRecorder';
import { formatBytes, formatDuration, MAX_AUDIO_BYTES, MAX_VOICE_SECONDS } from '../services/format';
import { Alert } from './ui';

export type VoiceState =
  | { kind: 'none' }
  | { kind: 'remote'; url: string; name: string; durationSec: number | null }
  | { kind: 'local'; blob: Blob; url: string; name: string; durationSec: number | null; source: 'recorded' | 'uploaded' };

const AUDIO_ACCEPT = 'audio/webm,audio/ogg,audio/mpeg,audio/mp3,audio/wav,audio/x-wav,audio/mp4,audio/x-m4a,audio/aac,audio/flac,.m4a,.mp3,.wav,.webm,.ogg,.flac,.aac';

/** Reads the duration of an audio blob via the browser's decoder (best effort). */
export function probeAudioDuration(url: string): Promise<number | null> {
  return new Promise((resolve) => {
    const a = new Audio();
    a.preload = 'metadata';
    const done = (v: number | null) => {
      a.src = '';
      resolve(v);
    };
    a.onloadedmetadata = () => {
      if (Number.isFinite(a.duration)) return done(a.duration);
      // MediaRecorder WebM files have no duration header: seek to the end to compute it.
      a.currentTime = 1e7;
      a.ontimeupdate = () => {
        a.ontimeupdate = null;
        done(Number.isFinite(a.duration) ? a.duration : null);
      };
    };
    a.onerror = () => done(null);
    setTimeout(() => done(null), 5000);
    a.src = url;
  });
}

export function VoiceInput({
  voice,
  onChange,
  disabled,
}: {
  voice: VoiceState;
  onChange: (v: VoiceState) => void;
  disabled?: boolean;
}) {
  const rec = useVoiceRecorder();
  const fileRef = useRef<HTMLInputElement | null>(null);

  // Hand finished recordings to the parent.
  useEffect(() => {
    if (rec.state === 'stopped' && rec.recording) {
      const r = rec.recording;
      onChange({ kind: 'local', blob: r.blob, url: r.url, name: r.fileName, durationSec: r.durationSec, source: 'recorded' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rec.state, rec.recording]);

  const recording = rec.state === 'recording' || rec.state === 'requesting';
  const remaining = MAX_VOICE_SECONDS - rec.elapsed;
  const tooLong = voice.kind !== 'none' && voice.durationSec !== null && voice.durationSec > MAX_VOICE_SECONDS + 0.25;

  const onFile = async (file: File) => {
    if (file.size > MAX_AUDIO_BYTES) {
      alert(`${file.name} is ${formatBytes(file.size)}; the limit is 25 MB.`);
      return;
    }
    const url = URL.createObjectURL(file);
    const durationSec = await probeAudioDuration(url);
    onChange({ kind: 'local', blob: file, url, name: file.name, durationSec, source: 'uploaded' });
  };

  return (
    <div className="space-y-3">
      <span className="label">Voice narration</span>
      <div className="border-line bg-panel-2 rounded-xl border p-4">
        {recording ? (
          <div className="flex flex-wrap items-center gap-4">
            <button type="button" onClick={rec.stop} className="btn-danger" aria-label="Stop recording">
              <Square className="size-4 fill-current" /> Stop
            </button>
            <div className="flex items-center gap-2">
              <span className="bg-bad size-2.5 animate-pulse rounded-full" />
              <span className="font-display text-2xl tabular-nums">{formatDuration(rec.elapsed)}</span>
              <span className="text-muted text-sm">/ {formatDuration(MAX_VOICE_SECONDS)}</span>
            </div>
            <div className="bg-line h-2 min-w-24 flex-1 overflow-hidden rounded-full" aria-hidden>
              <div className="from-ok via-warn to-bad h-full bg-gradient-to-r transition-[width] duration-75" style={{ width: `${Math.min(100, rec.level * 160)}%` }} />
            </div>
            {remaining <= 10 && <span className="text-warn text-xs">Auto-stops in {Math.ceil(remaining)}s</span>}
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-primary" disabled={disabled} onClick={() => void rec.start()}>
              <Mic className="size-4" /> {voice.kind === 'none' ? 'Record voice' : 'Record again'}
            </button>
            <button type="button" className="btn-ghost" disabled={disabled} onClick={() => fileRef.current?.click()}>
              <Upload className="size-4" /> Upload audio file
            </button>
            <input
              ref={fileRef}
              type="file"
              accept={AUDIO_ACCEPT}
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void onFile(f);
              }}
            />
          </div>
        )}

        {voice.kind !== 'none' && !recording && (
          <div className="border-line mt-4 flex flex-wrap items-center gap-3 border-t pt-4">
            <audio controls src={voice.url} className="h-10 min-w-0 flex-1" preload="metadata" />
            <div className="text-muted text-xs">
              <div className="text-text max-w-48 truncate font-medium">{voice.name}</div>
              <div>
                {voice.durationSec !== null ? formatDuration(voice.durationSec) : 'duration unknown'}
                {voice.kind === 'local' ? ` · ${voice.source === 'recorded' ? 'recorded' : 'uploaded'}, not saved yet` : ' · saved'}
              </div>
            </div>
            <button
              type="button"
              className="btn-ghost px-2.5"
              disabled={disabled}
              aria-label="Discard voice"
              onClick={() => {
                rec.reset();
                onChange({ kind: 'none' });
              }}
            >
              <Trash2 className="size-4" />
            </button>
          </div>
        )}
      </div>
      {rec.error && <Alert tone="error">{rec.error}</Alert>}
      {tooLong && (
        <Alert tone="error" title="Recording longer than 60 seconds">
          This recording is {voice.durationSec!.toFixed(1)}s. Speech is never cut automatically, so record or upload a take of 60 seconds or less.
        </Alert>
      )}
      <p className="text-muted text-xs">
        Your original voice is kept in the final video and transcribed for subtitles (English). Max 60 seconds; recording stops automatically at
        60s.
      </p>
    </div>
  );
}
