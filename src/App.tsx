import { t } from './core/i18n';
import { isNative, api } from './bridge';

import { SettingsWindow } from './components/SettingsWindow';
import { NotesTasksPage, NoteSurface, ReminderSurface, TaskEditorSurface } from './components/Productivity';
import { TaskCalendar } from "./components/TaskCalendar";
import { CatReminder } from './components/CatReminder';
import { ImagePalette } from './components/ImagePalette';
import { ColorComparisonPanel } from './components/ColorComparison';
import { normalizeColor } from './core/colors';
import './productivity.css';
import { Workbench } from './components/Workbench';
import './workbench.css';
import './system-ui.css';
import { useFrostedPanes } from './native/use-frosted-panes';
import { useEffect, useRef, useState } from 'react';
import { useApp } from './store';
import { ColorPicker } from './components/ColorPicker';
import { TransferStation } from './components/TransferStation';
import { useWidgetReorder } from './components/useWidgetReorder';
import { AudioPanel, PowerPanel } from './components/SystemTools';
import { SystemInfo } from './components/SystemInfo';
import { AgentUsage } from './components/AgentUsage';
import { ShortcutPicker } from './components/ShortcutPicker';
import { WorkspaceEdit } from './components/WorkspaceEdit';
import { MonitorOsd } from './components/MonitorOsd';
import { TransferPin } from './components/TransferPin';
import { ClipboardHistory } from './components/ClipboardHistory';
import { popupShadowInset, widgetIds, type PanelLayout } from './core/types';
import { surfaceMaterial, useSystemAppearance } from './system-ui';
import { DesktopSnapEditor } from './components/DesktopSnapEditor';
import { SnapRadial } from './components/SnapRadial';

export default function App() {
  useSystemAppearance();
  const params = new URLSearchParams(location.search);
  const surface = params.get('surface') || 'main';
  const popup = (content: React.ReactNode) => isNative
    ? <div className="popup-frame" style={{ padding: popupShadowInset }}><div className="popup-surface">{content}</div></div>
    : content;
  if (surface === 'note') return popup(<NoteSurface id={params.get('id') || ''} />);
  if (surface === 'transfer-pin') return <TransferPin />;
  if (surface === 'snap-menu') return <SnapRadial />;
  if (surface === 'snap-editor') return <DesktopSnapEditor />;
  if (surface === 'clipboard-history') return popup(<ClipboardHistory popup />);

  if (surface === 'task-edit') return popup(<TaskEditorSurface id={params.get('id') ?? ''} />);
  if (surface === 'task-date') return popup(<TaskCalendar value={params.get('id') === 'none' ? '' : params.get('id') ?? ''}
    onSave={value => api.saveTaskDate(value)}
    onClose={() => { void api.closeSurface().catch(console.error); }} />);
  if (surface === 'reminder') return popup(<ReminderSurface />);
  if (surface === 'cat-reminder') return <CatReminder peek={params.get('id') === 'peek'} />;
  if (surface === 'shortcuts') return popup(<ShortcutPicker />);
  if (surface === 'workspace-edit') return popup(<WorkspaceEdit id={params.get('id') || ''} />);
  if (surface === 'image-palette') return popup(<ImagePalette />);
  if (surface === 'color-comparison') {
    const [original, initial] = (params.get('id') ?? '').split(':').map(normalizeColor);
    return original && initial ? popup(<ColorComparisonPanel original={original} initial={initial}
      onChange={updateComparison} onClose={closeComparison} />) : null;
  }
  if (surface === 'add') return popup(<Workbench adding overflow={params.get('id')} saveDirectly={params.get('id') === 'save'} />);
  if (surface === 'audio-panel') return popup(<AudioPanel />);
  if (surface === 'power-panel') return popup(<PowerPanel />);
  if (surface === 'quick') return <WidgetGroup />;
  if (surface === 'notes' || surface === 'tasks' || surface === 'osd') {
    const title = surface === 'notes' ? t('便签') : surface === 'tasks' ? t('待办') : t('显示器 OSD');
    return popup(<GroupCard title={title}>{surface === 'osd' ? <MonitorOsd /> : <NotesTasksPage standalone initialTab={surface === 'tasks' ? 'tasks' : 'notes'} />}</GroupCard>);
  }
  return <SettingsWindow />;
}

function updateComparison(hex: string) { void api.updateComparisonColor(hex).catch(() => {}); }
function closeComparison() { void api.closeSurface().catch(() => {}); }

