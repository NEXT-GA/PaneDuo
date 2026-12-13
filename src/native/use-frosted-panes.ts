import { useEffect, useState, type RefObject } from 'react';
import { invoke } from '@tauri-apps/api/core';

function setPanes(label: string, panes: { x: number; y: number; width: number; height: number; radius: number }[]) {
  return invoke('window_action', { label, action: 'frosted-panes', payload: panes });
}

export function useFrostedPanes(group: RefObject<HTMLDivElement | null>, enabled: boolean, layoutKey: string, label = 'quick') {
  const [available, setAvailable] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    return () => {
      void setPanes(label, []).catch(() => {});
      setAvailable(false);
    };
  }, [enabled, label]);

  useEffect(() => {
    const container = group.current;
    if (!enabled || !container) return;

    const grid = container.querySelector('.widget-grid');
    const selector = label === 'quick' ? '.widget-grid > .desk-widget, :scope > .dock-shell'
      : label.startsWith('snap-ring-') ? '[data-frosted-tile]' : '';
    const cards = selector ? [...container.querySelectorAll(selector)] : [container];
    let frame = 0;
    let disposed = false;
    let last = '';
    function update() {
      const scale = window.devicePixelRatio;
      const gridBounds = grid?.getBoundingClientRect();
      const panes = cards.flatMap(card => {
        const box = card.getBoundingClientRect();
        const clip = card.parentElement === grid && gridBounds;
        // Keep the native blur beneath the antialiased settings border.
        const inset = label === 'main' ? 1 : 0;
        const x = clip ? Math.max(box.left, clip.left) : box.left + inset;
        const y = clip ? Math.max(box.top, clip.top) : box.top + inset;
        const right = clip ? Math.min(box.right, clip.right) : box.right - inset;
        const bottom = clip ? Math.min(box.bottom, clip.bottom) : box.bottom - inset;
        if (right <= x || bottom <= y) return [];
        return [{ x: x * scale, y: y * scale, width: (right - x) * scale, height: (bottom - y) * scale,
          radius: Math.max(0, parseFloat(getComputedStyle(card).borderTopLeftRadius) - inset) * scale }];
      });
      const signature = JSON.stringify(panes);
      if (signature === last) return;
      last = signature;
      void setPanes(label, panes).then(
        () => { if (!disposed) setAvailable(panes.length > 0); },
        () => { if (!disposed) setAvailable(false); },
      );
    }
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    };
    const observer = new ResizeObserver(schedule);
    observer.observe(container);
    for (const card of cards) observer.observe(card);
    grid?.addEventListener('scroll', schedule);
    window.addEventListener('resize', schedule);
    update();
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      grid?.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, [group, enabled, layoutKey, label]);

  return enabled && available;
}
