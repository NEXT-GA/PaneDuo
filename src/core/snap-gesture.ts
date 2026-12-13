import type { Bounds } from './types';
import type { SnapMenuData, SnapScreen } from './snap';
import { zoneBounds } from './snap';

type Point = Pick<Bounds, 'x' | 'y'>;
type Section = 'project' | 'custom';
type Group = SnapScreen['groups'][number];
type Zone = Group['zones'][number];

export interface SnapDestination { screenId: string; group: number; zone: number }

export interface SnapGesture {
  section: Section | null;
  layoutId: string | null;
  page: number;
  enteredAt: Point | null;
  hovered: SnapDestination | null;
  dwell: 'hub' | 'page' | null;
  dwellSince: number;
  dwellUsed: boolean;
}

export const initialSnapGesture: SnapGesture = {
  section: null, layoutId: null, page: 0, enteredAt: null, hovered: null,
  dwell: null, dwellSince: 0, dwellUsed: false,
};

interface LayoutChoice { type: 'layout'; id: string; name: string; zones: Zone[]; aspect: number; panes?: { zones: Zone[]; aspect: number; desktopBounds?: Bounds }[] }
interface ScreenChoice { type: 'screen'; screen: SnapScreen; group: number; zones: Zone[] }
interface PageChoice { type: 'page'; page: number; total: number }
type Choice = LayoutChoice | ScreenChoice | PageChoice;
type SnapNode = Choice & { bounds: Bounds; map: Bounds; shortcuts: Bounds[] };

const clamp = (n: number, min: number, max: number) => Math.min(Math.max(n, min), Math.max(min, max));
const menuScale = 2 / 3;
const gap = 10;
const margin = 10;
const selectorHalfHeight = 34 * menuScale;
const previewWidth = 400 * menuScale;
const previewHeight = 310 * menuScale;
const screenInset = 5;
const zoneInset = 3;
const groupId = (group: Group) => group.id ?? group.name;
const pointIn = ({ x, y }: Point, rect: Bounds) => x >= rect.x && y >= rect.y
  && x < rect.x + rect.width && y < rect.y + rect.height;
const destinationKey = (target: SnapDestination | null) => target && [target.screenId, target.group, target.zone].join(':');

function choicesFor(data: SnapMenuData, gesture: SnapGesture): (LayoutChoice | ScreenChoice)[] {
  if (!gesture.section) return [];
  if (gesture.section === 'custom' && !gesture.layoutId) {
    const layouts = new Map<string, LayoutChoice>();
    const invokingAspect = data.screens.find(screen => screen.id === data.screenId)?.aspect;
    for (const screen of data.screens) {
      for (const group of screen.groups) {
        if (group.kind !== 'custom' || !group.zones.length) continue;
        const aspect = group.previewAspect ?? invokingAspect ?? screen.aspect;
        const existing = layouts.get(groupId(group));
        if (existing) {
          existing.panes?.push({ zones: group.zones, aspect, desktopBounds: screen.desktopBounds });
          continue;
        }
        layouts.set(groupId(group), {
          type: 'layout', id: groupId(group), name: group.name,
          zones: group.zones, aspect, panes: group.multiDisplay ? [{ zones: group.zones, aspect, desktopBounds: screen.desktopBounds }] : undefined,
        });
      }
    }
    return [...layouts.values()];
  }
  return data.screens.flatMap(screen => {
    const group = screen.groups.findIndex(group =>
      (gesture.section === 'project' ? group.kind === 'project' : group.kind === 'custom' && groupId(group) === gesture.layoutId));
    return [{ type: 'screen', screen, group, zones: screen.groups[group]?.zones ?? [] }];
  });
}

