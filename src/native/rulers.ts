import { invoke } from '@tauri-apps/api/core';
import { emitTo } from '@tauri-apps/api/event';
import { planRulers } from './ruler-layout';

const active = new Map<string, { geometry: string; ticks: string }>();
let pending = Promise.resolve();

function queue(operation: () => Promise<void>) {
  const result = pending.then(operation);
  pending = result.catch(() => {});
  return result;
}

async function destroyRuler(label: string) {
  await invoke('window_action', { label, action: 'close', payload: null }).catch(() => {});
  active.delete(label);
}

export function closeRulers() {
  return queue(async () => {
    for (const label of active.keys()) await destroyRuler(label);
  });
}

export function updateRulers(...args: Parameters<typeof planRulers>) {
  return queue(async () => {
    const retained = new Set<string>();
    for (const { label, id, side, axis, bounds, offset, size, origin } of planRulers(...args)) {
      retained.add(label);
      const geometry = JSON.stringify([id, bounds]);
      const ticks = JSON.stringify([offset, size, origin]);
      const previous = active.get(label);
      if (previous?.geometry === geometry) {
        if (previous.ticks !== ticks) await emitTo(label, 'ruler-ticks', { offset, size, origin });
      } else {
        if (previous) await destroyRuler(label);
        const params = new URLSearchParams({ surface: 'ruler', side, id, axis,
          offset: String(offset), size: String(size), origin: String(origin) });
        await invoke('window_create', { label, url: 'index.html?' + params, bounds, scale: 1, transparent: false });
      }
      active.set(label, { geometry, ticks });
    }
    for (const label of active.keys()) if (!retained.has(label)) await destroyRuler(label);
  });
}

export async function startRuler() {
  await import('./ruler-render');
}
