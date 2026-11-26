import type { AnimationMode, GameCategory, JobStage } from '../types/api';

export const CATEGORIES: { value: GameCategory; label: string }[] = [
  { value: 'GTA', label: 'GTA' },
  { value: 'PUBG', label: 'PUBG' },
  { value: 'MINECRAFT', label: 'Minecraft' },
  { value: 'FORTNITE', label: 'Fortnite' },
  { value: 'CALL_OF_DUTY', label: 'Call of Duty' },
  { value: 'RACING', label: 'Racing games' },
  { value: 'VALORANT', label: 'Valorant' },
  { value: 'APEX_LEGENDS', label: 'Apex Legends' },
  { value: 'FREE_FIRE', label: 'Free Fire' },
  { value: 'OTHER', label: 'Other game' },
];

export const categoryLabel = (c: GameCategory) => CATEGORIES.find((x) => x.value === c)?.label ?? c;

export const MODE_LABELS: Record<AnimationMode, string> = {
  AI: 'AI Animation',
  CINEMATIC: 'Cinematic Animation',
  BOTH: 'AI + Cinematic fallback',
};

/** Pipeline steps shown on the progress page, in order. */
export const PIPELINE_STEPS: { stage: JobStage | 'UPLOADING'; label: string }[] = [
  { stage: 'UPLOADING', label: 'Uploading' },
  { stage: 'ANALYZING_VOICE', label: 'Analyzing voice' },
  { stage: 'PROCESSING_IMAGES', label: 'Processing images' },
  { stage: 'GENERATING_ANIMATIONS', label: 'Generating animations' },
  { stage: 'CREATING_SUBTITLES', label: 'Creating subtitles' },
  { stage: 'RENDERING', label: 'Rendering video' },
  { stage: 'COMPLETED', label: 'Completed' },
];

export function formatDuration(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return '--:--';
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  const r = Math.floor(s % 60);
  return `${m}:${r.toString().padStart(2, '0')}`;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function timeAgo(iso: string): string {
  const diff = (Date.now() - new Date(iso).getTime()) / 1000;
  if (diff < 60) return 'just now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

export const MAX_VOICE_SECONDS = 60;
export const ACCEPTED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
export const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
