import { drawCatHead } from './reminderCatHead';
import { drawCatFur } from './reminderCatFur';

export type CatPose = 'run' | 'spin' | 'reprise' | 'speak' | 'peek' | 'hide';
export const CAT_WALK_MIN_SECONDS = 4.4;
export const CAT_WALK_MAX_SECONDS = 10;
export const CAT_CHASE_SECONDS = 3.02;
export const CAT_WIDTH = 208;
export const CAT_HEIGHT = 120;

const tau = Math.PI * 2;
const coat = '#251f1d';
const nearLeg = '#292320';
const farLeg = '#342e2a';
const seatedYaw = .48;
type Point = { x: number; y: number };
type Joint = Point & { r: number };
type Project = (along: number, side: number, up: number) => Point;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
function smooth(a: number, b: number, value: number) {
  const u = Math.max(0, Math.min(1, (value - a) / (b - a)));
  return u * u * (3 - 2 * u);
}

// Catmull-Rom rounds the moving joints without turning the paw or tail tip into a sharp point.
function sample(a: number, b: number, c: number, d: number, t: number) {
  return b + .5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
}
function furStroke(ctx: CanvasRenderingContext2D, knots: Joint[], color: string) {
  const spine: Joint[] = [];
  for (let i = 0; i < knots.length - 1; i++) {
    const a = knots[Math.max(0, i - 1)], b = knots[i], c = knots[i + 1], d = knots[Math.min(knots.length - 1, i + 2)];
    for (let k = 0; k < 5; k++) {
      const u = k / 5;
      spine.push({ x: sample(a.x,b.x,c.x,d.x,u), y: sample(a.y,b.y,c.y,d.y,u), r: sample(a.r,b.r,c.r,d.r,u) });
    }
  }
  spine.push(knots[knots.length - 1]);
  const left: Point[] = [], right: Point[] = [];
  spine.forEach((p, i) => {
    const a = spine[Math.max(0, i-1)], b = spine[Math.min(spine.length-1, i+1)];
    const length = Math.hypot(b.x-a.x, b.y-a.y) || 1;
    const dx = (a.y-b.y) / length * p.r, dy = (b.x-a.x) / length * p.r;
    left.push({x:p.x+dx,y:p.y+dy}); right.push({x:p.x-dx,y:p.y-dy});
  });
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(left[0].x, left[0].y);
  for (const p of left) ctx.lineTo(p.x,p.y);
  for (const p of right.reverse()) ctx.lineTo(p.x,p.y);
  ctx.closePath();
  ctx.fill();
  for (const tip of [spine[0],spine[spine.length-1]]) {
    ctx.beginPath(); ctx.arc(tip.x,tip.y,tip.r,0,tau); ctx.fill();
  }
}

