import type { Bounds, DisplayInfo, MouseDisplay } from '../core/types';

type RulerDisplay = Pick<DisplayInfo, 'id' | 'scaleFactor'> & { physical?: Bounds };
const edges = ['left', 'right', 'top', 'bottom'] as const;
type RulerEdge = typeof edges[number];
const opposite: Record<RulerEdge, RulerEdge> = {
  left: 'right', right: 'left', top: 'bottom', bottom: 'top',
};

function sharedEdges(a: Bounds, b: Bounds): RulerEdge[] {
  const sharedX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const sharedY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  const widthGap = Math.max(16, Math.max(a.width, b.width) / 10);
  const heightGap = Math.max(16, Math.max(a.height, b.height) / 10);
  const near = (gap: number, max: number) => gap >= -1 && gap <= max;
  const sides: RulerEdge[] = [];
  if (sharedY > 0 && near(a.x - b.x - b.width, widthGap)) sides.push('left');
  if (sharedY > 0 && near(b.x - a.x - a.width, widthGap)) sides.push('right');
  if (sharedX > 0 && near(a.y - b.y - b.height, heightGap)) sides.push('top');
  if (sharedX > 0 && near(b.y - a.y - a.height, heightGap)) sides.push('bottom');
  return sides;
}

export function planRulers(monitors: MouseDisplay[], displays: RulerDisplay[]) {
  const screens = monitors.flatMap((monitor, index) => {
    const display = displays.find(item => item.id === monitor.id);
    return display ? [{ monitor, index, bounds: display.physical ?? monitor.pixels,
      scale: display.scaleFactor, sides: new Set<RulerEdge>() }] : [];
  });
  // Pair using Windows desktop bounds. Dragging changes the ticks, not which edges face each other.
  for (const [index, screen] of screens.entries()) {
    for (const other of screens.slice(index + 1)) {
      for (const edge of sharedEdges(screen.bounds, other.bounds)) {
        screen.sides.add(edge);
        other.sides.add(opposite[edge]);
      }
    }
  }
  return screens.flatMap(({ monitor, index, bounds: screen, scale, sides }) => {
    const margin = Math.ceil(6 * scale);
    return edges.filter(side => sides.has(side)).map(side => {
      const vertical = side === 'left' || side === 'right';
      const thickness = Math.round((vertical ? 54 : 31) * scale);
      const bounds = { x: screen.x + margin, y: screen.y + margin,
        width: screen.width - 2 * margin, height: screen.height - 2 * margin };
      if (vertical) {
        if (side === 'right') bounds.x += bounds.width - thickness;
        bounds.width = thickness;
      } else {
        if (side === 'bottom') bounds.y += bounds.height - thickness;
        bounds.height = thickness;
      }
      const axis = vertical ? 'y' as const : 'x' as const;
      const span = vertical ? 'height' : 'width';
      const ratio = monitor.physical[span] / screen[span];
      const origin = monitor.physical[axis];
      return { label: 'ruler-' + index + '-' + side, id: monitor.id, side, axis, bounds,
        offset: origin + (bounds[axis] - screen[axis]) * ratio, size: bounds[span] * ratio, origin };
    });
  });
}
