import { ImagePlus, RefreshCw, Trash2 } from 'lucide-react';
import { useRef, useState, type DragEvent } from 'react';
import { ACCEPTED_IMAGE_TYPES, formatBytes, MAX_IMAGE_BYTES } from '../services/format';
import type { Asset } from '../types/api';

export type SlotState =
  | { kind: 'empty' }
  | { kind: 'remote'; asset: Asset }
  | { kind: 'local'; file: File; previewUrl: string; width: number; height: number };

const MIN_SIDE = 320;

/** Client-side pre-check (the server re-validates everything by magic bytes). */
export async function checkImageFile(file: File): Promise<{ width: number; height: number }> {
  if (!ACCEPTED_IMAGE_TYPES.includes(file.type)) throw new Error(`${file.name}: only JPEG, PNG or WebP images are supported`);
  if (file.size > MAX_IMAGE_BYTES) throw new Error(`${file.name}: ${formatBytes(file.size)} exceeds the 15 MB limit`);
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    if (Math.min(img.naturalWidth, img.naturalHeight) < MIN_SIDE) {
      throw new Error(`${file.name}: ${img.naturalWidth}x${img.naturalHeight} is too small (min ${MIN_SIDE}px on the shorter side)`);
    }
    return { width: img.naturalWidth, height: img.naturalHeight };
  } catch (err) {
    if (err instanceof Error && err.message.startsWith(file.name)) throw err;
    throw new Error(`${file.name}: the image could not be decoded`);
  } finally {
    URL.revokeObjectURL(url);
  }
}

interface Props {
  slots: SlotState[];
  onSet: (index: number, file: File) => Promise<void>;
  onAddMany: (files: File[]) => Promise<void>;
  onRemove: (index: number) => void;
  disabled?: boolean;
}

export function ImageSlots({ slots, onSet, onAddMany, onRemove, disabled }: Props) {
  const inputs = useRef<(HTMLInputElement | null)[]>([]);
  const multiInput = useRef<HTMLInputElement | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  const filled = slots.filter((s) => s.kind !== 'empty').length;

  const onDrop = (index: number) => async (e: DragEvent) => {
    e.preventDefault();
    setDragOver(null);
    if (disabled) return;
    const files = [...e.dataTransfer.files];
    if (files.length > 1) await onAddMany(files);
    else if (files[0]) await onSet(index, files[0]);
  };

  return (
    <div>
      <div className="mb-3 flex items-center justify-between">
        <span className="label mb-0">
          Gaming screenshots <span className={filled === 5 ? 'text-ok' : 'text-warn'}>({filled}/5)</span>
        </span>
        <button type="button" className="btn-ghost px-3 py-1.5 text-xs" disabled={disabled || filled === 5} onClick={() => multiInput.current?.click()}>
          <ImagePlus className="size-3.5" /> Add several
        </button>
        <input
          ref={multiInput}
          type="file"
          accept={ACCEPTED_IMAGE_TYPES.join(',')}
          multiple
          hidden
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = '';
            if (files.length) void onAddMany(files);
          }}
        />
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {slots.map((slot, i) => {
          const src = slot.kind === 'local' ? slot.previewUrl : slot.kind === 'remote' ? slot.asset.url : null;
          const dims =
            slot.kind === 'local' ? `${slot.width}x${slot.height}` : slot.kind === 'remote' ? `${slot.asset.width}x${slot.asset.height}` : '';
          return (
            <div
              key={i}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(i);
              }}
              onDragLeave={() => setDragOver(null)}
              onDrop={onDrop(i)}
              className={`group relative aspect-[9/16] overflow-hidden rounded-xl border-2 border-dashed transition ${
                dragOver === i ? 'border-neon-2 bg-neon-2/10' : src ? 'border-transparent' : 'border-line bg-panel-2 hover:border-neon/50'
              }`}
            >
              <input
                ref={(el) => {
                  inputs.current[i] = el;
                }}
                type="file"
                accept={ACCEPTED_IMAGE_TYPES.join(',')}
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void onSet(i, f);
                }}
              />
              {src ? (
                <>
                  <img src={src} alt={`Scene ${i + 1}`} className="h-full w-full object-cover" />
                  <div className="absolute inset-x-0 top-0 flex items-center justify-between bg-gradient-to-b from-black/70 to-transparent p-2 text-[11px] font-semibold">
                    <span className="rounded-md bg-black/50 px-1.5 py-0.5">Scene {i + 1}</span>
                    <span className="text-white/70">{dims}</span>
                  </div>
                  <div className="absolute inset-x-0 bottom-0 flex justify-center gap-2 bg-gradient-to-t from-black/80 to-transparent p-2 opacity-100 transition md:opacity-0 md:group-hover:opacity-100">
                    <button type="button" disabled={disabled} className="btn-ghost px-2.5 py-1.5 text-xs" onClick={() => inputs.current[i]?.click()} aria-label={`Replace image ${i + 1}`}>
                      <RefreshCw className="size-3.5" />
                    </button>
                    <button type="button" disabled={disabled} className="btn-danger px-2.5 py-1.5 text-xs" onClick={() => onRemove(i)} aria-label={`Remove image ${i + 1}`}>
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                </>
              ) : (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => inputs.current[i]?.click()}
                  className="text-muted hover:text-text flex h-full w-full flex-col items-center justify-center gap-2 p-2 text-center text-xs"
                >
                  <ImagePlus className="size-6" />
                  <span className="font-semibold">Scene {i + 1}</span>
                  <span className="hidden sm:block">Click or drop image</span>
                </button>
              )}
            </div>
          );
        })}
      </div>
      <p className="text-muted mt-2 text-xs">JPEG, PNG or WebP, up to 15 MB each. Images keep their aspect ratio (no stretching).</p>
    </div>
  );
}
