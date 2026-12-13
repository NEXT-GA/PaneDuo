import type { Bounds, DisplayInfo, MouseCalibration, MouseDisplay } from '../core/types';

export type MonitorMeasurement = Bounds & { id?: string; widthMm: number; heightMm: number };

export function windowsDisplayPositions(monitors: MouseDisplay[]) {
  const primary = monitors.find(monitor => monitor.primary);
  if (!primary || monitors.length < 2) throw new Error('需要两台或更多扩展显示器');
  const placed = [{ monitor: primary, next: { ...primary.pixels, x: 0, y: 0 } }];
  const remaining = new Set(monitors.filter(monitor => monitor !== primary));
  const overlap = (a: number, sizeA: number, b: number, sizeB: number) =>
    Math.min(a + sizeA, b + sizeB) - Math.max(a, b);
  while (remaining.size) {
    let best: { monitor: MouseDisplay; next: Bounds; gap: number } | undefined;
    for (const { monitor: origin, next: a } of placed) {
      for (const monitor of remaining) {
        const p = origin.physical, q = monitor.physical, b = monitor.pixels;
        for (const horizontal of [true, false]) {
          const [axis, size, along, length] = horizontal
            ? ['x', 'width', 'y', 'height'] as const : ['y', 'height', 'x', 'width'] as const;
          const shared = overlap(p[along], p[length], q[along], q[length]);
          if (shared <= 0) continue;
          const after = q[axis] + q[size] / 2 > p[axis] + p[size] / 2;
          const gap = Math.abs(after ? q[axis] - p[axis] - p[size] : p[axis] - q[axis] - q[size]);
          if (best && gap >= best.gap) continue;
          const midpoint = Math.max(p[along], q[along]) + shared / 2;
          const offset = Math.round((midpoint - p[along]) * a[length] / p[length]
            - (midpoint - q[along]) * b[length] / q[length]);
          const next = { ...b,
            [axis]: after ? a[axis] + a[size] : a[axis] - b[size],
            [along]: a[along] + Math.max(1 - b[length], Math.min(a[length] - 1, offset)),
          };
          if (placed.some(({ next: other }) => overlap(next.x, next.width, other.x, other.width) > 0 &&
              overlap(next.y, next.height, other.y, other.height) > 0)) continue;
          best = { monitor, next, gap };
        }
      }
    }
    if (!best) throw new Error('当前校准无法形成连续的 Windows 屏幕排列，请调整屏幕位置后重试');
    placed.push(best);
    remaining.delete(best.monitor);
  }
  return placed.map(({ monitor, next }) => ({ current: monitor.pixels, x: next.x, y: next.y }));
}

export function makeMouseLayout(
  displays: DisplayInfo[], pixelsFor: (display: DisplayInfo) => Bounds,
  measurements: MonitorMeasurement[], calibration: Record<string, MouseCalibration>,
): MouseDisplay[] {
  const monitors = displays.map(display => {
    // Cursor input uses the live desktop rectangles. Display mode and EDID data can
    // arrive later after a resolution change and must not replace these rectangles.
    const pixels = pixelsFor(display);
    const measurement = measurements.find(item => item.id?.toLowerCase() === display.id.toLowerCase()) ??
      measurements.find(item => !item.id && item.x === pixels.x && item.y === pixels.y &&
        item.width === pixels.width && item.height === pixels.height);
    const measured = !!measurement && measurement.widthMm > 0 && measurement.heightMm > 0;
    const custom = calibration[display.id];
    const estimate = 25.4 / (96 * display.scaleFactor);
    return { id: display.id, label: display.label, primary: display.primary, pixels,
      measured, physical: { x: 0, y: 0,
        width: custom?.width ?? (measured ? measurement.widthMm : Math.round(pixels.width * estimate)),
        height: custom?.height ?? (measured ? measurement.heightMm : Math.round(pixels.height * estimate)) } };
  });
  if (!monitors.length) return monitors;
  const primary = monitors.find(item => item.primary) ?? monitors[0];
  const pending = new Set(monitors.filter(item => item !== primary));
  const placed = [primary];
  function position(target: MouseDisplay, x: number, y: number) {
    target.physical.x = Math.round(x * 10) / 10;
    target.physical.y = Math.round(y * 10) / 10;
    pending.delete(target);
  }
  position(primary, 0, 0);
  for (const origin of placed) {
    const a = origin.pixels, p = origin.physical;
    for (const target of pending) {
      const b = target.pixels, q = target.physical;
      const horizontalOverlap = Math.min(a.x + a.width, b.x + b.width) > Math.max(a.x, b.x);
      const verticalOverlap = Math.min(a.y + a.height, b.y + b.height) > Math.max(a.y, b.y);
      if (verticalOverlap && Math.abs(a.x + a.width - b.x) <= 1) position(target, p.x + p.width, p.y + (b.y - a.y) * p.height / a.height);
      else if (verticalOverlap && Math.abs(b.x + b.width - a.x) <= 1) position(target, p.x - q.width, p.y + (b.y - a.y) * p.height / a.height);
      else if (horizontalOverlap && Math.abs(a.y + a.height - b.y) <= 1) position(target, p.x + (b.x - a.x) * p.width / a.width, p.y + p.height);
      else if (horizontalOverlap && Math.abs(b.y + b.height - a.y) <= 1) position(target, p.x + (b.x - a.x) * p.width / a.width, p.y - q.height);
      else continue;
      placed.push(target);
    }
  }
  for (const target of pending) {
    const a = primary.pixels, p = primary.physical, b = target.pixels;
    position(target, p.x + (b.x - a.x) * p.width / a.width, p.y + (b.y - a.y) * p.height / a.height);
  }
  // Infer every monitor's default position before applying manual offsets.
  // Otherwise a calibrated monitor also shifts its uncalibrated neighbors.
  for (const monitor of monitors) {
    const custom = calibration[monitor.id];
    monitor.physical.x = custom?.x ?? monitor.physical.x;
    monitor.physical.y = custom?.y ?? monitor.physical.y;
  }
  return monitors;
}
