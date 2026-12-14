import type { CapturedWindow, DisplayInfo, DockEdge, PanelLayout, RevealRegion } from '../../src/core/types';
import { monitorDockKey } from '../core/monitor-dock';

type Rect = { x: number; y: number; width: number; height: number };
type Size = Pick<Rect, 'width' | 'height'>;
export const workbenchPopupSizes = {
  'audio-panel': { width: 424, height: 580 },
  'power-panel': { width: 392, height: 294 },
  note: { width: 460, height: 560 },
  'task-edit': { width: 460, height: 428 },
  'task-date': { width: 364, height: 444 },
  'workspace-edit': { width: 404, height: 444 },
  'image-palette': { width: 472, height: 536 },
};
const popupGap = 8;

export function workbenchPopupPlacement(area: Rect, owner: Rect, anchor: Rect, edge: PanelLayout['edge'], size: Size, minimumScale = 0.72) {
  const x = Math.max(area.x, owner.x);
  const y = Math.max(area.y, owner.y);
  const right = Math.min(area.x + area.width, owner.x + owner.width);
  const bottom = Math.min(area.y + area.height, owner.y + owner.height);
  const regions = {
    left: { ...area, width: x - popupGap - area.x },
    right: { ...area, x: right + popupGap, width: area.x + area.width - right - popupGap },
    above: { ...area, height: y - popupGap - area.y },
    below: { ...area, y: bottom + popupGap, height: area.y + area.height - bottom - popupGap },
  };
  const order = edge === 'left' ? ['right', 'below', 'above', 'left'] as const :
    edge === 'right' ? ['left', 'below', 'above', 'right'] as const : ['below', 'right', 'left', 'above'] as const;
  const candidates = order.map(side => {
    const region = regions[side];
    const scale = Math.min(1, Math.floor(100 * Math.min(region.width / size.width, region.height / size.height)) / 100);
    return { side, region, scale };
  }).filter(candidate => candidate.scale >= minimumScale);
  const selected = candidates.sort((a, b) => b.scale - a.scale)[0];
  if (!selected) return undefined;
  const { region, side, scale } = selected;
  const width = Math.floor(size.width * scale);
  const height = Math.floor(size.height * scale);
  return { scale, bounds: fitBounds({
    x: side === 'left' ? region.x + region.width - width : side === 'right' ? region.x : anchor.x,
    y: side === 'above' ? region.y + region.height - height : side === 'below' ? region.y : anchor.y,
    width, height,
  }, region) };
}

// Prefer free space beside the whole dock. A full-width or very tall dock may
// leave only the area beside the source card available on this display.
export function systemPopupPlacement(area: Rect, dock: Rect, card: Rect, edge: PanelLayout['edge'], size: Size) {
  const side = card.x + card.width / 2 > area.x + area.width / 2 ? 'right' : 'left';
  return workbenchPopupPlacement(area, dock, card, edge, size)
    ?? workbenchPopupPlacement(area, card, card, side, size);
}

export function workbenchPopupStandalone(area: Rect, size: Size) {
  const scale = Math.min(1, Math.min(area.width / size.width, area.height / size.height));
  const width = size.width * scale;
  const height = size.height * scale;
  return { scale, bounds: fitBounds({ x: area.x + (area.width - width) / 2, y: area.y + (area.height - height) / 2, width, height }, area) };
}

export function workbenchPopupRoom(area: Rect, edge: PanelLayout['edge'], size: Size) {
  const narrow = { ...area, width: Math.floor(area.width * 0.62) };
  if (edge === 'right') narrow.x = area.x + area.width - narrow.width;
  const shallow = { ...area, height: Math.floor(area.height * 0.58) };
  const rooms = edge === 'top' ? [shallow, narrow] : [narrow, shallow];
  return rooms.map(room => ({ room, popup: workbenchPopupPlacement(area, room, room, edge, size, 0.2) }))
    .filter(entry => entry.popup).sort((a, b) => b.popup!.scale - a.popup!.scale)[0];
}

