import { drawCatFur } from './reminderCatFur';

type Expression = 'walk' | 'chase' | 'talk' | 'peek';

const fur = '#231f1d';
const paper = '#fff';
const fullTurn = Math.PI * 2;

function easeIn(value: number, low: number, high: number) {
  const t = Math.max(0, Math.min(1, (value - low) / (high - low)));
  return t * t * (3 - 2 * t);
}

// Yaw is the tangent to the run. The eyes, nose, ears and whisker roots
// occupy different longitudes on the head, and disappear around its far side.
export function drawCatHead(
  ctx: CanvasRenderingContext2D, yaw: number, expression: Expression, time: number,
) {
  const forward = Math.cos(yaw);
  const front = Math.sin(yaw);
  const running = expression === 'chase';
  const peeking = expression === 'peek';
  const stride = Math.sin(time * fullTurn * 3.8);
  const cheek = 21 + 3.3 * Math.abs(front);
  const chin = 4 * forward;
  const earKick = running ? 0.5 + 0.5 * stride : 0;
  const blinkPhase = (time + 0.63) % 3.17;
  const blink = easeIn(blinkPhase, 2.89, 2.95) * (1 - easeIn(blinkPhase, 2.96, 3.06));

  function surface(sideAngle: number, forwardRadius: number, sideRadius: number) {
    const outward = Math.sin(sideAngle);
    const ahead = Math.cos(sideAngle);
    return {
      x: outward * sideRadius * front + ahead * forwardRadius * forward,
      normal: ahead * front - outward * forward,
    };
  }

  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // Draw the far ear first. Even in profile the staggered roots leave two readable tips.
  for (const side of forward >= 0 ? [1, -1] : [-1, 1]) {
    const depth = -side * forward;
    const rootX = side * (14.2 * front + 4.8 * forward * forward) - 4.3 * forward;
    const tipX = rootX + side * 5.1 * front - forward * (2.8 + 4.8 * earKick);
    const tipY = -31 + (1 - depth) * 0.9 + earKick * 2.3 - side * 1.35 * front;
    const rootY = -6.5 + 1.8 * depth;
    const halfWidth = 8.8 - 1.7 * Math.abs(forward);
    ctx.fillStyle = depth < -0.1 ? '#292422' : fur;
    ctx.beginPath();
    ctx.moveTo(rootX - halfWidth, rootY);
    ctx.bezierCurveTo(rootX - halfWidth - 1, -15, tipX - 2.7, tipY + 0.7, tipX - 0.8, tipY);
    ctx.quadraticCurveTo(tipX + 0.3, tipY - 0.7, tipX + 1.8, tipY + 0.9);
    ctx.bezierCurveTo(tipX + 4.5, tipY + 4.0, rootX + halfWidth, -17, rootX + halfWidth, rootY);
    ctx.closePath();
    ctx.fill();
    const inside = easeIn(front + 0.52 * depth, -0.45, 0.55);
    if (inside > 0) {
      ctx.save();
      ctx.globalAlpha *= inside;
      ctx.fillStyle = '#403936';
      ctx.beginPath();
      ctx.moveTo(rootX - halfWidth * 0.64, -15.3);
      ctx.quadraticCurveTo(tipX - 1.9, tipY + 5.9, tipX + 0.1, tipY + 4.0);
      ctx.quadraticCurveTo(rootX + 4.5, -19.7, rootX + halfWidth * 0.62, -14.0);
      ctx.quadraticCurveTo(rootX - 0.5, -17.8, rootX - halfWidth * 0.64, -15.3);
      ctx.fill();
      ctx.clip();
      drawCatFur(ctx, (rootX + tipX) / 2, (tipY - 17) / 2, 6, 6, -1.65, 12);
      ctx.restore();
    }
  }

  const profile = Math.abs(forward) ** 2;
  const jaw = Math.abs(chin);
  ctx.save();
  ctx.scale(forward < 0 ? -1 : 1, 1);
  ctx.fillStyle = fur;
  ctx.beginPath();
  ctx.moveTo(-cheek + 1.7, -4);
  ctx.bezierCurveTo(-cheek + 2, -15, -10 + jaw, -20.5, jaw, -19.6);
  ctx.bezierCurveTo(12 + jaw, -20.6, cheek - 1.3, -11.6, cheek - 1.4 - profile * 0.9, -5.0);
  ctx.bezierCurveTo(cheek - profile * 2.5, -2.3, cheek + profile * 4, -1.1, cheek + profile * 4.1, 1.9);
  ctx.quadraticCurveTo(cheek + profile * 4.1, 4.1, cheek + profile * 1.1, 5.6);
  ctx.quadraticCurveTo(cheek + profile * 2.1, 8.4, cheek - 2.1, 10.1);
  ctx.bezierCurveTo(cheek - 6, 14.6, 9 + jaw, 17.2, jaw, 17.3);
  ctx.bezierCurveTo(-9.2 + jaw, 18.6, -cheek + 0.3, 12.5, -cheek + 0.2, 5.7);
  ctx.lineTo(-cheek - 1.7, 6.6);
  ctx.quadraticCurveTo(-cheek - 2.0, 2.5, -cheek + 0.1, 0.3);
  ctx.lineTo(-cheek - 1.1, 0.7);
  ctx.closePath();
  ctx.fill();
  ctx.clip();
  drawCatFur(ctx, 0, -5, cheek - 1, 13, .79, 62);
  drawCatFur(ctx, 2, 11, cheek - 5, 5.2, .23, 26);
  ctx.restore();

  // Dry-brush ticks follow the crown. They also give the back of the head a turn.
  ctx.strokeStyle = '#342e2a';
  ctx.lineWidth = 0.65;
  for (const longitude of [-2.7, -1.75, -0.8, 0.45, 1.25, 2.35]) {
    const mark = surface(longitude, 13.2, 17.3);
    if (mark.normal <= 0) continue;
    const y = -15.1 + (1 - mark.normal) * 3;
    ctx.beginPath();
    ctx.moveTo(mark.x - 1.5, y + 1.7);
    ctx.quadraticCurveTo(mark.x - 0.2, y, mark.x + 1.4, y - 0.3);
    ctx.stroke();
  }

  for (const side of [-1, 1]) {
    const eye = surface(side * 0.59, 15.2, 19.2);
    const visible = easeIn(eye.normal, -0.06, 0.40);
    if (visible <= 0) continue;
    const eyeY = -2.1 + side * 1.25 * forward;
    // Project a fixed look towards the viewer into each eye's local plane.
    const gaze = -forward * (running ? 2.9 : 2.35);
    const halfW = (4.7 + Math.max(0, eye.normal) * 1.5) * visible;
    const halfH = (peeking ? 7.05 : running ? 6.4 : 6.1) * (1 - blink * 0.92) * Math.sqrt(visible);
    ctx.save();
    ctx.translate(eye.x, eyeY);
    ctx.rotate(side * front * -0.17 - 0.07 * forward);
    ctx.beginPath();
    ctx.moveTo(-halfW, 0.5);
    ctx.bezierCurveTo(-halfW * 1.08, -halfH * 0.62, -halfW * 0.56, -halfH * 1.1, halfW * 0.03, -halfH);
    ctx.bezierCurveTo(halfW * 0.7, -halfH * 1.04, halfW * 1.05, -halfH * 0.49, halfW, halfH * 0.15);
    ctx.bezierCurveTo(halfW * 0.9, halfH * 1.18, -halfW * 0.83, halfH * 1.35, -halfW, 0.5);
    ctx.fillStyle = paper;
    ctx.fill();
    ctx.clip();
    ctx.beginPath();
    ctx.ellipse(gaze * visible, -halfH * 0.10, Math.max(0.1, halfW * 0.53), halfH * 0.66, -0.08, 0, fullTurn);
    ctx.fillStyle = '#171514';
    ctx.fill();
    ctx.fillStyle = paper;
    ctx.beginPath();
    ctx.ellipse(gaze * visible - halfW * .19, -halfH * .44, halfW * .15, halfH * .13, 0, 0, fullTurn);
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = '#433c37';
    ctx.lineWidth = 1.05 * visible;
    ctx.beginPath();
    ctx.moveTo(eye.x - halfW * 0.70, eyeY - 7.2);
    ctx.quadraticCurveTo(eye.x, eyeY - 9.3, eye.x + halfW * 0.57, eyeY - 8.0);
    ctx.stroke();
  }

  // The projecting nose and lip clear the cheek in profile, then pass behind
  // it. In the rear three-quarter view only the near cheek whiskers remain.
  const muzzle = easeIn(front, -0.21, 0.17);
  if (muzzle > 0) {
    const x = (20.5 + 3 * profile) * forward;
    const width = (2.3 + 0.6 * Math.abs(front)) * muzzle;
    const y = 3.0;
    ctx.fillStyle = paper;
    ctx.beginPath();
    ctx.moveTo(x - width, y - 0.65);
    ctx.bezierCurveTo(x - width, y - 2.35, x + width, y - 2.4, x + width, y - 0.7);
    ctx.quadraticCurveTo(x + 0.3, y + 2.95, x - width, y - 0.65);
    ctx.fill();

    const talk = expression === 'talk' || expression === 'peek';
    const opening = talk ? 1.8 + 2.2 * (0.5 + 0.5 * Math.sin(time * 13)) : 0.80;
    ctx.save();
    ctx.translate(x - 2.6 * forward, y + 2.8);
    ctx.scale((0.63 + 0.37 * Math.abs(front)) * muzzle, 1);
    ctx.beginPath();
    ctx.moveTo(-3.75, 0.5);
    ctx.quadraticCurveTo(-1, 2.0, 0, -0.1);
    ctx.quadraticCurveTo(1.65, 1.65, 3.75, 0.2);
    ctx.bezierCurveTo(3.75, opening + 3.15, -2.7, opening + 4.45, -3.75, 0.5);
    ctx.fill();
    ctx.strokeStyle = paper;
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(-5.1, -0.3);
    ctx.quadraticCurveTo(-2.4, 2.7, 0, -0.1);
    ctx.quadraticCurveTo(2.3, 2.1, 4.6, -0.65);
    ctx.stroke();
    ctx.restore();
  }

  for (const side of [-1, 1]) {
    const root = surface(side * 0.87, 19.1, 17.8);
    const visible = easeIn(root.normal, -0.02, 0.4);
    if (visible <= 0) continue;
    const length = (side * 11.2 * front - forward * (running ? 14.3 : 9.8)) * visible;
    for (let row = 0; row < 2; row++) {
      const y = 5.7 + row * 2.9 + side * forward * 0.75;
      const tipY = y + (row ? 3.2 : -1.6) + (running ? 1.0 + 0.8 * stride : 0);
      ctx.fillStyle = paper;
      ctx.beginPath();
      ctx.moveTo(root.x, y);
      ctx.quadraticCurveTo(root.x + length * 0.47, tipY - 2.2, root.x + length, tipY);
      ctx.quadraticCurveTo(root.x + length * 0.49, tipY - 0.5, root.x, y + 0.85);
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.restore();
}
