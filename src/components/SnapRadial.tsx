import { useEffect, useRef, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { ArrowRight } from 'lucide-react';
import { api } from '../bridge';
import { t } from '../core/i18n';
import type { SnapMenuData, SnapPointer, SnapRect } from '../core/snap';
import type { Bounds } from '../core/types';
import { useApp } from '../store';
import { useFrostedPanes } from '../native/use-frosted-panes';
import {
  initialSnapGesture, layoutPreviewPanes, snapPreviewZone, snapRelease, snapWheel, trackSnapGesture, type SnapGesture, type SnapWheel,
} from '../core/snap-gesture';
import './snap-radial.css';

interface RadialSession {
  data: SnapMenuData; gesture: SnapGesture; wheel: SnapWheel; glass: Bounds;
  custom?: Pick<SnapGesture, 'layoutId' | 'page'>; message?: string;
}
const placement = ({ x, y, width, height }: Bounds) => ({ left: x, top: y, width, height });
const zonePlacement = ([l, t, r, b]: SnapRect) => ({ left: l + '%', top: t + '%', width: (r - l) + '%', height: (b - t) + '%' });
const zoneSize = ([l, t, r, b]: SnapRect) => (r - l) * (b - t);
const relativeTo = (rect: Bounds, parent: Bounds) => placement({ ...rect, x: rect.x - parent.x, y: rect.y - parent.y });
const contains = (rect: Bounds, point: { x: number; y: number }) =>
  point.x >= rect.x && point.x < rect.x + rect.width && point.y >= rect.y && point.y < rect.y + rect.height;

function companion(session: RadialSession) {
  const section = session.gesture.section === 'custom' ? 'project' : 'custom';
  const gesture: SnapGesture = { ...initialSnapGesture, ...(section === 'custom' ? session.custom : undefined), section };
  const wheel = snapWheel(session.data, gesture, true);
  const onSide = (bounds: Bounds, left: boolean) => left
    ? bounds.x + bounds.width <= wheel.origin.x - wheel.radius
    : bounds.x >= wheel.origin.x + wheel.radius;
  if (!wheel.nodes.every(node => onSide(node.bounds, section === 'project'))
    || !session.wheel.nodes.every(node => onSide(node.bounds, section !== 'project'))) return null;
  return { gesture, wheel };
}

function glassBounds(data: SnapMenuData, project: SnapWheel): Bounds {
  const custom = snapWheel(data, { ...initialSnapGesture, section: 'custom' }, true);
  const layouts = data.screens.flatMap(screen => screen.groups)
    .filter(group => group.kind === 'custom');
  const ids = new Set(layouts.map(group => group.id ?? group.name));
  const expanded = [...ids].flatMap(layoutId =>
    snapWheel(data, { ...initialSnapGesture, section: 'custom', layoutId }, true).nodes);
  const { origin, radius } = project;
  const frames = [{ x: origin.x - radius, y: origin.y - 58, width: 2 * radius, height: 116 },
    ...[...project.nodes, ...custom.nodes, ...expanded].map(node => node.bounds)];
  const left = Math.max(2, Math.min(...frames.map(rect => rect.x)) - 14);
  const top = Math.max(2, Math.min(...frames.map(rect => rect.y)) - 14);
  const right = Math.min(data.viewport.width - 2, Math.max(...frames.map(rect => rect.x + rect.width)) + 14);
  const bottom = Math.min(data.viewport.height - 2, Math.max(...frames.map(rect => rect.y + rect.height)) + 14);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export function SnapRadial() {
  const { state } = useApp();
  const current = useRef<RadialSession | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [session, render] = useState<RadialSession | null>(null);
  const { widgetMaterial, widgetTransparency } = state.settings;
  const label = isTauri() ? getCurrentWindow().label : '';
  const frostKey = session ? [session.data.token, session.gesture.section, session.gesture.layoutId, session.gesture.page].join(':') : '';
  const frosted = useFrostedPanes(panel,
    !!session && label.startsWith('snap-ring-') && widgetMaterial === 'glass' && widgetTransparency < 100,
    frostKey, label);
  useEffect(() => {
    let alive = true;
    let received = false;
    let releasedToken: number | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let dwellTimer: ReturnType<typeof setTimeout> | undefined;
    let lastPoint: SnapPointer | undefined;
    const show = (value: RadialSession | null) => { current.current = value; render(value); };
    const start = (data: SnapMenuData | null) => {
      clearTimeout(timer);
      clearTimeout(dwellTimer);
      if (!data) { show(null); return; }
      if (current.current?.data.token === data.token || data.token === releasedToken) return;
      lastPoint = { token: data.token, ...data.anchor };
      const gesture: SnapGesture = { ...initialSnapGesture, section: 'project' };
      const wheel = snapWheel(data, gesture, true);
      show({ data, gesture, wheel, glass: glassBounds(data, wheel) });
    };
    const stopMenu = (token: number) => {
      if (current.current?.data.token === token) show(null);
      void api.finishSnapMenu(token).catch(console.error);
    };
    const advance = (point: SnapPointer) => {
      const previous = current.current;
      if (!previous || previous.data.token !== point.token || point.token === releasedToken) return;
      const other = companion(previous);
      const active = other?.wheel.nodes.some(node => contains(node.bounds, point)) ? other : previous;
      let gesture = trackSnapGesture(previous.data, active.gesture, active.wheel, point, performance.now(), lastPoint);
      if (!gesture.section) {
        gesture = { ...gesture, section: active.gesture.section ?? 'project' };
      }
      if (gesture.section === 'custom' && active.gesture.section !== 'custom' && previous.custom) {
        gesture = { ...gesture, ...previous.custom };
      }
      lastPoint = point;
      if (gesture === previous.gesture) return;
      const changeWheel = gesture.section !== active.gesture.section || gesture.layoutId !== active.gesture.layoutId
        || gesture.page !== active.gesture.page;
      const custom = gesture.section === 'custom' ? { layoutId: gesture.layoutId, page: gesture.page } : previous.custom;
      show({ ...previous, gesture, custom, wheel: changeWheel ? snapWheel(previous.data, gesture, true) : active.wheel });
      if (gesture.dwell !== previous.gesture.dwell || gesture.dwellUsed) {
        clearTimeout(dwellTimer);
        if (gesture.dwell && !gesture.dwellUsed) {
          dwellTimer = setTimeout(() => { if (lastPoint) advance(lastPoint); }, 245);
        }
      }
    };
    const stopSessions = api.onSnapMenu(data => { received = true; start(data); });
    const stopPointer = api.onSnapPointer(point => {
      const previous = current.current;
      if (!previous || previous.data.token !== point.token || point.token === releasedToken) return;
      if (point.cancelled) { clearTimeout(dwellTimer); releasedToken = point.token; stopMenu(point.token); return; }
      if (point.released) {
        clearTimeout(dwellTimer);
        releasedToken = point.token;
        const other = companion(previous);
        const target = snapRelease(previous.gesture, previous.wheel, point)
          ?? (other && snapRelease(other.gesture, other.wheel, point));
        if (!target) { stopMenu(point.token); return; }
        void api.moveSnap(point.token, target.screenId, target.group, target.zone).then(result => {
          if (!alive || current.current?.data.token !== point.token) return;
          if (result === 'moved' || result === 'unchanged' || result === 'expired') { stopMenu(point.token); return; }
          show({ ...previous, gesture: { ...previous.gesture, hovered: target },
            message: t(result === 'too-small' ? '该区域小于窗口的最小尺寸' : '无法将窗口移动到该区域') });
          timer = setTimeout(() => stopMenu(point.token), 820);
        }).catch(() => stopMenu(point.token));
        return;
      }
      advance(point);
    });
    void api.getSnapMenu().then(data => { if (alive && !received) start(data); }).catch(console.error);
    return () => { alive = false; clearTimeout(timer); clearTimeout(dwellTimer); stopPointer(); stopSessions(); current.current = null; };
  }, []);

  if (!session) return <div className="snap-radial-root" ref={panel} />;
  const { data, wheel, gesture, message } = session;
  const { origin, radius, halfHeight, nodes } = wheel;
  const other = companion(session);
  const visibleNodes = [...nodes, ...(other?.wheel.nodes ?? [])];
  const selector = { x: origin.x - radius, y: origin.y - halfHeight, width: 2 * radius, height: 2 * halfHeight };
  const { glass } = session;
  const note = message || (gesture.section && !nodes.some(node => node.type === 'page' || node.zones.length > 0)
    ? t(gesture.section === 'project' ? '当前布局没有已保存的分区' : '还没有自定义布局') : '');
  return <div className="snap-radial-root" ref={panel} aria-label={t('窗口布局菜单')} data-live-frost={frosted}
    style={{ '--tile-opacity': `${100 - widgetTransparency}%` } as React.CSSProperties}>
    <div className="snap-wheel-glass" data-frosted-tile style={placement(glass)} />
    {[-1, 1].filter(side => visibleNodes.some(node => side < 0 ? node.bounds.x + node.bounds.width <= selector.x : node.bounds.x >= selector.x + selector.width)).map(side =>
      <div key={side} className="snap-wheel-divider" style={{ left: side < 0 ? selector.x - 4 : selector.x + selector.width + 4,
        top: glass.y + 16, height: Math.max(0, glass.height - 32) }} />)}
    <div className="snap-wheel"
      style={{ left: origin.x - radius, top: origin.y - halfHeight, width: 2 * radius, height: 2 * halfHeight }}>
      <div className="snap-wheel-section snap-wheel-project" data-frosted-tile data-active={gesture.section === 'project'}>
        {t('当前布局')}
      </div>
      <div className="snap-wheel-section snap-wheel-custom" data-frosted-tile data-active={gesture.section === 'custom'}>
        {t('自定义布局')}
      </div>
    </div>
    {visibleNodes.map((node, index) => {
      const currentGroup = index < nodes.length;
      if (node.type === 'page') return <div className="snap-wheel-page" data-frosted-tile data-dwell={gesture.dwell === 'page'}
        style={placement(node.bounds)} key={'page:' + index}>
        <ArrowRight size={12} aria-hidden="true" />
      </div>;
      const name = node.type === 'layout' ? node.name : t('屏幕 {0}', node.screen.number);
      const active = currentGroup && node.type === 'screen' && gesture.hovered?.screenId === node.screen.id;
      const activeIndex = active ? gesture.hovered?.zone : undefined;
      const panes = node.type === 'layout' && node.panes && node.panes.length > 1
        ? layoutPreviewPanes(node.panes, node.bounds)
        : [{ zones: node.zones, map: node.map }];
      return <div className="snap-wheel-card" aria-label={name} aria-disabled={node.type === 'screen' && !node.zones.length} style={placement(node.bounds)}
        key={(currentGroup ? gesture.section : other?.gesture.section) + ':' + (node.type === 'screen' ? 'screen:' + node.screen.id : 'layout:' + node.id)}>
        {panes.map(({ zones, map }, pane) => <div key={pane} className="snap-wheel-card-map" style={relativeTo(map, node.bounds)}>
          {!zones.length && <div className="snap-wheel-empty" aria-disabled="true" />}
          {zones.map((zone, i) => ({ zone, i })).sort((a, b) => zoneSize(b.zone.rect) - zoneSize(a.zone.rect))
            .map(({ zone, i }) => <div key={i} className="snap-wheel-zone" data-frosted-tile data-active={activeIndex === i}
              style={relativeTo(snapPreviewZone(zone.rect, map), map)} />)}
        </div>)}
        {node.shortcuts.map((rect, i) => <span key={i} className="snap-wheel-shortcut" data-frosted-tile data-active={activeIndex === i}
          style={relativeTo(rect, node.bounds)}>
          <span className="snap-wheel-shortcut-map"><span style={zonePlacement(node.zones[i].rect)} /></span>
        </span>)}
      </div>;
    })}
    {note && <div className="snap-wheel-note" role="status" data-error={!!message}
      style={{ left: origin.x, top: Math.min(data.viewport.height - 44, origin.y + halfHeight + 8) }}>{note}</div>}
  </div>;
}