export function colorPanelBounds(area: Rect, owner: Rect, anchor: Rect, edge: PanelLayout['edge'], inset: number): Rect {
  const gap = 6;
  const size = { width: 316 + inset * 2, height: 328 + inset * 2 };
  const right = area.x + area.width;
  const bottom = area.y + area.height;
  const ownerRight = owner.x + owner.width;
  const ownerBottom = owner.y + owner.height;
  const x = anchor.x - inset;
  const y = anchor.y - inset;
  if (edge !== 'top') {
    const sideSpaces = (rect: Rect) => {
      const left = { start: rect.x - gap, room: rect.x - gap - area.x, before: true };
      const beyond = rect.x + rect.width + gap;
      const rightSide = { start: beyond, room: right - beyond, before: false };
      return edge === 'left' ? [rightSide, left] : [left, rightSide];
    };
    const sides = [...sideSpaces(owner), ...sideSpaces(anchor)];
    const side = sides.find(item => item.room >= size.width - inset)
      ?? sides.find(item => item.room >= 238)
      ?? sideSpaces(anchor)[0];
    const width = Math.min(size.width, Math.max(238 + inset, side.room + inset));
    return fitBounds({ x: side.before ? side.start - width + inset : side.start - inset, y, width, height: size.height }, area);
  }
  const regions = [
    { axis: 'height', start: ownerBottom + gap, available: bottom - ownerBottom - gap, before: false },
    { axis: 'width', start: ownerRight + gap, available: right - ownerRight - gap, before: false },
    { axis: 'width', start: owner.x - gap, available: owner.x - area.x - gap, before: true },
    { axis: 'height', start: owner.y - gap, available: owner.y - area.y - gap, before: true },
  ] as const;
  const region = regions.find(item => item.available >= size[item.axis] - inset)
    ?? regions.filter(item => item.available >= (item.axis === 'height' ? 260 : 238))
      .sort((a, b) => b.available / size[b.axis] - a.available / size[a.axis])[0];
  if (!region) return fitBounds({ x, y: ownerBottom - size.height, ...size }, area);
  const extent = Math.min(size[region.axis], region.available + inset);
  const start = region.before ? region.start - extent + inset : region.start - inset;
  return fitBounds(region.axis === 'height'
    ? { x, y: start, width: size.width, height: extent }
    : { x: start, y, width: extent, height: size.height }, area);
}

export function dockPanelScale({ width, height }: Pick<Rect, 'width' | 'height'>): number {
  // Use the usable size in Windows logical pixels, regardless of orientation.
  const ratio = Math.min(Math.max(width, height) / 1280, Math.min(width, height) / 820);
  return Math.max(0.8, Math.min(1, Math.floor(ratio * 100) / 100));
}

const dockMargin = 8;
const dockTopInset = (area: Rect) => Math.min(24, Math.floor(area.height / 8));

export function attachDockPanel(area: Rect, edge: DockEdge, bounds: Rect): Rect {
  const top = edge === 'top';
  const height = Math.min(bounds.height, area.height - (top ? dockTopInset(area) : dockMargin) - dockMargin);
  const width = Math.min(bounds.width, area.width - 2 * dockMargin);
  const x = edge === 'left' ? area.x + dockMargin : edge === 'right' ? area.x + area.width - width - dockMargin
    : Math.max(area.x + dockMargin, Math.min(bounds.x, area.x + area.width - width - dockMargin));
  const y = top ? area.y + dockTopInset(area)
    : Math.max(area.y + dockMargin, Math.min(bounds.y, area.y + area.height - height - dockMargin));
  return { x: Math.round(x), y: Math.round(y), width, height };
}

// Record the fraction of available travel along the edge, independent of DPI and desktop origin.
export function dockAnchor(area: Rect, edge: DockEdge, bounds: Rect): Rect {
  const start = attachDockPanel(area, edge, { ...bounds, x: area.x, y: area.y });
  const end = attachDockPanel(area, edge, { ...bounds, x: area.x + area.width, y: area.y + area.height });
  const fraction = (value: number, lo: number, hi: number) =>
    hi > lo ? Math.max(0, Math.min(1, (value - lo) / (hi - lo))) : .5;
  return { x: fraction(bounds.x, start.x, end.x), y: fraction(bounds.y, start.y, end.y), width: 0, height: 0 };
}