// A skin across the projected rib cage, waist and haunch. Each ring retains its
// lateral width when seen end-on, even when hip and shoulder overlap on screen.
function hull(points: Point[]) {
  points.sort((a,b) => a.x-b.x || a.y-b.y);
  const half = (ordered: Point[]) => {
    const h: Point[] = [];
    for (const p of ordered) {
      while (h.length > 1) {
        const a = h[h.length-2], b = h[h.length-1];
        if ((b.x-a.x)*(p.y-a.y) > (b.y-a.y)*(p.x-a.x)) break;
        h.pop();
      }
      h.push(p);
    }
    h.pop();
    return h;
  };
  return half(points).concat(half(points.reverse()));
}
function drawTorso(ctx: CanvasRenderingContext2D, project: Project, sit: number, flex: number, lift: number) {
  // longitudinal position, centre height, lateral radius, vertical radius
  const sections = [
    [-29, 27, .8, 1], [-26, 27, 7.5, 8], [-19, 28, 11.8, 12],
    [-9, 29, 11.1, 12], [1, 30, 9.7, 10], [12, 31, 10.4, 12],
    [19, 35, 9.4, 11], [24, 40, 7.7, 9], [26, 43, 5, 5],
  ];
  let previous: Point[] = [];
  ctx.beginPath();
  for (const [along, high, wide, tall] of sections) {
    const ring: Point[] = [];
    const hind = 1 - smooth(-18,22,along);
    const height = high + lift + flex * Math.sin((along + 29) * Math.PI / 55) * 4 + sit * (7 - 19 * hind);
    for (let j = 0; j < 18; j++) {
      const angle = j * tau / 18;
      ring.push(project(along, wide * Math.cos(angle), height + tall * Math.sin(angle)));
    }
    if (previous.length) {
      const strip = hull([...previous,...ring]);
      ctx.moveTo(strip[0].x,strip[0].y);
      for (const p of strip) ctx.lineTo(p.x,p.y);
      ctx.closePath();
    }
    previous = ring;
  }
  ctx.fillStyle = coat; ctx.fill();
  // Short ink strokes follow the arch of the back, clipped to the coat. At a
  // rear three-quarter angle they help distinguish the hip from the head.
  ctx.save(); ctx.clip();
  ctx.lineCap = 'round'; ctx.lineWidth = .9; ctx.strokeStyle = '#38312c';
  const facing = project(0,1,0).y >= project(0,-1,0).y ? 1 : -1;
  for (const start of [-19,-15,-11]) {
    const high = 36 + lift + flex*2 - 11*sit;
    const a = project(start,facing*7,high), b = project(start+1,facing*8.3,high+.9);
    const c = project(start+3.2,facing*9.1,high+.3);
    ctx.beginPath(); ctx.moveTo(a.x,a.y); ctx.quadraticCurveTo(b.x,b.y,c.x,c.y); ctx.stroke();
  }
  const shoulder = project(11, facing * 7, 34 + lift + 5 * sit);
  const haunch = project(-15, facing * 8, 29 + lift - 9 * sit);
  const brushAngle = shoulder.x > haunch.x ? 2.65 : .45;
  drawCatFur(ctx, shoulder.x, shoulder.y, 12, 9, brushAngle, 22);
  drawCatFur(ctx, haunch.x, haunch.y, 14, 9, brushAngle - .36, 30);
  ctx.restore();
}

function chaseTrack(seconds: number) {
  const fraction = Math.max(0,Math.min(1, seconds / CAT_CHASE_SECONDS));
  const progress = fraction + .08 * (1 - Math.cos(fraction * tau));
  const angle = tau * 2.75 * progress;
  const landing = smooth(.79,.99,fraction);
  const radius = 38 * (1 - smooth(.60,.96,fraction) * .55) * (1 - landing);
  return {
    x: radius * Math.sin(angle), z: radius * (Math.cos(angle)-1),
    yaw: -angle - landing * (.5 * Math.PI - seatedYaw),
    sweep: smooth(0,.20,seconds) * (1 - smooth(.70,.99,fraction)), landing,
  };
}
const footfallRate = 3.55;
const groundSlope = .27;
const groundLine = 110;

function plantOnTrack(time: number, along: number, lateral: number) {
  const {x,z,yaw,sweep} = chaseTrack(time);
  const turn = -.016 * sweep * along;
  return {
    x: CAT_WIDTH/2 + x + along*Math.cos(yaw+turn*.5) - lateral*Math.sin(yaw+turn),
    y: groundLine + (z + along*Math.sin(yaw+turn*.5) + lateral*Math.cos(yaw+turn))*groundSlope - 2.6,
  };
}

