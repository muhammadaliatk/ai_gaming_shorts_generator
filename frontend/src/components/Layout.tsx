import { Clapperboard, FolderKanban, LayoutDashboard, PlusCircle } from 'lucide-react';
import { NavLink, Outlet } from 'react-router-dom';
import { HealthIndicator } from './HealthIndicator';

const NAV = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/create', label: 'Create video', icon: PlusCircle, end: false },
  { to: '/projects', label: 'Projects', icon: FolderKanban, end: false },
];

export function Layout() {
  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <aside className="border-line bg-panel/60 flex shrink-0 flex-col gap-6 border-b p-4 md:w-64 md:border-r md:border-b-0 md:p-6">
        <div className="flex items-center gap-3">
          <div className="from-neon to-neon-2 grid size-10 place-items-center rounded-xl bg-gradient-to-br shadow-[0_0_24px_-4px_rgb(168_85_247/0.8)]">
            <Clapperboard className="size-5 text-white" />
          </div>
          <div>
            <div className="heading text-lg leading-tight">Shorts Forge</div>
            <div className="text-muted text-xs">AI Gaming Shorts Generator</div>
          </div>
        </div>
        <nav className="flex gap-1 md:flex-col">
          {NAV.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                  isActive ? 'bg-neon/15 text-text ring-neon/40 ring-1' : 'text-muted hover:bg-panel-2 hover:text-text'
                }`
              }
            >
              <Icon className="size-4" />
              <span className="hidden sm:inline">{label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="mt-auto hidden md:block">
          <HealthIndicator />
        </div>
      </aside>
      <main className="min-w-0 flex-1 p-4 md:p-8">
        <div className="mx-auto max-w-6xl">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