function WidgetGroup() {
  const { state, isNative, dispatch } = useApp();
  const { hiddenWidgets, widgetOrder, widgetsCollapsed } = state.settings;
  const visible = widgetOrder.filter(id => !hiddenWidgets.includes(id));
  const railOnly = widgetsCollapsed || visible.length === 0;
  const { drag, handlers } = useWidgetReorder((id, targetId) => {
    void dispatch({ type: 'widget.reorder', id, targetId }).catch(() => {});
  });
  const [layout, setLayout] = useState<PanelLayout>(() => {
    const query = new URLSearchParams(window.location.search);
    const edge = query.get('edge');
    return {
      edge: edge === 'top' || edge === 'left' || edge === 'right' ? edge : state.settings.dockEdge,
      portrait: query.get('portrait') === 'true',
    };
  });
  useEffect(() => api.onPanelLayout(setLayout), []);
  const [panelVisible, setPanelVisible] = useState(!isNative);
  useEffect(() => api.onPanelVisibility(setPanelVisible), []);
  const widgetsActive = panelVisible && !widgetsCollapsed;
  const group = useRef<HTMLDivElement>(null);
  const dock = isNative ? layout.edge : state.settings.dockEdge;
  const frosted = useFrostedPanes(group, isNative && state.settings.widgetMaterial === 'glass' && state.settings.widgetTransparency < 100,
    [dock, layout.portrait, widgetsCollapsed, ...visible].join(','));
  const cards = {
    osd: [t('显示器 OSD'), <MonitorOsd enabled={widgetsActive} />],
    transfer: [t('中转站'), <TransferStation enabled={widgetsActive} />],
    notes: [t('便签'), <NotesTasksPage standalone initialTab="notes" />],
    tasks: [t('待办'), <NotesTasksPage standalone initialTab="tasks" />],
    clipboard: [t('剪贴板历史'), <ClipboardHistory active={widgetsActive} />],
  } as const;
  return <div className="widget-group" ref={group} data-material={surfaceMaterial(state.settings)} data-edge={dock} data-portrait={layout.portrait} data-rail-only={railOnly} style={{ '--surface-strength': (100 - state.settings.widgetTransparency) + '%' } as React.CSSProperties} data-live-frost={frosted}>
    {visible.length > 0 && <div className="widget-grid" hidden={widgetsCollapsed} data-count={visible.length} data-reordering={drag ? true : undefined} {...handlers}>
      {visible.map(id => {
        const moving = drag?.id === id ? 'source' : drag?.target === id ? 'target' : undefined;
        if (id === 'colors') return <ColorPicker key={id} moving={moving} />;
        if (id === 'system') return <SystemInfo key={id} active={widgetsActive} moving={moving} />;
        if (id === 'agentUsage') return <AgentUsage key={id} active={widgetsActive} moving={moving} />;
        const [title, content] = cards[id];
        return <GroupCard key={id} widget={id} title={title} moving={moving}>{content}</GroupCard>;
      })}
      {drag && <span className="widget-drag-label" aria-hidden="true">{drag.label}</span>}
    </div>}
    <Workbench vertical={dock !== 'top'} />
    {isNative && (!railOnly || dock !== 'top') &&
      (railOnly ? ['n', 's'] : ['n','ne','e','se','s','sw','w','nw'])
        .map(direction => <WidgetResizeGrip key={direction} direction={direction} />)}
  </div>;
}

function WidgetResizeGrip({direction}: {direction:string}) {
  const pointer = useRef<number | null>(null);
  const latest = useRef<{x:number;y:number;direction:string} | null>(null);
  const running = useRef(false);
  const ended = useRef(false);
  const point = (event: React.PointerEvent) => ({x:event.screenX,y:event.screenY,direction});
  const flush = async () => {
    if (running.current || !latest.current) return;
    running.current = true;
    try {
      while (latest.current) {
        const next = latest.current;
        latest.current = null;
        await api.resizeWidget(ended.current ? 'end' : 'move', next);
      }
    } catch { /* The window may close during a drag. */ }
    finally { running.current = false; }
  };
  const finish = (event:React.PointerEvent) => {
    if (pointer.current === null) return;
    pointer.current = null;
    ended.current = true;
    latest.current = point(event);
    void flush();
  };
  return <div className="widget-resize-grip" data-direction={direction} aria-hidden="true"
    onPointerDown={event => {
      if (event.button !== 0 || pointer.current !== null) return;
      event.preventDefault();
      pointer.current = event.pointerId;
      event.currentTarget.setPointerCapture(event.pointerId);
      ended.current = false;
      running.current = true;
      void api.resizeWidget('start',point(event)).catch(()=>{}).finally(()=>{running.current=false;void flush();});
    }}
    onPointerMove={event => {
      if (pointer.current !== event.pointerId) return;
      latest.current = point(event);
      void flush();
    }}
    onPointerUp={finish} onLostPointerCapture={finish} />;
}


function GroupCard({ title, widget, children, moving }: {
  title: string; widget?: typeof widgetIds[number]; children: React.ReactNode; moving?: 'source' | 'target';
}) {
  return <section className="desk-widget" data-widget={widget} data-widget-moving={moving}>
    <header className="desk-widget-bar"><strong>{title}</strong></header>
    <div className="desk-widget-body">{children}</div>
  </section>;
}