function drawPeekingCat(ctx: CanvasRenderingContext2D, seconds: number) {
  const breathing = .6 * Math.sin(seconds * 2.9);
  ctx.save();
  ctx.translate(188, 57);
  ctx.beginPath();
  ctx.moveTo(7, -18);
  ctx.bezierCurveTo(-3, -19, -21, -11, -28, -1);
  ctx.bezierCurveTo(-30, 3, -32, 8, -32, 13);
  ctx.lineTo(-34, 18);
  ctx.lineTo(-30, 17);
  ctx.quadraticCurveTo(-31, 25, -26, 31);
  ctx.lineTo(-26, 28);
  ctx.bezierCurveTo(-24, 45, -3, 54, 7, 58);
  ctx.closePath();
  ctx.fillStyle = coat;
  ctx.fill();
  ctx.save();
  ctx.clip();
  drawCatFur(ctx, -21, 16, 11, 16, 1.64, 32);
  drawCatFur(ctx, -9, 29, 16, 21, 1.16, 45);
  ctx.restore();

  ctx.save();
  ctx.translate(-39, -9 + breathing);
  ctx.rotate(-.27);
  ctx.scale(1.28, 1.28);
  drawCatHead(ctx, Math.PI / 2 + .06, 'peek', seconds);
  ctx.restore();

  // Only the chest and the bent foreleg come around the edge. The toes curl
  // over it at different heights and the heel stays connected to the chest.
  ctx.translate(-4, 0);
  ctx.beginPath();
  ctx.moveTo(-19, 34);
  ctx.bezierCurveTo(-12, 33, -10, 23, -12, 16);
  ctx.bezierCurveTo(-15, 8, -11, 1, -5, 0);
  ctx.quadraticCurveTo(1, -2, 4, 3);
  ctx.quadraticCurveTo(7, 7, 3, 10);
  ctx.quadraticCurveTo(8, 14, 3, 18);
  ctx.quadraticCurveTo(7, 23, 1, 27);
  ctx.bezierCurveTo(-3, 29, -4, 40, -13, 41);
  ctx.quadraticCurveTo(-19, 41, -19, 34);
  ctx.fillStyle = nearLeg;
  ctx.fill();
  ctx.save();
  ctx.clip();
  drawCatFur(ctx, -8, 23, 7, 14, 1.82, 19);
  ctx.strokeStyle = '#87796d';
  ctx.lineWidth = .94;
  ctx.lineCap = 'round';
  for (const y of [8, 16, 23]) {
    ctx.beginPath();
    ctx.moveTo(-9, y + .5);
    ctx.quadraticCurveTo(-4, y - 5.5, 2, y - 1);
    ctx.stroke();
  }
  ctx.restore();
  ctx.restore();
}

