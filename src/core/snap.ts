import presets from './snap-presets.json';
import keyCodes from './snap-keys.json';
import { monitorDockKey } from './monitor-dock';
import type { Bounds, DisplayInfo, Settings } from './types';

export const snapPresets = presets;
export type SnapPreset = keyof typeof presets | 'off';
export type SnapChoice = SnapPreset | `layout:${string}`;
export type SnapRect = [number, number, number, number];
export interface SnapLayoutPane { zones: SnapRect[]; previewAspect?: number }
export interface SnapLayout extends SnapLayoutPane {
  id: string;
  name: string;
  displays?: Record<string, SnapLayoutPane>;
}
export interface SnapScreen {
  id: string;
  number: number;
  aspect: number;
  desktopBounds?: Bounds;
  workFrame?: SnapRect;
  groups: { id?: string; kind?: 'project' | 'custom'; name: string; previewAspect?: number; multiDisplay?: boolean; zones: { label: string; rect: SnapRect }[] }[];
}
export interface SnapMenuData {
  token: number;
  screenId: string;
  screens: SnapScreen[];
  anchor: Pick<Bounds, 'x' | 'y'>;
  viewport: Pick<Bounds, 'width' | 'height'>;
}
export interface SnapPointer {
  token: number;
  x: number;
  y: number;
  released?: boolean;
  cancelled?: boolean;
}
export interface SnapEditorData {
  monitorKey: string;
  active: boolean;
  screenNumber: number;
  scaleFactor: number;
  bounds: Bounds;
  workArea: Bounds;
  layout: SnapLayout;
}
const snapModifiers = ['Control', 'Alt', 'Shift', 'Super'];
const snapKey = (key: string) => /^[A-Z0-9]$|^F(?:[1-9]|1\d|2[0-4])$/.test(key) || Object.hasOwn(keyCodes, key);

export function normalizeSnapShortcut(value: unknown) {
  if (typeof value !== 'string') return '';
  const modifiers = value.split('+');
  const key = modifiers.pop() ?? '';
  if (key.startsWith('Mouse') && modifiers.length) return '';
  if (!snapKey(key) || modifiers.some(modifier => !snapModifiers.includes(modifier))) return '';
  return [...snapModifiers.filter(modifier => modifiers.includes(modifier)), key].join('+');
}

export function recordSnapShortcut(event: Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'>) {
  const key = event.code.replace(/^(?:Key|Digit)([A-Z0-9])$/, '$1');
  return normalizeSnapShortcut([event.ctrlKey && 'Control', event.altKey && 'Alt',
    event.shiftKey && 'Shift', event.metaKey && 'Super', key].filter(Boolean).join('+'));
}

export function toSnapViewport(point: Pick<Bounds, 'x' | 'y'>, client: Bounds, viewport: Pick<Bounds, 'width' | 'height'>) {
  return { x: (point.x - client.x) * viewport.width / client.width,
    y: (point.y - client.y) * viewport.height / client.height };
}

export function snapPresetFor(display: DisplayInfo, lookup: Settings['snapPresets']): SnapChoice {
  return lookup[monitorDockKey(display)] ?? (display.bounds.height > display.bounds.width ? 'tall' : 'wide');
}

export function snapLayoutAspect(layout: SnapLayout, displays: DisplayInfo[], lookup: Settings['snapPresets'], fallback: number) {
  if (layout.previewAspect) return layout.previewAspect;
  const assigned = displays.filter(display => lookup[monitorDockKey(display)] === 'layout:' + layout.id);
  const display = assigned.find(display => display.primary) ?? assigned[0];
  return display ? display.workArea.width / display.workArea.height : fallback;
}

export function snapLayout(choice: SnapChoice, layouts: SnapLayout[], monitorKey?: string) {
  if (choice === 'off') return undefined;
  if (choice.startsWith('layout:')) {
    const layout = layouts.find(layout => 'layout:' + layout.id === choice);
    if (layout?.displays && monitorKey) return layout.displays[monitorKey];
    return layout;
  }
  const preset = snapPresets[choice as keyof typeof snapPresets];
  return { name: preset.label, zones: preset.zones as SnapRect[] };
}

function sanitizeSnapPane(value: unknown): SnapLayoutPane | undefined {
  if (!value || typeof value !== 'object') return;
  const { zones, previewAspect } = value as SnapLayoutPane;
  if (!Array.isArray(zones)) return;
  const valid = zones.slice(0, 24).filter(zone => Array.isArray(zone) && zone.length === 4 &&
    zone.every(n => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 100)
    && zone[0] < zone[2] && zone[1] < zone[3]);
  const aspect = typeof previewAspect === 'number' && previewAspect >= .05 && previewAspect <= 20 ? previewAspect : undefined;
  if (valid.length) return { zones: valid, ...(aspect === undefined ? {} : { previewAspect: aspect }) };
}

export function sanitizeSnapLayout(value: unknown): SnapLayout | null {
  const pane = sanitizeSnapPane(value);
  if (!pane) return null;
  const { id, name, displays } = value as SnapLayout;
  if (typeof id !== 'string' || !/^[a-z0-9-]{1,80}$/i.test(id) || typeof name !== 'string' || !name.trim()) return null;
  const entries = displays && typeof displays === 'object' ? Object.entries(displays).slice(0, 64).flatMap(([key, value]) => {
    const screen = sanitizeSnapPane(value);
    return key && key.length <= 4096 && screen ? [[key, screen] as const] : [];
  }) : [];
  return { id, name: name.trim().slice(0, 80), ...pane, ...(entries.length ? { displays: Object.fromEntries(entries) } : {}) };
}

export function zoneBounds([l, t, r, b]: SnapRect, area: Bounds): Bounds {
  return { x: area.x + l / 100 * area.width, y: area.y + t / 100 * area.height,
    width: (r - l) / 100 * area.width, height: (b - t) / 100 * area.height };
}

export function rectToZone(rect: Bounds, area: Bounds): SnapRect | null {
  const percent = (delta: number, span: number) => Math.max(0, Math.min(100, delta * 100 / span));
  const zone: SnapRect = [percent(rect.x - area.x, area.width), percent(rect.y - area.y, area.height),
    percent(rect.x + rect.width - area.x, area.width), percent(rect.y + rect.height - area.y, area.height)];
  return zone[2] > zone[0] && zone[3] > zone[1] ? zone : null;
}
