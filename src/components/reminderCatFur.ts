// Fixed directional pencil marks follow each curved patch of coat. Keeping
// their positions deterministic prevents the grain from flickering in motion.
export function drawCatFur(
  ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, angle: number, count: number,
) {
  ctx.save();
  ctx.lineCap = 'round';
  for (let i = 0; i < count; i++) {
    const direction = i * 2.399963;
    const radius = Math.sqrt((i + .5) / count);
    const px = x + Math.cos(direction) * radius * rx;
    const py = y + Math.sin(direction) * radius * ry;
    const tilt = angle + .32 * (px - x) / rx + .20 * Math.sin(i * 1.94);
    const length = 1.5 + 2.3 * (.5 + .5 * Math.sin(i * 3.94));
    ctx.strokeStyle = i % 4 === 0 ? '#8a7d70' : i % 4 === 1 ? '#100e0d' : '#62574e';
    ctx.globalAlpha = .25 + .15 * Math.sin(i * 1.72) ** 2;
    ctx.lineWidth = i % 6 === 0 ? .74 : .49;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.quadraticCurveTo(
      px + Math.cos(tilt - .35) * length * .55, py + Math.sin(tilt - .35) * length * .55,
      px + Math.cos(tilt) * length, py + Math.sin(tilt) * length,
    );
    ctx.stroke();
  }
  ctx.restore();
}