function paintCat(ctx: CanvasRenderingContext2D, pose: CatPose, seconds: number) {
  if (pose === 'peek' || pose === 'hide') {
    drawPeekingCat(ctx, seconds);
    return;
  }
  const walking = pose === 'run';
  const chasing = pose === 'spin' || pose === 'reprise';
  const resting = pose === 'speak';
  const launch = pose === 'reprise' ? 1 - smooth(0,.37,seconds) : 0;
  const track = chasing ? chaseTrack(seconds) : null;
  const landing = track?.landing ?? 0;
  const sit = resting ? 1 : landing + launch;
  const active = 1 - sit;
  // Quick second lap, wider first lap and a small decelerating spiral to a stop.
  const sweep = track?.sweep ?? 0;
  const groundX = track?.x ?? 0, groundZ = track?.z ?? 0;
  const yaw = resting ? seatedYaw : (track?.yaw ?? 0) + launch * seatedYaw;
  const chasePhase = .22;
  const offset = resting ? chasePhase + CAT_CHASE_SECONDS : chasing ? chasePhase : 0;
  const clock = seconds + offset;
  const cadence = walking ? 1.65 : footfallRate;
  const stride = clock * cadence * tau;
  const flex = Math.cos(stride) * active * (walking ? .22 : 1);
  const lift = walking ? .64 * Math.cos(2 * stride) : (1.5 + 3.1 * Math.cos(stride - .4)) * active;
  const breath = resting ? Math.sin(seconds * 2.9) * .7 : 0;

  // Sample the centreline along the bend. Nose and pelvis travel on different
  // tangents; simply yawing a rigid group makes a tail chase look like a cutout.
  const project: Project = (along, side, up) => {
    const distance = along * (1 - .15 * sit - .075 * flex);
    const curvature = -.016 * sweep;
    const turn = distance * curvature;
    const midYaw = yaw + turn * .5;
    const chord = Math.abs(turn) > .001 ? 2 * Math.sin(turn / 2) / curvature : distance;
    const bank = sweep * up * .115;
    const lateral = side - bank;
    const x = groundX + chord * Math.cos(midYaw) - lateral * Math.sin(yaw + turn);
    const z = groundZ + chord * Math.sin(midYaw) + lateral * Math.cos(yaw + turn);
    return {x: CAT_WIDTH/2 + x - 3*sit, y: groundLine + z * groundSlope - up};
  };
  const layers: {depth:number; draw:()=>void}[] = [];
  const part = (depth: number, draw: () => void) => layers.push({depth,draw});
  // Compare depths on the floor so a foot does not jump in front just because it lifts.
  const depth = (along: number, side = 0) => project(along,side,0).y;

  const tailWave = Math.sin(clock * 6.5 - .6);
  const tipWave = Math.sin(clock * 6.5 - 1.65);
  const tailKnots = [
    [-23, 0, 30 - 14 * sit + lift, 7.2],
    [-35, -2, 34 - 18 * sit + lift, 6.8],
    [-43, -3 + 6 * sweep, 45 - 18 * sit + 2 * tailWave, 6],
    [-44, -2 + 16 * sweep + 10 * sit, 60 - 15 * sit + 4 * tailWave, 5.5],
    [-52 + 9 * sweep + 4 * sit, 1 + 24 * sweep + 18 * sit, 67 - 14 * sit + 5 * tipWave, 5.7],
    [-61 + 19 * sweep + 6 * sit, 5 + 32 * sweep + 20 * sit, 64 - 14 * sit + 5 * tipWave, 5.3],
    [-65 + 26 * sweep + 9 * sit, 8 + 35 * sweep + 20 * sit, 58 - 14 * sit + 5 * tipWave, 4.0],
  ];
  part(depth(-25) + .1, () => furStroke(ctx,tailKnots.map(([along, side, up, r]) => ({...project(along,side,up),r})),coat));
  part(depth(0), () => drawTorso(ctx,project,sit,flex,lift));

  for (const hind of [true,false]) for (const side of [-1,1]) {
    const longitudinal = hind ? -17 : 15;
    const lateral = side * (hind ? 7 : 6.9);
    const near = side * Math.cos(yaw - .016 * sweep * longitudinal) >= 0;
    const offset = walking ? (hind ? .28 : 0) + (side < 0 ? .5 : 0) : (hind ? .5 : 0) + (side < 0 ? .115 : 0);
    const phase = (clock * cadence + offset) % 1;
    const stance = walking ? .65 : .44;
    // During contact the paw travels backwards relative to the moving pelvis.
    // During recovery the wrist/hock folds and the next paw reaches ahead.
    const swing = Math.max(0,(phase - stance)/(1 - stance));
    const reach = phase < stance ? 1 - 2 * phase / stance : -Math.cos(Math.PI * swing);
    const airborne = Math.sin(Math.PI * swing);
    const pawUp = 2.6 + airborne * (walking ? 5 : hind ? 12 : 14) * active;
    const strideReach = (walking ? 17 : hind ? 19 : 18) * reach * active;
    const liftPaw = !hind && side === -1 ? sit : 0;
    const wave = resting ? Math.sin(seconds * 7) : 0;
    const baseUp = (hind ? 27 : 32) + lift + (hind ? -13 : 3) * sit;
    const toeX = longitudinal + strideReach + (hind ? 5 : 2) + sit * (hind ? 4 : 1);
    const toeSide = lateral + side * (hind ? 2 : 1) + liftPaw * (-16 - 2 * wave);
    const toeUp = pawUp + liftPaw * (32 + 2 * wave);
    const kneeX = hind ? longitudinal + 8 + strideReach * .40 : longitudinal - 4 + strideReach * .25;
    const joint = (along:number, lat:number, up:number, r:number):Joint => ({...project(along,lat,up),r});
    const knots = [
      joint(longitudinal,lateral,baseUp,hind ? 8.5 : 5.5),
      joint(kneeX,lateral + side,baseUp * .65 + airborne * 2,hind ? 6.8 : 4.6),
      joint(toeX - (hind ? 7 : 2) - airborne * 3,toeSide,Math.max(toeUp + 3, 7 + airborne * 9),hind ? 3.9 : 3.6),
      joint(toeX,toeSide,toeUp,3.7),
      joint(toeX + 3.4,toeSide,toeUp + .35,3.1),
    ];
    if (sweep > 0) {
      // Plant the paw at a point on the ground for the whole stance. Speed and
      // radius change during a lap, so a fixed leg swing would skate through turns.
      const contactTime = seconds + (stance/2 - phase) / footfallRate;
      const contact = plantOnTrack(contactTime,longitudinal+3,toeSide);
      const next = plantOnTrack(contactTime+1/footfallRate,longitudinal+3,toeSide);
      const recovery = smooth(0,1,swing);
      const dx = (mix(contact.x,next.x,recovery) - knots[3].x) * sweep;
      const dy = (mix(contact.y,next.y,recovery) - (pawUp-2.6) - knots[3].y) * sweep;
      const follow = [0,.29,.79,1,1];
      knots.forEach((p,i) => { p.x += dx*follow[i]; p.y += dy*follow[i]; });
    }
    if (liftPaw > 0) {
      // A curved lifted foreleg with a palm, rather than a straight raised stick.
      knots[1] = joint(longitudinal+5,lateral-5, mix(baseUp*.65,21,liftPaw),4.8);
      knots[2] = joint(toeX+1,toeSide+2,toeUp-2.8,4.1);
    }
    if (hind && sit > 0) {
      const fold = [
        joint(-18,lateral,17,9.6), joint(-21,lateral + side*2,12,8.8),
        joint(-24,lateral + side*2,5.8,5.8), joint(-13,lateral + side*2,2.9,3.8),
        joint(-8,lateral + side*2,2.8,3.4),
      ];
      knots.forEach((p,i) => {
        p.x = mix(p.x,fold[i].x,sit); p.y = mix(p.y,fold[i].y,sit); p.r = mix(p.r,fold[i].r,sit);
      });
    }
    part(depth(longitudinal,lateral), () => {
      furStroke(ctx,knots,near ? nearLeg : farLeg);
      if (liftPaw > .8) {
        const palm = knots[3];
        ctx.save(); ctx.globalAlpha *= smooth(.8,1,liftPaw); ctx.fillStyle = '#ddd7ce';
        ctx.beginPath(); ctx.ellipse(palm.x+.6,palm.y-.5,1.8,1.35,-.4,0,tau); ctx.fill();
        for (const [dx,dy] of [[-1.7,-2.4],[.6,-3.2],[2.7,-2.7]]) {
          ctx.beginPath(); ctx.arc(palm.x+dx,palm.y+dy,.7,0,tau); ctx.fill();
        }
        ctx.restore();
      }
    });
  }

  const head = project(24, -2 * sweep, 43 + lift*.75 + 8*sit + breath);
  const lead = sweep * .68;
  const headYaw = walking ? 1.08 : yaw - lead + (Math.PI / 2 - seatedYaw) * sit
    + (pose === 'spin' ? 1.08 * (1 - smooth(0, .21, seconds)) : 0);
  part(depth(26) + Math.max(0, Math.sin(yaw)), () => {
    ctx.save(); ctx.translate(head.x,head.y);
    ctx.rotate(-.06 * Math.cos(headYaw) + .045 * flex - sweep * .09 + sit * .085);
    drawCatHead(ctx,headYaw,resting ? 'talk' : chasing ? 'chase' : 'walk',clock);
    ctx.restore();
  });
  layers.sort((a,b) => a.depth-b.depth).forEach(layer => layer.draw());
}

