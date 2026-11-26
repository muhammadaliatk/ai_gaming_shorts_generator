import { Gamepad2, Sparkles } from 'lucide-react';
import { Link } from 'react-router-dom';
import { categoryLabel, MODE_LABELS, timeAgo } from '../services/format';
import type { Project } from '../types/api';
import { StatusBadge } from './ui';

export function projectLink(p: Project): string {
  const active = p.latestJob && (p.latestJob.status === 'QUEUED' || p.latestJob.status === 'RUNNING');
  return active ? `/projects/${p.id}/progress/${p.latestJob!.id}` : p.status === 'DRAFT' ? `/create?projectId=${p.id}` : `/projects/${p.id}`;
}

export function ProjectCard({ project }: { project: Project }) {
  const job = project.latestJob;
  const running = job && (job.status === 'QUEUED' || job.status === 'RUNNING');
  return (
    <Link
      to={projectLink(project)}
      className="card group hover:border-neon/50 flex gap-4 overflow-hidden p-3 transition hover:shadow-[0_0_30px_-12px_rgb(168_85_247/0.7)]"
    >
      <div className="bg-panel-2 relative aspect-[9/16] w-20 shrink-0 overflow-hidden rounded-xl">
        {project.thumbnailUrl ? (
          <img src={project.thumbnailUrl} alt="" loading="lazy" className="h-full w-full object-cover transition group-hover:scale-105" />
        ) : (
          <div className="text-muted grid h-full place-items-center">
            <Gamepad2 className="size-6" />
          </div>
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5 py-1">
        <div className="flex items-start justify-between gap-2">
          <h3 className="truncate font-semibold">{project.name}</h3>
          <StatusBadge status={project.status} />
        </div>
        <div className="text-muted flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <span>{categoryLabel(project.category)}</span>
          <span className="inline-flex items-center gap-1">
            <Sparkles className="size-3" /> {MODE_LABELS[project.animationMode]}
          </span>
          <span>{timeAgo(project.updatedAt)}</span>
        </div>
        {running && (
          <div className="mt-auto">
            <div className="text-muted mb-1 truncate text-xs">{job!.stageMessage ?? 'Queued'}</div>
            <div className="bg-line h-1.5 overflow-hidden rounded-full">
              <div className="from-neon to-neon-2 h-full bg-gradient-to-r" style={{ width: `${job!.progress}%` }} />
            </div>
          </div>
        )}
        {project.status === 'FAILED' && job?.error && (
          <div className="text-bad mt-auto line-clamp-2 text-xs">{job.error.message}</div>
        )}
      </div>
    </Link>
  );
}
