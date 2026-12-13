import { getCurrentWindow } from '@tauri-apps/api/window';

const edges = ['North', 'South', 'East', 'West', 'NorthEast', 'NorthWest', 'SouthEast', 'SouthWest'] as const;

export function WindowResizeGrips() {
  return edges.map(edge => <span key={edge} className="window-resize-grip" data-edge={edge}
    aria-hidden="true" onPointerDown={event => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      void getCurrentWindow().startResizeDragging(edge).catch(console.error);
    }} />);
}
