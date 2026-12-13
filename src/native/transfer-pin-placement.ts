import type { Bounds } from '../core/types';

export function initialTransferPin(image: { width: number; height: number }, area: Bounds, dpi: number): Bounds {
  const scale = Math.min(1, 420 * dpi / image.width, 360 * dpi / image.height,
    area.width * .55 / image.width, area.height * .6 / image.height);
  const width = Math.max(20, Math.round(image.width * scale));
  const height = Math.max(20, Math.round(image.height * scale));
  return {
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + (area.height - height) / 2),
    width, height,
  };
}

export function resizeTransferPin(
  current: Bounds,
  image: { width: number; height: number },
  factor: number | null,
  anchor: { x: number; y: number },
): Bounds {
  const longest = Math.max(image.width, image.height);
  const scale = factor === null ? 1 : Math.max(48 / longest,
    Math.min(16384 / longest, Math.min(current.width / image.width, current.height / image.height) * factor));
  const width = Math.max(20, Math.round(image.width * scale));
  const height = Math.max(20, Math.round(image.height * scale));
  return {
    x: Math.round(current.x + (current.width - width) * anchor.x),
    y: Math.round(current.y + (current.height - height) * anchor.y),
    width, height,
  };
}