export function restoreDockAnchor(area: Rect, edge: DockEdge, bounds: Rect, anchor: Point): Rect {
  const start = attachDockPanel(area, edge, { ...bounds, x: area.x, y: area.y });
  const end = attachDockPanel(area, edge, { ...bounds, x: area.x + area.width, y: area.y + area.height });
  return attachDockPanel(area, edge, {
    ...bounds, x: start.x + (end.x - start.x) * anchor.x, y: start.y + (end.y - start.y) * anchor.y,
  });
}

type Point = Pick<Rect, 'x' | 'y'>;

export function dockEdgeAt(area: Rect, point: Point, preferred: DockEdge, nearby: number): DockEdge {
  const distances = {
    top: Math.abs(point.y - area.y),
    left: Math.abs(point.x - area.x),
    right: Math.abs(point.x - (area.x + area.width - 1)),
  };
  const nearest = (['top', 'left', 'right'] as const).reduce((a, b) => distances[b] < distances[a] ? b : a);
  return distances[nearest] <= nearby && distances[preferred] > distances[nearest] + 6 ? nearest : preferred;
}

export function isDockRevealPoint(area: Rect, point: Point, edge: DockEdge, region: RevealRegion, depth: number): boolean {
  const dx = point.x - area.x, dy = point.y - area.y;
  if (dx < 0 || dx >= area.width || dy < 0 || dy >= area.height) return false;
  if (edge === 'left') return dx < depth;
  if (edge === 'right') return dx >= area.width - depth;
  if (dy >= depth) return false;
  const third = dx < area.width / 3 ? 'left' : dx < area.width * 2 / 3 ? 'center' : 'right';
  return region === 'top' || region === third || (region === 'corners' && third !== 'center');
}

// Preserve the measured 150% DPI rectangle, including fractional logical pixels.
export function landscapeSettingsBounds(area: Rect): Rect {
  const width = Math.min(2172 / 1.5, area.width);
  const height = Math.min(1229 / 1.5, area.height);
  return {
    x: area.x + (area.width - width) * 883 / (3840 - 2172),
    y: area.y + Math.max(0, area.height - height - 19 / 1.5),
    width, height,
  };
}

export function dockPanelBounds(
  area: Rect, layout: PanelLayout, count: number, saved?: Pick<Rect, 'width' | 'height'>, expandedCount = count,
): Rect {
  const { edge, portrait } = layout;
  const side = edge !== 'top';
  const railOnly = side && count === 0;
  const verticalStack = side && portrait;
  const margin = dockMargin;
  const top = side ? margin : dockTopInset(area);
  const wideTop = !side && !portrait && area.width >= 1890;
  // The dense landscape grid has 190px cards, 8px gaps and 8px of padding at each end.
  const topWidth = portrait ? 1450 : wideTop ? 2541 : Math.max(1450, Math.max(count, expandedCount) * 198 + 8);
  const preferredWidth = railOnly ? 88 : verticalStack ? 620 : side ? 1440 : topWidth;
  const scale = dockPanelScale(area);
  const width = Math.min(Math.round((railOnly ? preferredWidth : saved?.width ?? preferredWidth) * scale), area.width - margin * 2);
  const layoutWidth = Math.floor(width / scale);
  const portraitTop = !side && portrait;
  const columns = portraitTop ? (layoutWidth <= 490 ? 1 : layoutWidth <= 1020 ? 2 : 3)
    : !side && count >= 7 ? count : verticalStack ? 1 : layoutWidth <= 490 ? 1 : layoutWidth <= 1020 ? 2
    : count === 6 && layoutWidth < 1380 ? 3 : count === 5 && layoutWidth < 1120 ? 3 : count;
  const rows = Math.max(1, Math.ceil(count / Math.max(1, columns)));
  const sideColumns = verticalStack || layoutWidth < 750 ? 1 : layoutWidth < 1150 ? 2 : 3;
  const preferredHeight = portraitTop && layoutWidth > 1020
    ? Math.round(layoutWidth * 842 / 1424)
    : verticalStack ? Math.max(1, expandedCount) * 420 + 24
    : railOnly ? 680 : side ? Math.ceil(Math.max(1, count) / sideColumns) * 420 + 24
    : Math.max(wideTop ? Math.round(layoutWidth * 532 / 2541) : 372, rows * 250 + 68);
  // Reserve a two-line shortcut rail and keep the cards usable even with old saved bounds.
  const portraitMinimum = portraitTop && count > 0 ? rows * 270 + (rows - 1) * 8 + 136 : 0;
  // Single row, shell borders and outer gutters. Round outwards at fractional DPI.
  const topRailHeight = Math.ceil((56 + 2 + 2 * 8) * scale);
  const height = Math.min(!side && count === 0 ? topRailHeight : Math.round(Math.max(portraitMinimum, saved?.height ?? preferredHeight) * scale), area.height - top - margin);
  return {
    x: Math.round(edge === 'left' || (wideTop && !saved && area.width <= 2560) ? area.x + margin : edge === 'right' ? area.x + area.width - width - margin : area.x + (area.width - width) / 2),
    y: Math.round(side ? area.y + (area.height - height) / 2 : area.y + top),
    width: Math.round(width), height: Math.round(height),
  };
}

