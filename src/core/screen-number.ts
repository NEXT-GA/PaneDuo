import type { DisplayInfo } from './types';

type NumberedDisplay = Pick<DisplayInfo, 'id' | 'displayNumber' | 'primary'>;

export function windowsScreenNumber(displayId: string): number | undefined {
  const match = /^\\\\\.\\DISPLAY([1-9]\d*)$/i.exec(displayId);
  return match ? Number(match[1]) : undefined;
}

export function screenNumber(displayId: string, fallbackIndex: number, number?: number): number {
  return number ?? windowsScreenNumber(displayId) ?? fallbackIndex + 1;
}

export function osdScreenNumber(monitorId: string, displays: readonly NumberedDisplay[] = []): number | undefined {
  // The display worker builds the ID as Windows device name | physical monitor name | occurrence.
  const source = monitorId.split('|', 1)[0];
  return displays.find(display => display.id === source)?.displayNumber ?? windowsScreenNumber(source);
}

export function orderOsdMonitors<T extends { id: string }>(monitors: readonly T[], displays: readonly NumberedDisplay[]): T[] {
  const primaryId = displays.find(display => display.primary)?.id;
  const rank = (id: string) => {
    return id.split('|', 1)[0] === primaryId ? 0 : osdScreenNumber(id, displays) ?? Number.MAX_SAFE_INTEGER;
  };
  return [...monitors].sort((a, b) => rank(a.id) - rank(b.id));
}
