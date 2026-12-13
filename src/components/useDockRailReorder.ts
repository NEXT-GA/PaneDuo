import { useLayoutEffect, useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import { api } from '../bridge';

type Marker = { id: string; side: 'before' | 'after' };
type Slot = { id: string; midpoint: number; row: number };
type Press = {
  id: string; pointer: number; rail: HTMLElement; scroller: HTMLElement; x: number; y: number;
  timer: number; frame: number; slots?: Slot[]; index: number; offsetX: number; offsetY: number;
};
type Lift = { id: string; width: number; height: number };

export function useDockRailReorder(vertical: boolean, holdDelay: number,
  reduceMotion: boolean, reorder: (id: string, target: Marker) => Promise<void>) {
  const rail = useRef<HTMLDivElement>(null);
  const proxy = useRef<HTMLDivElement>(null);
  const press = useRef<Press | null>(null);
  const suppressClick = useRef(false);
  const saving = useRef(false);
  const previousRects = useRef<Map<string, DOMRect> | null>(null);
  const siblingAnimations = useRef(new Map<Element, Animation>());
  const [lift, setLift] = useState<Lift | null>(null);
  const [order, setOrder] = useState<string[] | null>(null);

  function scrollOffset(scroller: HTMLElement) { return vertical ? scroller.scrollTop : scroller.scrollLeft; }
  function items() { return Array.from(rail.current?.querySelectorAll<HTMLElement>('[data-rail-item]') ?? []); }

  function capturePositions() {
    if (reduceMotion || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    previousRects.current = new Map(items().flatMap(item => {
      const content = item.firstElementChild;
      return content ? [[item.dataset.railItem!, content.getBoundingClientRect()]] as const : [];
    }));
  }

  useLayoutEffect(() => {
    const previous = previousRects.current;
    previousRects.current = null;
    if (!previous) return;
    for (const item of items()) {
      const content = item.firstElementChild;
      const before = previous.get(item.dataset.railItem!);
      if (!content || !before) continue;
      siblingAnimations.current.get(content)?.cancel();
      const after = content.getBoundingClientRect();
      const dx = before.left - after.left, dy = before.top - after.top;
      if (Math.abs(dx) < .5 && Math.abs(dy) < .5) continue;
      const animation = content.animate([{ transform: `translate(${dx}px,${dy}px)` }, { transform: 'translate(0,0)' }],
        { duration: 210, easing: 'cubic-bezier(.22,.8,.26,1)' });
      siblingAnimations.current.set(content, animation);
      animation.onfinish = animation.oncancel = () => {
        if (siblingAnimations.current.get(content) === animation) siblingAnimations.current.delete(content);
      };
    }
  }, [order, lift?.id]);

  function insideRail(current: Press) {
    const railRect = current.rail.getBoundingClientRect();
    const area = current.scroller.getBoundingClientRect();
    return vertical
      ? current.x >= railRect.left - 72 && current.x <= railRect.right + 72 &&
        current.y >= area.top - 10 && current.y <= Math.min(area.bottom, railRect.bottom) + 10
      : current.y >= railRect.top - 72 && current.y <= railRect.bottom + 48 &&
        current.x >= area.left - 10 && current.x <= area.right + 10;
  }

  function updateOrder(current: Press) {
    if (!current.slots || !insideRail(current)) return;
    const center = (vertical ? current.y - current.offsetY : current.x - current.offsetX) + scrollOffset(current.scroller);
    const siblings = current.slots.filter(slot => slot.id !== current.id);
    const pointerY = current.y - current.offsetY;
    const row = siblings.reduce<number | undefined>((nearest, slot) =>
      nearest === undefined || Math.abs(slot.row - pointerY) < Math.abs(nearest - pointerY) ? slot.row : nearest, undefined);
    const index = siblings.filter(slot => vertical ? center > slot.midpoint
      : row !== undefined && (slot.row < row || (slot.row === row && center > slot.midpoint))).length;
    if (index === current.index) return;
    current.index = index;
    capturePositions();
    const next = current.slots.filter(slot => slot.id !== current.id).map(slot => slot.id);
    next.splice(index, 0, current.id);
    setOrder(next);
  }

  function moveProxy(current: Press) {
    const element = proxy.current;
    if (!element) return;
    const width = element.offsetWidth, height = element.offsetHeight;
    const x = Math.max(3, Math.min(window.innerWidth - width - 3, current.x - current.offsetX - width / 2));
    const y = Math.max(3, Math.min(window.innerHeight - height - 3, current.y - current.offsetY - height / 2));
    element.style.transform = `translate3d(${x}px,${y}px,0)`;
  }

  function finish(commit = false) {
    const current = press.current;
    if (!current) return;
    press.current = null;
    window.clearTimeout(current.timer);
    cancelAnimationFrame(current.frame);
    if (current.rail.hasPointerCapture(current.pointer)) current.rail.releasePointerCapture(current.pointer);
    if (!current.slots) return;
    const original = current.slots.findIndex(slot => slot.id === current.id);
    const target = commit && insideRail(current) && current.index !== original
      ? { id: current.slots[current.index].id, side: current.index > original ? 'after' as const : 'before' as const } : null;
    capturePositions();
    const liftedRect = proxy.current?.getBoundingClientRect();
    if (liftedRect) previousRects.current?.set(current.id, liftedRect);
    setLift(null);
    void api.setEditing(false).catch(() => {});
    if (!target) {
      setOrder(null);
      return;
    }
    saving.current = true;
    void reorder(current.id, target).finally(() => {
      capturePositions();
      setOrder(null);
      saving.current = false;
    });
  }

  useEffect(() => {
    function cancel(event: KeyboardEvent) {
      if (event.key !== 'Escape' || !press.current?.slots) return;
      event.stopImmediatePropagation();
      finish();
    }
    function blur() { finish(); }
    window.addEventListener('keydown', cancel, true);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', cancel, true);
      window.removeEventListener('blur', blur);
      finish();
      for (const animation of siblingAnimations.current.values()) animation.cancel();
    };
  }, [vertical, reduceMotion]);

  useLayoutEffect(() => { if (press.current) moveProxy(press.current); }, [lift]);

  return { rail, proxy, lift, order, handlers: {
    onPointerDown(event: PointerEvent<HTMLDivElement>) {
      if (event.button !== 0 || !event.isPrimary || press.current || saving.current) return;
      suppressClick.current = false;
      const item = (event.target as Element).closest<HTMLElement>('[data-rail-item]');
      const id = item?.dataset.railItem;
      if (!id || event.currentTarget.children.length < 2) return;
      const container = event.currentTarget;
      const scroller = vertical ? container.parentElement! : container;
      const current: Press = { id, rail: container, scroller, pointer: event.pointerId, x: event.clientX, y: event.clientY,
        timer: 0, frame: 0, index: 0, offsetX: 0, offsetY: 0 };
      press.current = current;
      current.timer = window.setTimeout(() => {
        if (press.current !== current || !item.isConnected) return;
        try { container.setPointerCapture(current.pointer); } catch { finish(); return; }
          const bounds = item.getBoundingClientRect();
        current.offsetX = current.x - (bounds.left + bounds.width / 2);
        current.offsetY = current.y - (bounds.top + bounds.height / 2);
        current.slots = items().map(slot => {
          const rect = slot.getBoundingClientRect();
          return { id: slot.dataset.railItem!,
            row: rect.top,
            midpoint: (vertical ? rect.top + rect.height / 2 : rect.left + rect.width / 2) + scrollOffset(scroller) };
        });
        current.index = current.slots.findIndex(slot => slot.id === id);
        suppressClick.current = true;
        setLift({ id, width: bounds.width, height: bounds.height });
        void api.setEditing(true).catch(() => {});
        function frame() {
          if (press.current !== current) return;
          moveProxy(current);
          if (insideRail(current)) {
            const rect = scroller.getBoundingClientRect();
            const point = vertical ? current.y : current.x;
            const start = vertical ? rect.top : rect.left;
            const end = vertical ? rect.bottom : rect.right;
            const step = point < start + 22 ? -7 : point > end - 22 ? 7 : 0;
            if (vertical) scroller.scrollTop += step;
            else scroller.scrollLeft += step;
            updateOrder(current);
          }
          current.frame = requestAnimationFrame(frame);
        }
        current.frame = requestAnimationFrame(frame);
      }, holdDelay);
    },
    onPointerMove(event: PointerEvent<HTMLDivElement>) {
      const current = press.current;
      if (!current) return;
      if (current.pointer !== event.pointerId) return;
      if (!current.slots) {
        if (Math.hypot(event.clientX - current.x, event.clientY - current.y) > 8) finish();
        return;
      }
      current.x = event.clientX;
      current.y = event.clientY;
    },
    onPointerUp(event: PointerEvent<HTMLDivElement>) {
      const current = press.current;
      if (!current || current.pointer !== event.pointerId) return;
      current.x = event.clientX;
      current.y = event.clientY;
      updateOrder(current);
      finish(true);
    },
    onPointerLeave() { if (!press.current?.slots) finish(); },
    onPointerCancel() { finish(); },
    onDragStart(event: MouseEvent<HTMLDivElement>) { event.preventDefault(); },
    onLostPointerCapture(event: PointerEvent<HTMLDivElement>) {
      if (event.target === event.currentTarget) finish();
    },
    onContextMenuCapture(event: MouseEvent<HTMLDivElement>) {
      if (press.current?.slots) { event.preventDefault(); event.stopPropagation(); }
    },
    onClickCapture(event: MouseEvent<HTMLDivElement>) {
      if (!suppressClick.current || !event.detail) return;
      suppressClick.current = false;
      event.preventDefault();
      event.stopPropagation();
    },
  }};
}
