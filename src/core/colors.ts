import type { ColorFormat } from './types';

export function normalizeColor(value: unknown): string | undefined {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toUpperCase() : undefined;
}

export function formatColor(hex: string, format: ColorFormat): string {
  if (format === 'HEX') return hex;
  const channels = [1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16));
  if (format === 'RGB') return `rgb(${channels.join(', ')})`;
  const [r, g, b] = channels.map(value => value / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), range = max - min;
  const percent = (part: number) => Math.round(part * 100) + '%';
  if (format === 'CMYK') {
    const inks = max ? [r, g, b].map(channel => (max - channel) / max) : [0, 0, 0];
    return `cmyk(${[...inks, 1 - max].map(percent).join(', ')})`;
  }
  const hue = !range ? 0 : max === r ? (g - b) / range : max === g ? 2 + (b - r) / range : 4 + (r - g) / range;
  const degrees = Math.round((hue * 60 + 360) % 360) % 360;
  if (format === 'HSV') return `hsv(${degrees}, ${percent(max ? range / max : 0)}, ${percent(max)})`;
  const lightness = (max + min) / 2;
  return `hsl(${degrees}, ${percent(range ? range / (1 - Math.abs(2 * lightness - 1)) : 0)}, ${percent(lightness)})`;
}