// Build a single white silhouette from the finished alpha, so overlapping limbs
// have no sticker seams. Cache both small buffers for the lifetime of the canvas.
type Buffers = { ink: HTMLCanvasElement; mask: HTMLCanvasElement };
const buffersByCanvas = new WeakMap<HTMLCanvasElement, Buffers>();
export function drawReminderCat(ctx: CanvasRenderingContext2D, pose: CatPose, elapsed: number, quiet = false) {
  const width = Math.max(1,Math.round(CAT_WIDTH * Math.hypot(ctx.getTransform().a,ctx.getTransform().b)));
  const scale = width / CAT_WIDTH;
  const height = Math.round(CAT_HEIGHT * scale);
  let buffers = buffersByCanvas.get(ctx.canvas);
  if (!buffers || buffers.ink.width !== width) {
    const ink = document.createElement('canvas'), mask = document.createElement('canvas');
    ink.width = mask.width = width; ink.height = mask.height = height;
    buffers = { ink, mask }; buffersByCanvas.set(ctx.canvas,buffers);
  }
  const ink = buffers.ink.getContext('2d')!, mask = buffers.mask.getContext('2d')!;
  ink.setTransform(scale,0,0,scale,0,0); ink.clearRect(0,0,CAT_WIDTH,CAT_HEIGHT);
  paintCat(ink,pose,quiet ? 0 : elapsed);
  mask.clearRect(0,0,width,height);
  mask.drawImage(buffers.ink,0,0);
  mask.globalCompositeOperation = 'source-in'; mask.fillStyle = '#fff'; mask.fillRect(0,0,width,height);
  mask.globalCompositeOperation = 'source-over';
  for (let i=0;i<12;i++) {
    const a = tau*i/12;
    ctx.drawImage(buffers.mask,1.6*Math.cos(a),1.6*Math.sin(a),CAT_WIDTH,CAT_HEIGHT);
  }
  ctx.drawImage(buffers.ink,0,0,CAT_WIDTH,CAT_HEIGHT);
}
