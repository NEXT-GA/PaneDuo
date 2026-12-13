type RGB = [number, number, number];
export type Mosaic = { columns: number; rows: number; cells: (RGB | null)[] };
export type PaletteDraft = { name: string; mosaic: Mosaic };

export async function makePaletteDraft(file: File): Promise<PaletteDraft> {
  const mosaic = await readMosaic(file);
  if (!mosaic.cells.some(Boolean)) throw new Error('Transparent image');
  return { name: file.name, mosaic };
}

export function hexColor(rgb: RGB) {
  return '#' + rgb.map(value => Math.round(value).toString(16).padStart(2, '0')).join('').toUpperCase();
}

export async function readMosaic(file: File): Promise<Mosaic> {
  if (file.size > 32 * 1024 * 1024) throw new Error('Image too large');
  const image = await createImageBitmap(file);
  const longest = Math.max(image.width, image.height);
  const columns = Math.max(1, Math.round(16 * image.width / longest));
  const rows = Math.max(1, Math.round(16 * image.height / longest));
  const block = 16;
  const canvas = document.createElement('canvas');
  canvas.width = columns * block;
  canvas.height = rows * block;
  try {
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas unavailable');
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    const cells = Array.from({ length: columns * rows }, (_, index): RGB | null => {
      const x = (index % columns) * block;
      const y = Math.floor(index / columns) * block;
      let weight = 0;
      const sum: RGB = [0, 0, 0];
      for (let row = y; row < y + block; row++) {
        for (let col = x; col < x + block; col++) {
          const offset = (row * canvas.width + col) * 4;
          const alpha = data[offset + 3];
          weight += alpha;
          sum[0] += data[offset] * alpha;
          sum[1] += data[offset + 1] * alpha;
          sum[2] += data[offset + 2] * alpha;
        }
      }
      return weight ? [sum[0] / weight, sum[1] / weight, sum[2] / weight] : null;
    });
    return { columns, rows, cells };
  } finally { image.close(); }
}

export function extractPalette(cells: Mosaic['cells'], count: number) {
  const clusters = cells.flatMap(rgb => rgb ? [{ rgb, area: 1 }] : []);
  while (clusters.length > count && clusters.length > 1) {
    let nearest = Infinity;
    let first = 0;
    let second = 1;
    for (let i = 0; i < clusters.length - 1; i++) {
      const [r, g, b] = clusters[i].rgb;
      for (let j = i + 1; j < clusters.length; j++) {
        const [otherR, otherG, otherB] = clusters[j].rgb;
        const distance = 2 * (r - otherR) ** 2 + 4 * (g - otherG) ** 2 + 3 * (b - otherB) ** 2;
        if (distance < nearest) { nearest = distance; first = i; second = j; }
      }
    }
    const a = clusters[first];
    const b = clusters[second];
    const area = a.area + b.area;
    const rgb = a.rgb.map((value, channel) => (value * a.area + b.rgb[channel] * b.area) / area) as RGB;
    clusters[first] = { rgb, area };
    clusters.splice(second, 1);
  }
  return [...new Set(clusters.sort((a, b) => b.area - a.area).map(cluster => hexColor(cluster.rgb)))];
}