export function fitBounds(bounds: Rect, workArea: Rect): Rect {
  const width = Math.max(80, Math.min(Math.round(bounds.width), workArea.width));
  const height = Math.max(60, Math.min(Math.round(bounds.height), workArea.height));
  return {
    x: Math.round(Math.max(workArea.x, Math.min(bounds.x, workArea.x + workArea.width - width))),
    y: Math.round(Math.max(workArea.y, Math.min(bounds.y, workArea.y + workArea.height - height))),
    width,
    height,
  };
}

export function savedDisplayFrame(saved: CapturedWindow): Rect | undefined {
  if (saved.displayFrame) return saved.displayFrame;
  const old = saved.nativePlacement;
  if (!old) return undefined;
  return {
    x: Math.round(saved.bounds.x - (old.bounds.x - old.displayBounds.x) / old.scaleFactor),
    y: Math.round(saved.bounds.y - (old.bounds.y - old.displayBounds.y) / old.scaleFactor),
    width: Math.round(old.displayBounds.width / old.scaleFactor),
    height: Math.round(old.displayBounds.height / old.scaleFactor),
  };
}

export function sameRect(first: Rect, second: Rect) {
  return Math.abs(first.x - second.x) <= 1 && Math.abs(first.y - second.y) <= 1 &&
    Math.abs(first.width - second.width) <= 1 && Math.abs(first.height - second.height) <= 1;
}

export function matchWorkspaceDisplay<T extends DisplayInfo>(saved: CapturedWindow, displays: T[]): T | undefined {
  if (saved.displayKey) return displays.find(display => monitorDockKey(display) === saved.displayKey)
    ?? displays.find(display => display.id === saved.displayId && !display.monitorDevicePaths?.length);
  const byId = displays.find(display => display.id === saved.displayId);
  const frame = savedDisplayFrame(saved);
  if (!frame) return byId;
  const exact = displays.filter(display => sameRect(display.bounds, frame));
  if (exact.length === 1) return exact[0];
  // Old layouts have geometry but no device path. A unique match can recover them after source IDs swap.
  const sameSize = displays.filter(display => Math.abs(display.bounds.width - frame.width) <= 1 &&
    Math.abs(display.bounds.height - frame.height) <= 1);
  if (sameSize.length === 1) return sameSize[0];
  const sameShape = displays.filter(display => Math.abs(Math.log(
    (display.bounds.width / display.bounds.height) / (frame.width / frame.height))) < .06);
  return sameShape.length === 1 ? sameShape[0] : sameShape.find(display => display === byId);
}

