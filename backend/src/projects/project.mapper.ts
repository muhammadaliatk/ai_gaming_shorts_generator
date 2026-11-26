import type { GeneratedVideo, GenerationJob, Project, UploadedAsset } from '@prisma/client';

export type ProjectWithRelations = Project & {
  assets?: UploadedAsset[];
  jobs?: GenerationJob[];
  video?: GeneratedVideo | null;
};

/** Public representation of an uploaded asset (no filesystem paths). */
export function toAssetView(projectId: string, a: UploadedAsset) {
  return {
    id: a.id,
    kind: a.kind,
    slot: a.slot,
    originalName: a.originalName,
    mimeType: a.mimeType,
    sizeBytes: a.sizeBytes,
    width: a.width,
    height: a.height,
    durationSec: a.durationSec,
    url: `/api/projects/${projectId}/assets/${a.id}/file`,
    createdAt: a.createdAt,
  };
}

export function toJobView(j: GenerationJob) {
  return {
    id: j.id,
    projectId: j.projectId,
    status: j.status,
    stage: j.stage,
    progress: j.progress,
    stageMessage: j.stageMessage,
    animationMode: j.animationMode,
    attempts: j.attempts,
    sceneReport: j.sceneReport,
    warnings: j.warnings ?? [],
    error: j.errorCode
      ? { code: j.errorCode, message: j.errorMessage, details: j.errorDetails ?? undefined }
      : null,
    startedAt: j.startedAt,
    finishedAt: j.finishedAt,
    createdAt: j.createdAt,
    updatedAt: j.updatedAt,
  };
}

export function toVideoView(v: GeneratedVideo) {
  return {
    id: v.id,
    projectId: v.projectId,
    jobId: v.jobId,
    sizeBytes: Number(v.sizeBytes),
    durationSec: v.durationSec,
    width: v.width,
    height: v.height,
    fps: v.fps,
    videoCodec: v.videoCodec,
    audioCodec: v.audioCodec,
    animationSummary: v.animationSummary,
    voiceDuration: v.voiceDuration,
    hasMusic: v.hasMusic,
    hasSubtitles: v.hasSubtitles,
    transcript: v.transcript,
    streamUrl: `/api/projects/${v.projectId}/video/file`,
    downloadUrl: `/api/projects/${v.projectId}/video/file?download=1`,
    subtitlesUrl: v.hasSubtitles ? `/api/projects/${v.projectId}/video/subtitles.srt` : null,
    createdAt: v.createdAt,
    updatedAt: v.updatedAt,
  };
}

export function toProjectView(p: ProjectWithRelations) {
  const images = (p.assets ?? []).filter((a) => a.kind === 'IMAGE').sort((a, b) => a.slot - b.slot);
  const audio = (p.assets ?? []).find((a) => a.kind === 'AUDIO');
  const latestJob = p.jobs?.[0];
  return {
    id: p.id,
    name: p.name,
    category: p.category,
    animationMode: p.animationMode,
    durationSeconds: p.durationSeconds,
    backgroundMusic: p.backgroundMusic,
    subtitlesEnabled: p.subtitlesEnabled,
    status: p.status,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    images: images.map((a) => toAssetView(p.id, a)),
    audio: audio ? toAssetView(p.id, audio) : null,
    latestJob: latestJob ? toJobView(latestJob) : null,
    video: p.video ? toVideoView(p.video) : null,
    thumbnailUrl: images[0] ? `/api/projects/${p.id}/assets/${images[0].id}/file` : null,
  };
}