function gridSlots(origin: Point, radius: number, viewport: SnapMenuData['viewport'], width: number, height: number, side: number, limit: number) {
  const left = origin.x - radius - gap;
  const right = origin.x + radius + gap;
  const columns = (space: number) => Math.min(3, Math.floor((space + gap) / (width + gap)));
  const leftColumns = columns(left - margin);
  const rightColumns = columns(viewport.width - margin - right);
  const rows = Math.min(3, Math.floor((viewport.height - 2 * margin + gap) / (height + gap)));
  const preferred = side < 0 ? leftColumns : rightColumns;
  const alternate = side < 0 ? rightColumns : leftColumns;
  const direction = preferred > 0 ? side : -side;
  const count = direction < 0 ? leftColumns : rightColumns;
  if (count > 0 && rows > 0) {
    const usedColumns = Math.min(count, Math.ceil(limit / rows));
    const usedRows = Math.min(rows, Math.ceil(limit / usedColumns));
    const gridWidth = usedColumns * (width + gap) - gap;
    const gridHeight = usedRows * (height + gap) - gap;
    const x = direction < 0 ? left - gridWidth : right;
    const y = clamp(origin.y - gridHeight / 2, margin, viewport.height - margin - gridHeight);
    return Array.from({ length: Math.min(limit, usedColumns * usedRows) }, (_, index) => ({
      x: x + index % usedColumns * (width + gap), y: y + Math.floor(index / usedColumns) * (height + gap), width, height,
    }));
  }
  const above = origin.y - selectorHalfHeight - gap - margin;
  const below = viewport.height - margin - (origin.y + selectorHalfHeight + gap);
  const space = Math.max(above, below);
  if (space < height) return [];
  const fit = Math.min(limit, columns(viewport.width - 2 * margin));
  if (!fit) return [];
  const gridWidth = fit * (width + gap) - gap;
  const x = clamp(origin.x - gridWidth / 2, margin, viewport.width - margin - gridWidth);
  const y = below >= above ? origin.y + selectorHalfHeight + gap : origin.y - selectorHalfHeight - gap - height;
  return Array.from({ length: fit }, (_, index) => ({ x: x + index * (width + gap), y, width, height }));
}
function zonesNeedShortcuts(zones: Zone[], map: Bounds) {
  return zones.some(({ rect: [l, t, r, b] }, index) => {
    if ((r - l) * map.width < 600 * menuScale || (b - t) * map.height < 600 * menuScale) return true;
    const area = (r - l) * (b - t);
    const blockers = zones.flatMap(({ rect: [ll, tt, rr, bb] }, i) => {
      const other = (rr - ll) * (bb - tt);
      return (other < area || (other === area && i > index)) && l < rr && r > ll && t < bb && b > tt
        ? [[Math.max(l, ll), Math.max(t, tt), Math.min(r, rr), Math.min(b, bb)]] : [];
    });
    if (!blockers.length) return false;
    const xs = [...new Set([l, r, ...blockers.flatMap(rect => [rect[0], rect[2]])])].sort((a, b) => a - b);
    const ys = [...new Set([t, b, ...blockers.flatMap(rect => [rect[1], rect[3]])])].sort((a, b) => a - b);
    return xs.slice(1).every((ex, i) => ys.slice(1).every((ey, j) =>
      blockers.some(([x1, y1, x2, y2]) => x1 <= xs[i] && x2 >= ex && y1 <= ys[j] && y2 >= ey)));
  });
}

function fitMap(bounds: Bounds, aspect: number, padding = 0): Bounds {
  const height = Math.min(bounds.height - padding, (bounds.width - padding) / aspect);
  const width = height * aspect;
  return { x: bounds.x + (bounds.width - width) / 2, y: bounds.y + (bounds.height - height) / 2, width, height };
}

function desktopFrame(rects: Bounds[]) {
  const x = Math.min(...rects.map(rect => rect.x)), y = Math.min(...rects.map(rect => rect.y));
  return { x, y, width: Math.max(...rects.map(rect => rect.x + rect.width)) - x,
    height: Math.max(...rects.map(rect => rect.y + rect.height)) - y };
}

