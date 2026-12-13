import type { DisplayInfo, Settings } from './types';

export function monitorDockKey(display: Pick<DisplayInfo, 'id' | 'monitorDevicePaths'>) {
  const paths = [...new Set(display.monitorDevicePaths?.filter(Boolean).map(path => path.toLowerCase()))].sort();
  return paths.length ? 'monitor:' + encodeURIComponent(paths.join('|')) : display.id;
}

export function monitorDockOverride(display: DisplayInfo, edges: Settings['monitorEdges']) {
  return edges[monitorDockKey(display)] ?? edges[display.id];
}
