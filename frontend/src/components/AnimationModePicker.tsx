import { Bot, Film, Layers } from 'lucide-react';
import type { AnimationMode, ProviderInfo } from '../types/api';

const OPTIONS: { mode: AnimationMode; title: string; icon: typeof Bot; text: string }[] = [
  {
    mode: 'AI',
    title: 'AI Animation',
    icon: Bot,
    text: 'Each image is animated by an online image-to-video model. Requires a configured AI provider; fails if none can produce clips.',
  },
  {
    mode: 'CINEMATIC',
    title: 'Cinematic',
    icon: Film,
    text: 'Local Ken Burns zooms, pans and crossfades rendered on your CPU. Free, reliable, no AI.',
  },
  {
    mode: 'BOTH',
    title: 'AI + Fallback',
    icon: Layers,
    text: 'Tries AI first; any scene the AI cannot produce uses cinematic motion. The result shows which scenes are which.',
  },
];

export function AnimationModePicker({
  value,
  onChange,
  providers,
  disabled,
}: {
  value: AnimationMode;
  onChange: (m: AnimationMode) => void;
  providers: ProviderInfo[] | null;
  disabled?: boolean;
}) {
  const ai = providers?.filter((p) => p.kind === 'ai') ?? [];
  const aiAvailable = ai.some((p) => p.available);

  return (
    <div>
      <span className="label">Animation mode</span>
      <div className="grid gap-3 md:grid-cols-3" role="radiogroup">
        {OPTIONS.map(({ mode, title, icon: Icon, text }) => {
          const selected = value === mode;
          const blocked = mode === 'AI' && providers !== null && !aiAvailable;
          return (
            <button
              key={mode}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={disabled}
              onClick={() => onChange(mode)}
              className={`rounded-xl border p-4 text-left transition ${
                selected ? 'border-neon bg-neon/10 shadow-[0_0_24px_-10px_rgb(168_85_247)]' : 'border-line bg-panel-2 hover:border-neon/40'
              }`}
            >
              <div className="mb-2 flex items-center gap-2">
                <Icon className={`size-4 ${selected ? 'text-neon' : 'text-muted'}`} />
                <span className="font-semibold">{title}</span>
                {mode === 'CINEMATIC' && <span className="bg-ok/15 text-ok ml-auto rounded px-1.5 text-[10px] font-bold uppercase">Free</span>}
                {mode !== 'CINEMATIC' && providers !== null && (
                  <span
                    className={`ml-auto shrink-0 rounded px-1.5 text-[10px] font-bold whitespace-nowrap uppercase ${aiAvailable ? 'bg-ok/15 text-ok' : 'bg-warn/15 text-warn'}`}
                  >
                    {aiAvailable ? 'AI ready' : 'AI not set up'}
                  </span>
                )}
              </div>
              <p className="text-muted text-xs leading-relaxed">{text}</p>
              {blocked && selected && <p className="text-warn mt-2 text-xs font-medium">No AI provider is available - generation will be refused.</p>}
            </button>
          );
        })}
      </div>
      {providers && (
        <details className="text-muted mt-2 text-xs">
          <summary className="hover:text-text cursor-pointer">AI provider status</summary>
          <ul className="mt-2 space-y-1">
            {ai.map((p) => (
              <li key={p.id}>
                <span className={p.available ? 'text-ok' : 'text-warn'}>●</span> {p.displayName}
                {p.reliability === 'public-demo' && ' (public demo, not reliable)'}: {p.available ? 'available' : p.reason}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