function projectFrame(rect: Bounds, source: Bounds, target: Bounds): Bounds {
  const scale = target.width / source.width;
  return { x: target.x + (rect.x - source.x) * scale, y: target.y + (rect.y - source.y) * scale,
    width: rect.width * scale, height: rect.height * scale };
}

function spaceScreens(rect: Bounds) {
  return fitMap(rect, rect.width / rect.height, Math.min(screenInset * 2, rect.width / 3, rect.height / 3));
}

export function snapPreviewZone(rect: Zone['rect'], map: Bounds) {
  const box = zoneBounds(rect, map);
  const x = Math.min(zoneInset, box.width / 4);
  const y = Math.min(zoneInset, box.height / 4);
  return { x: box.x + x, y: box.y + y, width: box.width - 2 * x, height: box.height - 2 * y };
}

export function layoutPreviewPanes(panes: NonNullable<LayoutChoice['panes']>, bounds: Bounds) {
  const rects = panes.map(pane => pane.desktopBounds);
  if (rects.every((rect): rect is Bounds => !!rect)) {
    const source = desktopFrame(rects);
    const target = fitMap(bounds, source.width / source.height);
    return panes.map((pane, i) => ({ zones: pane.zones, map: fitMap(spaceScreens(projectFrame(rects[i], source, target)), pane.aspect) }));
  }
  const width = bounds.width / panes.length;
  return panes.map((pane, i) => ({ zones: pane.zones, map: fitMap({ ...bounds, x: bounds.x + width * i, width }, pane.aspect, screenInset * 2) }));
}

function geometry(choice: Choice, bounds: Bounds, desktop = false): SnapNode {
  if (choice.type === 'page') return { ...choice, bounds, map: bounds, shortcuts: [] };
  const aspect = choice.type === 'layout' ? choice.aspect : choice.screen.aspect;
  const map = desktop && choice.type === 'screen' ? zoneBounds(choice.screen.workFrame ?? [0, 0, 100, 100], bounds) : fitMap(bounds, aspect);
  if (choice.type !== 'screen' || !zonesNeedShortcuts(choice.zones, map)) return { ...choice, bounds, map, shortcuts: [] };
  // Use a single grid when overlapping or narrow zones need separate hit targets.
  const columns = Math.min(6, Math.ceil(Math.sqrt(choice.zones.length)));
  const rows = Math.ceil(choice.zones.length / columns);
  const size = Math.min(46 * menuScale, bounds.width / columns, bounds.height / rows);
  const inset = Math.min(2, size / 4);
  const x = bounds.x + (bounds.width - columns * size) / 2;
  const y = bounds.y + bounds.height - rows * size;
  const shortcuts = choice.zones.map((_, index) => ({
    x: x + (index % columns) * size + inset, y: y + Math.floor(index / columns) * size + inset,
    width: size - 2 * inset, height: size - 2 * inset,
  }));
  return { ...choice, bounds, map, shortcuts };
}

function desktopNodes(choices: ScreenChoice[], origin: Point, radius: number, viewport: SnapMenuData['viewport'], side: number) {
  const rects = choices.map(choice => choice.screen.desktopBounds!);
  const source = desktopFrame(rects);
  const { width, height } = source;
  const leftRoom = origin.x - radius - gap - margin;
  const rightRoom = viewport.width - origin.x - radius - gap - margin;
  const preferredRoom = side < 0 ? leftRoom : rightRoom;
  const direction = preferredRoom >= 150 * menuScale || preferredRoom >= Math.max(leftRoom, rightRoom) ? side : -side;
  const room = direction < 0 ? leftRoom : rightRoom;
  const above = origin.y - selectorHalfHeight - gap - margin;
  const below = viewport.height - origin.y - selectorHalfHeight - gap - margin;
  const vertical = room < 95 * menuScale && Math.max(above, below) >= 95 * menuScale;
  const scale = Math.min((vertical ? viewport.width - 2 * margin : Math.max(1, room)) / width,
    (vertical ? Math.max(above, below) : viewport.height - 2 * margin) / height, previewWidth / width, previewHeight / height);
  const x = vertical ? clamp(origin.x - width * scale / 2, margin, viewport.width - margin - width * scale)
    : direction < 0 ? origin.x - radius - gap - width * scale : origin.x + radius + gap;
  const y = vertical ? below >= above ? origin.y + selectorHalfHeight + gap : origin.y - selectorHalfHeight - gap - height * scale
    : clamp(origin.y - height * scale / 2, margin, viewport.height - margin - height * scale);
  const target = { x, y, width: width * scale, height: height * scale };
  return choices.map((choice, index) => geometry(choice, spaceScreens(projectFrame(rects[index], source, target)), true));
}

