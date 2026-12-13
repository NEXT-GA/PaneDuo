import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { widgetIds, type WidgetId } from '../core/types';

type Hold = {
  grid: HTMLDivElement;
  pointer: number;
  id: WidgetId;
  label: string;
  x: number;
  y: number;
  timer: number;
  active: boolean;
};

function widgetAt(element: Element | null, grid: HTMLElement) {
  const card = element?.closest<HTMLElement>('[data-widget]');
  return card?.parentElement === grid ? widgetIds.find(id => id === card.dataset.widget) : undefined;
}

export function useWidgetReorder(reorder: (id: WidgetId, targetId: WidgetId) => void) {
  const hold = useRef<Hold | null>(null);
  const [drag, setDrag] = useState<{ id: WidgetId; label: string; target?: WidgetId }>();
  function finish() {
    const current = hold.current;
    if (!current) return;
    hold.current = null;
    window.clearTimeout(current.timer);
    if (current.grid.hasPointerCapture(current.pointer)) current.grid.releasePointerCapture(current.pointer);
    setDrag(undefined);
  }

  useEffect(() => {
    window.addEventListener('blur', finish);
    const cancel = (event: KeyboardEvent) => { if (event.key === 'Escape') finish(); };
    window.addEventListener('keydown', cancel);
    return () => {
      window.removeEventListener('blur', finish);
      window.removeEventListener('keydown', cancel);
      finish();
    };
  }, []);

  function begin(current: Hold) {
    if (hold.current !== current || current.active) return;
    current.active = true;
    current.grid.style.setProperty('--widget-drag-x', current.x + 'px');
    current.grid.style.setProperty('--widget-drag-y', current.y + 'px');
    setDrag({ id: current.id, label: current.label });
  }

  const handlers = {
    onPointerDown(event: PointerEvent<HTMLDivElement>) {
      if (event.button !== 0 || hold.current) return;
      const grid = event.currentTarget;
      const hit = event.target as Element;
      if (hit.closest('button, a, input, select, textarea, [contenteditable]')) return;
      const title = hit.closest('.desk-widget-bar');
      const id = widgetAt(title, grid);
      if (!id || !title || grid.dataset.count === '1') return;
      const { pointerId, clientX, clientY } = event;
      const current: Hold = { grid, pointer: pointerId, id, label: title.getAttribute('aria-label') || title.textContent?.trim() || '', x: clientX, y: clientY, timer: 0, active: false };
      grid.setPointerCapture(pointerId);
      hold.current = current;
      current.timer = window.setTimeout(() => begin(current), 350);
    },
    onPointerMove(event: PointerEvent<HTMLDivElement>) {
      const current = hold.current;
      if (!current || current.pointer !== event.pointerId) return;
      const { clientX, clientY } = event;
      if (!current.active) {
        if (Math.hypot(clientX - current.x, clientY - current.y) > 9) finish();
        return;
      }
      current.grid.style.setProperty('--widget-drag-x', clientX + 'px');
      current.grid.style.setProperty('--widget-drag-y', clientY + 'px');
      const target = widgetAt(document.elementFromPoint(clientX, clientY), current.grid);
      setDrag(previous => previous && previous.target !== target ? { ...previous, target } : previous);
    },
    onPointerUp(event: PointerEvent<HTMLDivElement>) {
      const current = hold.current;
      if (!current || current.pointer !== event.pointerId) return;
      const target = current.active ? widgetAt(document.elementFromPoint(event.clientX, event.clientY), current.grid) : undefined;
      finish();
      if (target && target !== current.id) reorder(current.id, target);
    },
    onPointerCancel(event: PointerEvent<HTMLDivElement>) {
      if (hold.current?.pointer === event.pointerId) finish();
    },
    onLostPointerCapture(event: PointerEvent<HTMLDivElement>) {
      if (hold.current?.pointer === event.pointerId && !event.currentTarget.hasPointerCapture(event.pointerId)) finish();
    },
    onContextMenu(event: React.MouseEvent<HTMLDivElement>) {
      if (hold.current && event.target instanceof Element && event.target.closest('.desk-widget-bar')) event.preventDefault();
    },
  };
  return { drag, handlers };
}
