import { JobStage } from '@prisma/client';

export const GENERATION_QUEUE = 'generation';

export interface GenerationJobData {
  generationJobId: string;
  projectId: string;
}

/** Overall progress (0-100) range owned by each pipeline stage. */
export const STAGE_RANGES: Record<JobStage, [number, number]> = {
  QUEUED: [0, 0],
  ANALYZING_VOICE: [2, 15],
  PROCESSING_IMAGES: [15, 20],
  GENERATING_ANIMATIONS: [20, 70],
  CREATING_SUBTITLES: [70, 75],
  RENDERING: [75, 99],
  COMPLETED: [100, 100],
  FAILED: [0, 0],
};

export const TARGET_DURATION_SEC = 60;
/** Tiny tolerance for container/encoder rounding; real speech beyond this is never cut. */
export const VOICE_DURATION_TOLERANCE_SEC = 0.25;
