import { normalizeColor } from './colors';

export type PaletteFormat = 'css' | 'tailwind3' | 'tailwind4' | 'ase';
export type PaletteExportFormat = PaletteFormat | 'illustrator';

export function palettePrefix(value: string) {
  return value.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-')
    .replace(/^[^a-z]+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'palette';
}

export function exportPalette(colors: string[], prefix: string, format: PaletteFormat) {
  const base = palettePrefix(prefix);
  const swatches = colors.flatMap(color => normalizeColor(color) ?? []);
  const entries = swatches.map((hex, index) => ({ name: base + '-' + (index + 1), hex }));
  if (format === 'tailwind3') {
    const values = Object.fromEntries(entries.map(({ name, hex }) => [name, hex]));
    return 'module.exports = ' + JSON.stringify({ theme: { extend: { colors: values } } }, null, 2) + ';\n';
  }
  if (format !== 'ase') {
    const declaration = entries.map(({ name, hex }) => '  --' + (format === 'tailwind4' ? 'color-' : '') + name + ': ' + hex + ';').join('\n');
    return (format === 'tailwind4' ? '@theme' : ':root') + ' {\n' + declaration + '\n}\n';
  }
  // ASE uses big-endian values, NUL-terminated UTF-16 names, and three float32 RGB channels.
  const bytes = new Uint8Array(12 + entries.reduce((size, entry) => size + 28 + entry.name.length * 2, 0));
  const data = new DataView(bytes.buffer);
  bytes.set([0x41, 0x53, 0x45, 0x46]);
  data.setUint16(4, 1);
  data.setUint32(8, entries.length);
  let at = 12;
  for (const { name, hex } of entries) {
    data.setUint16(at, 1);
    data.setUint32(at + 2, 22 + name.length * 2);
    data.setUint16(at + 6, name.length + 1);
    at += 8;
    for (let i = 0; i < name.length; i++, at += 2) data.setUint16(at, name.charCodeAt(i));
    at += 2;
    bytes.set([0x52, 0x47, 0x42, 0x20], at);
    at += 4;
    for (const start of [1, 3, 5]) {
      data.setFloat32(at, parseInt(hex.slice(start, start + 2), 16) / 255);
      at += 4;
    }
    data.setUint16(at, 2);
    at += 2;
  }
  return bytes;
}