export function snapWheel(data: SnapMenuData, gesture: SnapGesture, paired = false) {
  const { viewport, anchor } = data;
  const size = Math.max(.47, Math.min(1, viewport.width / 620, viewport.height / 410));
  const radius = Math.round(135 * menuScale * Math.max(.70, size));
  const halfHeight = selectorHalfHeight;
  const hub = 10 * menuScale;
  // Keep paired cards and the reserved edge space on the same pixel grid.
  // A fractional card at the exact fit boundary can make gridSlots flip sides.
  const sideSpace = Math.max(0, Math.floor(Math.min(previewWidth, (viewport.width - 2 * (radius + margin + gap)) / 2)));
  const inset = radius + margin + (paired ? sideSpace + gap : 0);
  const origin = { x: clamp(anchor.x, inset, viewport.width - inset),
    y: clamp(anchor.y, halfHeight + margin, viewport.height - halfHeight - margin) };
  const choices = choicesFor(data, gesture);
  let nodes: SnapNode[] = [];
  if (choices.length > 0) {
    const side = gesture.section === 'project' ? -1 : 1;
    if (choices.every((choice): choice is ScreenChoice => choice.type === 'screen' && !!choice.screen.desktopBounds)) {
      return { origin, radius, halfHeight, hub, nodes: desktopNodes(choices, origin, radius, viewport, side) };
    }
    const width = paired ? Math.min(sideSpace, previewWidth * Math.max(.60, size)) : previewWidth * Math.max(.60, size);
    const height = previewHeight * Math.max(.60, size);
    const limit = Math.min(6, choices.length);
    let slots = gridSlots(origin, radius, viewport, width, height, side, limit);
    if (slots.length < 2 && choices.length > slots.length) slots = gridSlots(origin, radius, viewport, 91 * menuScale, 77 * menuScale, side, limit);
    const pageSize = Math.max(1, choices.length > slots.length ? slots.length - 1 : slots.length);
    const total = Math.ceil(choices.length / pageSize);
    const page = gesture.page % total;
    const visible: Choice[] = choices.slice(page * pageSize, (page + 1) * pageSize);
    if (total > 1 && slots.length > 1) {
      // Keep the page target in the same slot on the last page.
      nodes.push(geometry({ type: 'page', page, total }, slots[pageSize]));
    }
    nodes = visible.slice(0, slots.length).map((choice, index) => geometry(choice, slots[index])).concat(nodes);
  }
  return { origin, radius, halfHeight, hub, nodes };
}

export type SnapWheel = ReturnType<typeof snapWheel>;

function destination(node: SnapNode, point: Point): SnapDestination | null {
  if (node.type !== 'screen') return null;
  let index = node.shortcuts.findIndex(rect => pointIn(point, rect));
  if (index < 0 && pointIn(point, node.map)) {
    let best = Infinity;
    node.zones.forEach(({ rect }, zone) => {
      const [l, t, r, b] = rect;
      const area = (r - l) * (b - t);
      if (area <= best && pointIn(point, snapPreviewZone(rect, node.map))) {
        index = zone;
        best = area;
      }
    });
  }
  return index < 0 ? null : { screenId: node.screen.id, group: node.group, zone: index };
}

