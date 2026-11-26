import type {
  AnimationMode,
  ApiErrorBody,
  Asset,
  DashboardStats,
  GameCategory,
  Health,
  Job,
  Project,
  ProviderInfo,
} from '../types/api';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: ApiErrorBody['details'],
  ) {
    super(message);
  }

  /** Human readable message including validation details. */
  get fullMessage(): string {
    const extra = this.details?.problems ?? this.details?.errors;
    return extra?.length ? `${this.message}: ${extra.join(' ')}` : this.message;
  }
}

async function parseError(res: Response): Promise<ApiError> {
  try {
    const body = (await res.json()) as ApiErrorBody;
    return new ApiError(res.status, body.code ?? 'ERROR', body.message ?? res.statusText, body.details);
  } catch {
    return new ApiError(res.status, 'ERROR', `Request failed (${res.status})`);
  }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the backend API. Is it running on port 3000?');
  }
  if (!res.ok) throw await parseError(res);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/** multipart upload via XHR so we get real byte-level upload progress */
function upload<T>(url: string, form: FormData, onProgress?: (fraction: number) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.responseType = 'json';
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress?.(e.loaded / e.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve(xhr.response as T);
      const b = (xhr.response ?? {}) as Partial<ApiErrorBody>;
      reject(new ApiError(xhr.status, b.code ?? 'ERROR', b.message ?? `Upload failed (${xhr.status})`, b.details));
    };
    xhr.onerror = () => reject(new ApiError(0, 'NETWORK_ERROR', 'Upload failed: cannot reach the backend'));
    xhr.send(form);
  });
}

export interface ProjectInput {
  name: string;
  category: GameCategory;
  animationMode: AnimationMode;
  backgroundMusic: boolean;
  subtitlesEnabled: boolean;
}

export const api = {
  health: () => request<Health>('GET', '/api/health').catch((e: ApiError) => {
    if (e.status === 503) return { status: 'down', services: { database: { up: false }, redis: { up: false }, videoEngine: { up: false } } } as Health;
    throw e;
  }),
  stats: () => request<DashboardStats>('GET', '/api/projects/stats'),
  listProjects: (page = 1, pageSize = 24) =>
    request<{ items: Project[]; total: number }>('GET', `/api/projects?page=${page}&pageSize=${pageSize}`),
  getProject: (id: string) => request<Project>('GET', `/api/projects/${id}`),
  createProject: (input: ProjectInput) => request<Project>('POST', '/api/projects', { ...input, durationSeconds: 60 }),
  updateProject: (id: string, input: Partial<ProjectInput>) => request<Project>('PATCH', `/api/projects/${id}`, input),
  deleteProject: (id: string) => request<void>('DELETE', `/api/projects/${id}`),

  uploadImages: (id: string, files: File[], slots: number[], onProgress?: (f: number) => void) => {
    const form = new FormData();
    files.forEach((f) => form.append('images', f, f.name));
    form.append('slots', slots.join(','));
    return upload<Asset[]>(`/api/projects/${id}/images`, form, onProgress);
  },
  deleteImage: (id: string, slot: number) => request<void>('DELETE', `/api/projects/${id}/images/${slot}`),
  uploadAudio: (id: string, file: Blob, name: string, onProgress?: (f: number) => void) => {
    const form = new FormData();
    form.append('audio', file, name);
    return upload<Asset & { warnings: string[] }>(`/api/projects/${id}/audio`, form, onProgress);
  },

  generate: (id: string, animationMode?: AnimationMode) =>
    request<{ created: boolean; job: Job }>('POST', `/api/projects/${id}/generate`, animationMode ? { animationMode } : {}),
  getJob: (jobId: string) => request<Job>('GET', `/api/jobs/${jobId}`),
  providers: () => request<{ providers: ProviderInfo[]; aiAvailable: boolean }>('GET', '/api/ai-providers'),
};
