import { useCallback, useEffect, useRef, useState } from 'react';
import { MAX_VOICE_SECONDS } from '../services/format';

export type RecorderState = 'idle' | 'requesting' | 'recording' | 'stopped' | 'error';

export interface Recording {
  blob: Blob;
  url: string;
  durationSec: number;
  fileName: string;
}

/** Picks the best supported container: WebM/Opus (Chrome, Edge, Firefox) or MP4/AAC (Safari). */
function pickMimeType(): string | undefined {
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
  return candidates.find((t) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t));
}

/**
 * Browser voice recording with the MediaRecorder API.
 * Auto-stops at the 60s limit so speech never has to be cut later.
 */
export function useVoiceRecorder() {
  const [state, setState] = useState<RecorderState>('idle');
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [recording, setRecording] = useState<Recording | null>(null);
  const [level, setLevel] = useState(0);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);

  const cleanupStream = useCallback(() => {
    if (timerRef.current) window.clearInterval(timerRef.current);
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    timerRef.current = null;
    rafRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    void audioCtxRef.current?.close().catch(() => undefined);
    audioCtxRef.current = null;
    setLevel(0);
  }, []);

  const stop = useCallback(() => {
    const rec = recorderRef.current;
    if (rec && rec.state !== 'inactive') rec.stop();
  }, []);

  const start = useCallback(async () => {
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setState('error');
      setError('Voice recording is not supported in this browser. Upload an audio file instead.');
      return;
    }
    setState('requesting');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      streamRef.current = stream;
      const mimeType = pickMimeType();
      const rec = new MediaRecorder(stream, mimeType ? { mimeType, audioBitsPerSecond: 128_000 } : undefined);
      recorderRef.current = rec;
      chunksRef.current = [];
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      rec.onstop = () => {
        const durationSec = (performance.now() - startRef.current) / 1000;
        const type = rec.mimeType || mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type });
        const ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
        setRecording((prev) => {
          if (prev) URL.revokeObjectURL(prev.url);
          return { blob, url: URL.createObjectURL(blob), durationSec, fileName: `voice-recording.${ext}` };
        });
        setState('stopped');
        cleanupStream();
      };

      // input level meter
      const ctx = new AudioContext();
      audioCtxRef.current = ctx;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      ctx.createMediaStreamSource(stream).connect(analyser);
      const buf = new Uint8Array(analyser.fftSize);
      const tick = () => {
        analyser.getByteTimeDomainData(buf);
        let peak = 0;
        for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
        setLevel(peak / 128);
        rafRef.current = requestAnimationFrame(tick);
      };
      tick();

      startRef.current = performance.now();
      setElapsed(0);
      rec.start(250);
      setState('recording');
      timerRef.current = window.setInterval(() => {
        const s = (performance.now() - startRef.current) / 1000;
        setElapsed(s);
        if (s >= MAX_VOICE_SECONDS) stop();
      }, 100);
    } catch (err) {
      cleanupStream();
      setState('error');
      const name = (err as DOMException).name;
      setError(
        name === 'NotAllowedError'
          ? 'Microphone permission was denied. Allow microphone access or upload an audio file.'
          : name === 'NotFoundError'
            ? 'No microphone was found. Connect one or upload an audio file.'
            : `Could not start recording: ${(err as Error).message}`,
      );
    }
  }, [cleanupStream, stop]);

  const reset = useCallback(() => {
    stop();
    setRecording((prev) => {
      if (prev) URL.revokeObjectURL(prev.url);
      return null;
    });
    setElapsed(0);
    setState('idle');
  }, [stop]);

  useEffect(
    () => () => {
      const rec = recorderRef.current;
      if (rec && rec.state !== 'inactive') {
        rec.onstop = null;
        rec.stop();
      }
      cleanupStream();
    },
    [cleanupStream],
  );

  return { state, elapsed, error, recording, level, start, stop, reset };
}
