import { Bot, Film } from 'lucide-react';
import { formatDuration } from '../services/format';
import type { SceneReportEntry } from '../types/api';

/** Shows honestly which scenes were AI-generated and which used cinematic motion. */
export function SceneReport({ scenes }: { scenes: SceneReportEntry[] }) {
  return (
    <ul className="grid gap-2 sm:grid-cols-5">
      {scenes.map((s) => (
        <li key={s.scene} className="border-line bg-panel-2 rounded-xl border p-3 text-xs" title={s.fallbackReason ?? undefined}>
          <div className="mb-1 flex items-center gap-1.5 font-semibold">
            {s.kind === 'ai' ? <Bot className="text-neon size-3.5" /> : <Film className="text-neon-2 size-3.5" />}
            Scene {s.scene}
          </div>
          <div className={s.kind === 'ai' ? 'text-neon' : 'text-neon-2'}>{s.kind === 'ai' ? `AI · ${s.provider}` : `Cinematic${s.motion ? ` · ${s.motion.replace('_', ' ')}` : ''}`}</div>
          <div className="text-muted">
            {formatDuration(s.start)}–{formatDuration(s.end)}
          </div>
          {s.fallbackFrom && <div className="text-warn mt-1">AI fallback</div>}
        </li>
      ))}
    </ul>
  );
}
