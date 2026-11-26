import { createBrowserRouter, Link, RouterProvider } from 'react-router-dom';
import { Layout } from './components/Layout';
import { CreateVideoPage } from './pages/CreateVideoPage';
import { DashboardPage } from './pages/DashboardPage';
import { GenerationProgressPage } from './pages/GenerationProgressPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { VideoPreviewPage } from './pages/VideoPreviewPage';

function NotFound() {
  return (
    <div className="py-24 text-center">
      <h1 className="heading mb-2 text-3xl">404</h1>
      <p className="text-muted mb-6">This page does not exist.</p>
      <Link to="/" className="btn-primary">
        Back to dashboard
      </Link>
    </div>
  );
}

const router = createBrowserRouter([
  {
    element: <Layout />,
    children: [
      { path: '/', element: <DashboardPage /> },
      { path: '/create', element: <CreateVideoPage /> },
      { path: '/projects', element: <ProjectsPage /> },
      { path: '/projects/:projectId', element: <VideoPreviewPage /> },
      { path: '/projects/:projectId/progress/:jobId', element: <GenerationProgressPage /> },
      { path: '*', element: <NotFound /> },
    ],
  },
]);

export default function App() {
  return <RouterProvider router={router} />;
}
