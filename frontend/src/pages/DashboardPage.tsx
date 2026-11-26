import { CheckCircle2, Clapperboard, Loader2, PlusCircle, XCircle } from 'lucide-react';
import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { ProjectCard } from '../components/ProjectCard';
import { Alert, PageHeader, Spinner } from '../components/ui';
import { useAsync } from '../hooks/useAsync';
import { api } from '../services/api';

function Stat({ label, value, icon: Icon, tone }: { label: string; value: number; icon: typeof Clapperboard; tone: string }) {
  return (
    <div className="card relative overflow-hidden p-5">
      <div className={`absolute -top-6 -right-6 size-24 rounded-full opacity-20 blur-2xl ${tone}`} />
      <Icon className="text-muted mb-3 size-5" />
      <div className="font-display text-3xl font-bold tabular-nums">{value}</div>
      <div className="text-muted text-sm">{label}</div>
    </div>
  );
}

export function DashboardPage() {
  const { data, error, loading, reload } = useAsync(() => api.stats(), []);

  // Keep processing counts live while something renders.
  useEffect(() => {
    if (!data?.processingVideos) return;
    const t = window.setInterval(reload, 4000);
    return () => window.clearInterval(t);
  }, [data?.processingVideos, reload]);

  return (
    <div>
      <PageHeader
        title="Dashboard"
        subtitle="Turn gameplay screenshots and your voice into ready-to-post YouTube Shorts."
        actions={
          <Link to="/create" className="btn-primary">
            <PlusCircle className="size-4" /> New video
          </Link>
        }
      />
      {loading && !data && <Spinner />}
      {error && <Alert tone="error" title="Could not load dashboard">{error.message}</Alert>}
      {data && (
        <>
          <div className="mb-8 grid grid-cols-2 gap-4 lg:grid-cols-4">
            <Stat label="Total projects" value={data.totalProjects} icon={Clapperboard} tone="bg-neon" />
            <Stat label="Completed videos" value={data.completedVideos} icon={CheckCircle2} tone="bg-ok" />
            <Stat label="Processing" value={data.processingVideos} icon={Loader2} tone="bg-neon-2" />
            <Stat label="Failed" value={data.failedVideos} icon={XCircle} tone="bg-bad" />
          </div>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="heading text-lg">Recent projects</h2>
            <Link to="/projects" className="text-muted hover:text-text text-sm">
              View all →
            </Link>
          </div>
          {data.recentProjects.length === 0 ? (
            <div className="card text-muted p-10 text-center">
              <Clapperboard className="mx-auto mb-3 size-8" />
              <p className="mb-4">No projects yet. Create your first gaming short!</p>
              <Link to="/create" className="btn-primary">
                <PlusCircle className="size-4" /> Create video
              </Link>
            </div>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {data.recentProjects.map((p) => (
                <ProjectCard key={p.id} project={p} />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
