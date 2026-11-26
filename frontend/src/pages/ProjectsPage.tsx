import { PlusCircle } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ProjectCard } from '../components/ProjectCard';
import { Alert, PageHeader, Spinner } from '../components/ui';
import { useAsync } from '../hooks/useAsync';
import { api } from '../services/api';

export function ProjectsPage() {
  const { data, error, loading } = useAsync(() => api.listProjects(1, 100), []);
  return (
    <div>
      <PageHeader
        title="Projects"
        subtitle={data ? `${data.total} project(s)` : undefined}
        actions={
          <Link to="/create" className="btn-primary">
            <PlusCircle className="size-4" /> New video
          </Link>
        }
      />
      {loading && <Spinner />}
      {error && <Alert tone="error">{error.message}</Alert>}
      {data && data.items.length === 0 && <p className="text-muted">No projects yet.</p>}
      <div className="grid gap-3 md:grid-cols-2">
        {data?.items.map((p) => <ProjectCard key={p.id} project={p} />)}
      </div>
    </div>
  );
}
