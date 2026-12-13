export type BatteryReading = {
  id: string; name: string; percent: number | null; nearby?: boolean; estimated?: boolean; wired?: boolean; stale?: boolean;
  parts?: { left: number | null; right: number | null; case: number | null; unconfirmed?: boolean };
};

const key = 'paneduo.batteries.v1';
const lifetime = 24 * 60 * 60 * 1000;

export function saveBatteries(items: BatteryReading[], now = Date.now()) {
  try {
    // Keep only display data, never receiver paths, device addresses or nearby broadcasts.
    const devices = items.filter(d => !d.nearby && !d.parts?.unconfirmed);
    if (!devices.length) { localStorage.removeItem(key); return; }
    if (devices.every(d => d.stale)) return;
    const rows = devices.filter(d => !d.stale).map(({name, percent, parts, wired, estimated}) =>
      ({name, percent, parts, wired, estimated}));
    localStorage.setItem(key, JSON.stringify({at: now, rows}));
  } catch { /* Storage can be disabled. Live readings still work. */ }
}

export function lastBatteries(now = Date.now()): BatteryReading[] | undefined {
  try {
    const {at, rows} = JSON.parse(localStorage.getItem(key) || '{}');
    if (!Number.isFinite(at) || at > now || now - at >= lifetime || !Array.isArray(rows)) return;
    const level = (n: unknown) => n === null || (typeof n === 'number' && n >= 0 && n <= 100);
    return rows.filter(d => d && typeof d.name === 'string' && level(d.percent) &&
      (!d.parts || [d.parts.left,d.parts.right,d.parts.case].every(level)))
      .map((d,i) => ({...d, id: 'cached-' + i, stale: true}));
  } catch { return; }
}