function aimedAt(gesture: SnapGesture, wheel: SnapWheel, point: Point) {
  // A newly expanded map cannot be selected by the same pointer sample that
  // opened it, even when its card appears under the cursor.
  if (gesture.enteredAt && Math.hypot(point.x - gesture.enteredAt.x, point.y - gesture.enteredAt.y) < 8) return null;
  const node = wheel.nodes.find(node => pointIn(point, node.bounds));
  return node ? destination(node, point) : null;
}

export function snapRelease(gesture: SnapGesture, wheel: SnapWheel, point: Point) {
  return aimedAt(gesture, wheel, point);
}

export function trackSnapGesture(data: SnapMenuData, gesture: SnapGesture, wheel: SnapWheel, point: Point, now: number, previous?: Point): SnapGesture {
  const { origin, radius, halfHeight, hub } = wheel;
  const dx = point.x - origin.x, dy = point.y - origin.y;
  const onSelector = Math.abs(dy) <= halfHeight && Math.abs(dx) <= radius;
  if (onSelector && Math.abs(dx) >= hub && Math.hypot(point.x - data.anchor.x, point.y - data.anchor.y) >= 12) {
    const section = dx < 0 ? 'project' : 'custom';
    if (section !== gesture.section) return { ...initialSnapGesture, section, enteredAt: point };
  }
  if (!gesture.section) {
    const moved = Math.hypot(point.x - data.anchor.x, point.y - data.anchor.y) >= 12;
    if (!moved) return gesture;
    let crossing = 0;
    // Intersect fast pointer samples with the visible square tiles.
    if (!onSelector && previous) {
      const mx = point.x - previous.x, my = point.y - previous.y;
      for (const side of [-1, 1]) {
        if (mx * side <= 0) continue;
        const x = origin.x + side * (hub + radius) / 2;
        const fraction = (x - previous.x) / mx;
        if (fraction >= 0 && fraction <= 1 && Math.abs(previous.y + fraction * my - origin.y) <= halfHeight) {
          crossing = x - origin.x;
        }
      }
    }
    if (Math.abs(crossing) >= 10) return { ...initialSnapGesture, section: crossing < 0 ? 'project' : 'custom', enteredAt: point };
    // Diagonal motion may miss the short selector. Use the original pointer
    // direction once horizontal intent is clear, including near desktop edges.
    const horizontal = point.x - data.anchor.x;
    if (Math.abs(horizontal) >= 18 && Math.abs(horizontal) >= Math.abs(point.y - data.anchor.y) * .65 &&
      Math.abs(dx) >= hub) {
      return { ...initialSnapGesture, section: horizontal < 0 ? 'project' : 'custom', enteredAt: point };
    }
    return gesture;
  }
  const node = wheel.nodes.find(node => pointIn(point, node.bounds));
  if (node?.type === 'layout') {
    return { ...initialSnapGesture, section: 'custom', layoutId: node.id, enteredAt: point };
  }
  const dwell = node?.type === 'page' ? 'page' : onSelector && Math.abs(dx) < hub ? 'hub' : null;
  if (dwell && gesture.dwell === dwell && !gesture.dwellUsed && now - gesture.dwellSince >= 230) {
    if (node?.type === 'page') {
      return { ...gesture, page: (node.page + 1) % node.total, hovered: null, enteredAt: point, dwellUsed: true };
    }
    return { ...initialSnapGesture, section: gesture.layoutId ? 'custom' : null, enteredAt: point, dwell, dwellUsed: true };
  }
  const hovered = aimedAt(gesture, wheel, point);
  if (dwell === gesture.dwell && destinationKey(hovered) === destinationKey(gesture.hovered)) return gesture;
  return { ...gesture, hovered, dwell, dwellSince: dwell === gesture.dwell ? gesture.dwellSince : now,
    dwellUsed: dwell === gesture.dwell && gesture.dwellUsed };
}