export function targetBounds(saved: CapturedWindow, displays: DisplayInfo[]): Rect {
  const original = matchWorkspaceDisplay(saved, displays);
  const display = original ?? displays.find(item => item.primary) ?? displays[0];
  if (!display) return saved.bounds;
  const area = display.bounds;
  const frame = savedDisplayFrame(saved);
  const bounds = frame && (!original || !sameRect(frame, area)) ? {
    x: Math.round(area.x + (saved.bounds.x - frame.x) * area.width / frame.width),
    y: Math.round(area.y + (saved.bounds.y - frame.y) * area.height / frame.height),
    width: Math.round(saved.bounds.width * area.width / frame.width),
    height: Math.round(saved.bounds.height * area.height / frame.height),
  } : saved.bounds;
  const { x, y, width, height } = bounds;
  // Snapped windows have invisible resize borders beyond the monitor edges.
  const edgeMargin = 16;
  if (original && x >= area.x - edgeMargin && y >= area.y - edgeMargin &&
      x + width <= area.x + area.width + edgeMargin && y + height <= area.y + area.height + edgeMargin) return bounds;
  return fitBounds(bounds, display.workArea);
}

export function workspacePreviewWindow(saved: CapturedWindow, displays: DisplayInfo[]): CapturedWindow {
  const display = matchWorkspaceDisplay(saved, displays);
  if (!display) {
    return displays.some(item => item.id === saved.displayId)
      ? { ...saved, displayId: 'offline:' + (saved.displayKey ?? saved.displayId) }
      : saved;
  }
  const key = monitorDockKey(display);
  return { ...saved, displayId: display.id, displayKey: key === display.id ? undefined : key,
    displayFrame: display.bounds, bounds: targetBounds(saved, [display]) };
}

export function mapDisplayRect(rect: Rect, source: { x: number; y: number }, target: { x: number; y: number }, ratio: number): Rect {
  const x = target.x + (rect.x - source.x) * ratio;
  const y = target.y + (rect.y - source.y) * ratio;
  return { x: Math.round(x), y: Math.round(y), width: Math.round(x + rect.width * ratio) - Math.round(x),
    height: Math.round(y + rect.height * ratio) - Math.round(y) };
}

function executableIdentity(path: string): string {
  const normalized = path.replaceAll('/', '\\').toLowerCase();
  const packaged = /^[a-z]:\\(?:[^\\]+\\)*windowsapps\\([a-z0-9.-]+)_\d+(?:\.\d+){3}_(?:x64|x86|arm64|arm|neutral)_[a-z0-9.~-]*_([a-z0-9]+)\\(.+\.exe)$/.exec(normalized);
  if (!packaged) return normalized;
  const [, name, publisher, executable] = packaged;
  return `msix:${name}_${publisher}\\${executable}`;
}

/** Reuse an existing HWND only when its process identity still matches. */
export function matchWindow(saved: CapturedWindow, current: CapturedWindow[], used: Set<string>, allowFallback = true): CapturedWindow | undefined {
  const identity = executableIdentity(saved.exePath);
  const sameProcess = (candidate: CapturedWindow) => {
    if (candidate.processName.toLowerCase() !== saved.processName.toLowerCase()) return false;
    if (identity && candidate.exePath) return identity === executableIdentity(candidate.exePath);
    return true;
  };
  const available = current.filter((item) => !used.has(item.handle) && sameProcess(item));
  const folderKey = saved.folderPath?.toLowerCase();
  if (folderKey) {
    const matches = available.filter(item => item.folderPath?.toLowerCase() === folderKey ||
      item.folderTabs?.some(path => path.toLowerCase() === folderKey));
    const savedTabs = saved.folderTabs ?? [];
    const overlap = (item: CapturedWindow) => savedTabs.filter(path =>
      item.folderTabs?.some(candidate => candidate.toLowerCase() === path.toLowerCase())).length;
    return matches.find(item => item.handle === saved.handle) ?? matches.sort((a, b) => overlap(b) - overlap(a))[0];
  }
  return available.find((item) => item.handle === saved.handle)
    ?? available.find((item) => item.title === saved.title)
    ?? (allowFallback && saved.processName.toLowerCase() !== 'explorer' && available.length === 1 ? available[0] : undefined);
}
