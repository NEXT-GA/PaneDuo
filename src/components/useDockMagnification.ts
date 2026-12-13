import { useEffect, useRef, type PointerEvent } from 'react';

export function useDockMagnification(vertical: boolean, amount: number, disabled: boolean) {
  const previous = useRef<HTMLElement[]>([]);

  function clear() {
    for (const slot of previous.current) slot.style.removeProperty('--layout-magnify');
    previous.current = [];
  }
  useEffect(() => clear, [vertical, amount, disabled]);

  return {
    onPointerMove(event: PointerEvent<HTMLDivElement>) {
      if (event.pointerType !== 'mouse' || disabled || !amount || event.buttons) { clear(); return; }
      const hit = (event.target as Element).closest<HTMLElement>('[data-dock-magnify]');
      if (!hit) { clear(); return; }
      const lane = event.currentTarget;
      const point = vertical ? event.clientY : event.clientX;
      const slots = [...lane.querySelectorAll<HTMLElement>('[data-dock-magnify]')];
      const nearby = slots.filter(slot => {
        const bounds = slot.getBoundingClientRect();
        const center = vertical ? bounds.top + bounds.height / 2 : bounds.left + bounds.width / 2;
        const distance = slot === hit ? 0 : Math.abs(point - center);
        if (distance >= 118) return false;
        const weight = (1 - distance / 118) ** 2;
        slot.style.setProperty('--layout-magnify', String(1 + amount * weight / 100));
        return true;
      });
      for (const slot of previous.current) if (!nearby.includes(slot)) slot.style.removeProperty('--layout-magnify');
      previous.current = nearby;
    },
    onPointerLeave: clear,
    onPointerDown: clear,
    onScrollCapture: clear,
    onDragStart: clear,
  };
}
