import { useEffect, useState } from 'react';
import { api } from '../services/api';
import type { Health } from '../types/api';

function Dot({ up }: { up: boolean | undefined }) {
  return (
    <span
      className={`inline-block size-2 rounded-full ${up === undefined ? 'bg-muted' : up ? 'bg-ok shadow-[0_0_8px] shadow-ok' : 'bg-bad'}`}
    />
  );
}

/** Live status of backend services, refreshed every 15s. */
export function HealthIndicator() {
  const [health, setHealth] = useState<Health | null>(null);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    let alive = true;
    const load = () =>
      api.health().then(
        (h) => alive && (setHealth(h), setOffline(false)),
        () => alive && setOffline(true),
      );
    void load();
    const t = window.setInterval(load, 15_000);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, []);

  const rows: [string, boolean | undefined][] = offline
    ? [['API', false]]
    : [
        ['API', health ? true : undefined],
        ['Database', health?.services.database.up],
        ['Queue (Redis)', health?.services.redis.up],
        ['Video engine', health?.services.videoEngine.up],
      ];

  return (
    <div className="border-line bg-panel-2/60 rounded-xl border p-3 text-xs">
      <div className="text-muted mb-2 font-semibold tracking-wider uppercase">System status</div>
      <ul className="space-y-1.5">
        {rows.map(([name, up]) => (
          <li key={name} className="flex items-center justify-between gap-2">
            <span className="text-muted">{name}</span>
            <Dot up={up} />
          </li>
        ))}
      </ul>
    </div>
  );
}
