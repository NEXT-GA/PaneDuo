import { invoke } from '@tauri-apps/api/core';
import { emit, emitTo, listen } from '@tauri-apps/api/event';
import { cursorPosition } from '@tauri-apps/api/window';
import { confirm } from '@tauri-apps/plugin-dialog';
import { writeText } from '@tauri-apps/plugin-clipboard-manager';
import { openUrl } from '@tauri-apps/plugin-opener';
import { createInitialState, reconcileState, reduceState, getDueReminders } from '../core/model';
import { formatColor, normalizeColor } from '../core/colors';
import { resolveLanguage, translate } from '../core/i18n';
import type { Action,AppState,Bounds,CapturedWindow,DisplayInfo,DockEdge,PanelLayout,Reminder,MouseDisplay } from '../core/types';
import type { Surface,DisplayAdjustment,TransferPinSource,MonitorChange,MonitorStatus } from '../bridge';
import type { PaletteDraft } from '../core/image-palette';
import { landscapeSettingsBounds,attachDockPanel,colorPanelBounds,dockEdgeAt,dockPanelBounds,dockPanelScale,isDockRevealPoint,fitBounds,mapDisplayRect,matchWindow,targetBounds,workbenchPopupPlacement,systemPopupPlacement,workbenchPopupRoom,workbenchPopupSizes,workbenchPopupStandalone } from './placement';
import { makeMouseLayout,windowsDisplayPositions, type MonitorMeasurement } from './mouse-layout';
import { updateRulers,closeRulers } from './rulers';
import { initialTransferPin,resizeTransferPin } from './transfer-pin-placement';
import { daylightFraction, solarBrightnessTarget } from '../core/solar-brightness';
import { popupShadowInset,widgetIds } from '../core/types';
import { monitorDockKey, monitorDockOverride } from '../core/monitor-dock';
import { rectToZone, sanitizeSnapLayout, snapLayout, snapLayoutAspect, snapPresetFor, zoneBounds, toSnapViewport } from '../core/snap';
import type { SnapEditorData, SnapLayout, SnapMenuData, SnapPointer, SnapScreen } from '../core/snap';
import { screenNumber } from '../core/screen-number';
import { dockAnchor, matchWorkspaceDisplay, restoreDockAnchor, sameRect } from './placement';

type Display=DisplayInfo & {physical:Bounds};
type RecordWindow={surface:Surface;id?:string;bounds:Bounds;display:Display;scale:number;visible:boolean;ready:boolean;prepared:boolean;presenting?:Promise<void>;editing:boolean;pin?:TransferPinSource};
const transfer = <T=any>(method:string,input:unknown={})=>invoke<T>('transfer_call',{method,input});
const native=<T=any>(method:string,input:unknown={})=>invoke<T>('native_call',{method,input});
const displayCall=<T=any>(payload:unknown,channel='monitors')=>invoke<T>('display_call',{channel,payload});
const windowAction=<T=any>(label:string,action:string,payload:unknown=null)=>invoke<T>('window_action',{label,action,payload});
let state:AppState, screens:Display[]=[],positions:Record<string,Bounds>={},system={dark:false,language:navigator.language},dataPath='';
let pendingReminder:Reminder|null=null,mouseActive=false,mouseFailed=false,rulersVisible=false;
let reminderPreview: { reminder: Reminder; expiresAt: number } | undefined;
let cursor={x:0,y:0},edgeSince=0,edgeSlot='',latched=false,outsideSince=0,busy=0,restoring=false;
const windows=new Map<string,RecordWindow>();let stateQueue=Promise.resolve();let catalog:Promise<any>|undefined;const icons=new Map<string,Promise<string>>();
let editorReservation: { displayId: string; room: Bounds } | undefined;
let paletteDraft: PaletteDraft | undefined;
let openingPalette = Promise.resolve();
let taskDateOwner: string | undefined;
const isSystemPanel = (s: string) => s === 'audio-panel' || s === 'power-panel';
async function dismissSystemPanels(except?: string) {
  for (const label of ['audio-panel','power-panel']) {
    if (label !== except && windows.has(label)) await closeSurface(label);
  }
}
const isWorkbenchEditor = (surface: Surface): surface is keyof typeof workbenchPopupSizes => surface in workbenchPopupSizes;
let resize:{bounds:Bounds;cursor:{x:number;y:number};direction:string}|undefined;
type Point = Pick<Bounds, 'x' | 'y'>;
let dockDrag: { display: Display; edge: DockEdge; start: Point; grab: Point; moved: boolean } | undefined;
const key=(surface:string,id?:string)=>surface==='note'?surface+'-'+id:surface;
const sleep=(ms:number)=>new Promise<void>(r=>setTimeout(r,ms));
const enabledWidgetCount=()=>widgetIds.length-state.settings.hiddenWidgets.length;
const count=()=>state.settings.widgetsCollapsed?0:enabledWidgetCount();
const configuredEdge=(d:Display):DockEdge=>{const assigned=monitorDockOverride(d,state.settings.monitorEdges);return assigned&&assigned!=='off'?assigned:state.settings.dockEdge;};
const edge=(d:Display):DockEdge=>dockDrag?.display.id===d.id?dockDrag.edge:configuredEdge(d);
const layout=(d:Display):PanelLayout=>({edge:edge(d),portrait:d.bounds.height>d.bounds.width});
const portraitSide=(d:Display)=>edge(d)!=='top'&&d.bounds.height>d.bounds.width;
const sizeKey=(d:Display)=>`tauri:quick:${d.id}:${edge(d)}:${d.bounds.width}x${d.bounds.height}:${d.scaleFactor}:${count()===0&&!portraitSide(d)?'rail':'full'}`;
function savedPanelSize(d:Display):Bounds|undefined {
  const l=layout(d);const variant=l.portrait?(l.edge==='top'?':portrait-top':':portrait'):'';
  const current=positions[sizeKey(d)];if(current)return current;
  // Imported Electron side bounds can be narrower than one Tauri card and its rail.
  if(l.edge!=='top'&&(count()>0||portraitSide(d)))return undefined;
  if(l.edge==='top'&&!l.portrait)return undefined;
  const previousDefault=positions[`default:${sizeKey(d)}`];if(previousDefault)return previousDefault;
  const rail=l.edge!=='top'&&count()===0?':rail':'';
  const prefix=`compact-group:quick:${l.edge}${variant}${rail}:`;
  const area=d.bounds;
  return Object.entries(positions).filter(([key,b])=>key.startsWith(prefix)&&b.x+b.width>area.x&&b.x<area.x+area.width&&b.y+b.height>area.y&&b.y<area.y+area.height).map(([,b])=>b)[0];
}
function nearest(p=cursor){return screens.find(d=>p.x>=d.physical.x&&p.y>=d.physical.y&&p.x<d.physical.x+d.physical.width&&p.y<d.physical.y+d.physical.height)||screens.find(d=>d.primary)||screens[0];}
function physical(b:Bounds,d:Display){return mapDisplayRect(b,d.bounds,d.physical,d.scaleFactor);}
function logical(b:Bounds,d:Display){return mapDisplayRect(b,d.physical,d.bounds,1/d.scaleFactor);}
const legacyDockPositionKey = (d: Display) => `dock-position:${d.id}:${edge(d)}:${d.bounds.width}x${d.bounds.height}:${d.scaleFactor}`;
const dockPositionKey = (d: Display) => `dock-anchor:${monitorDockKey(d)}:${edge(d)}`;

async function moveDock(phase: unknown, grab?: Point) {
  const q = windows.get('quick');
  if (!q?.visible || resize || editorReservation) return;
  if (phase !== 'start' && phase !== 'move' && phase !== 'end') return;
  if (phase === 'start') {
    await dismissSystemPanels();
    if (!grab || ![grab.x, grab.y].every(value => Number.isFinite(value) && value >= 0 && value <= 1)) return;
    const bounds = physical(q.bounds, q.display);
    dockDrag = { display: q.display, edge: edge(q.display), grab, moved: false,
      start: { x: bounds.x + grab.x * bounds.width, y: bounds.y + grab.y * bounds.height } };
    return;
  }

  const drag = dockDrag;
  if (!drag) return;
  try {
    const point = await cursorPosition();
    if (dockDrag !== drag || !q.visible) return;
    if (!drag.moved && Math.hypot(point.x - drag.start.x, point.y - drag.start.y) < 4 * q.display.scaleFactor) return;
    const display = screens.find(({physical: b}) => point.x >= b.x && point.x < b.x + b.width
      && point.y >= b.y && point.y < b.y + b.height) ?? screens.find(item => item.id === drag.display.id) ?? nearest(point);
    if (!display) return;
    const sameScreen = display.id === drag.display.id;
    const initialEdge = sameScreen ? drag.edge : configuredEdge(display);
    const nextEdge = monitorDockOverride(display, state.settings.monitorEdges) === 'off' ? initialEdge
      : dockEdgeAt(display.physical, point, initialEdge, 40 * display.scaleFactor);
    const layoutChanged = !sameScreen || nextEdge !== drag.edge;
    Object.assign(drag, { display, edge: nextEdge, moved: true });
    const area = display.workArea;
    const scale = dockPanelScale(area);
    const frame = layoutChanged ? dockPanelBounds(area, layout(display), count(), savedPanelSize(display), enabledWidgetCount()) : q.bounds;
    const local = logical({ ...point, width: 0, height: 0 }, display);
    const bounds = attachDockPanel(area, nextEdge, { ...frame, x: local.x - frame.width * drag.grab.x,
      y: local.y - frame.height * drag.grab.y });
    if (layoutChanged || JSON.stringify(q.bounds) !== JSON.stringify(bounds)) {
      await windowAction('quick', 'bounds', physical(bounds, display));
      if (q.scale !== scale) await windowAction('quick', 'zoom', scale);
      Object.assign(q, { bounds, display, scale });
      if (layoutChanged) await emitTo('quick', 'panel-layout', layout(display));
    }
    if (phase === 'end') {
      positions[dockPositionKey(display)] = dockAnchor(area, nextEdge, bounds);
      await savePositions();
      if (configuredEdge(display) !== nextEdge) {
        const monitorEdges = { ...state.settings.monitorEdges };
        delete monitorEdges[display.id];
        monitorEdges[monitorDockKey(display)] = nextEdge;
        await commit({ type: 'settings.update', changes: { monitorEdges } });
      }
    }
  } finally {
    if (phase === 'end' && dockDrag === drag) dockDrag = undefined;
  }
}
async function refreshDisplays() {
  const next = await invoke<Display[]>('displays');
  if (JSON.stringify(next) === JSON.stringify(screens)) return;
  const layoutChanged = next.length !== screens.length || next.some(display => {
    const previous = screens.find(item => item.id === display.id);
    const geometry = (item: Display) => [item.physical, item.workArea, item.scaleFactor, item.primary, item.monitorDevicePaths];
    return !previous || JSON.stringify(geometry(display)) !== JSON.stringify(geometry(previous));
  });
  const currentDock = windows.get('quick')?.display;
  const previousScreens = screens;
  screens = next;
  if (layoutChanged) {
    if (snapGesture) await closeSnapGesture(snapGesture);
    if (snapEditor) await finishSnapEditor(snapEditor, false);
    if (registeredShortcuts.snap) void prepareSnapRings().catch(console.error);
  }
  await emit('displays-changed', screens);
  if (!state || !layoutChanged) return;
  let migratedPositions = false;
  const monitorEdges = { ...state.settings.monitorEdges };
  for (const display of previousScreens.length ? previousScreens : next) {
    const key = monitorDockKey(display);
    const override = monitorEdges[display.id];
    if (key !== display.id && override !== undefined) {
      monitorEdges[key] ??= override;
      delete monitorEdges[display.id];
    }
    const anchorKey = dockPositionKey(display);
    const legacy = positions[legacyDockPositionKey(display)];
    if (!positions[anchorKey] && legacy) {
      positions[anchorKey] = dockAnchor(display.workArea, configuredEdge(display), legacy);
      migratedPositions = true;
    }
  }
  if (migratedPositions) await savePositions();
  if (Object.keys(monitorEdges).length !== Object.keys(state.settings.monitorEdges).length ||
      Object.entries(monitorEdges).some(([key, value]) => state.settings.monitorEdges[key] !== value)) {
    await commit({ type: 'settings.update', changes: { monitorEdges } });
  }
  if (rulersVisible) void redrawRulers().catch(console.error);
  await restartMouse();
  if (currentDock && windows.get('quick')?.visible) {
    const sameDisplay = next.find(display => monitorDockKey(display) === monitorDockKey(currentDock));
    await showSurface('quick', undefined, undefined, sameDisplay ?? nearest());
  }
}
const registeredShortcuts: Record<'workbench' | 'color' | 'clipboard' | 'snap', string | null> = {
  workbench: null, color: null, clipboard: null, snap: null,
};
async function registerShortcut(feature: keyof typeof registeredShortcuts, next: string | null) {
  const current = registeredShortcuts[feature];
  if (current === next) return;
  await invoke('set_feature_shortcut', { feature, current, next });
  registeredShortcuts[feature] = next;
  if (feature === 'snap' && next) void prepareSnapRings().catch(console.error);
}
async function commit(request:Action|((current:AppState)=>Action)):Promise<AppState>{
  let result!:AppState;
  const job=stateQueue.then(async()=>{
    const action=typeof request==='function'?request(state):request;
    const next=reduceState(state,action);
    const priorShortcuts = { ...registeredShortcuts };
    try {
      if (action.type === 'settings.update') {
        const { colorShortcut, colorShortcutEnabled, clipboardShortcut, clipboardShortcutEnabled, workbenchShortcut, workbenchShortcutEnabled } = action.changes;
        if (workbenchShortcut !== undefined || workbenchShortcutEnabled !== undefined) {
          await registerShortcut('workbench', next.settings.workbenchShortcutEnabled ? next.settings.workbenchShortcut : null);
        }
        if (colorShortcut !== undefined || colorShortcutEnabled !== undefined) {
          await registerShortcut('color', next.settings.colorShortcutEnabled ? next.settings.colorShortcut : null);
        }
        if (clipboardShortcut !== undefined || clipboardShortcutEnabled !== undefined) {
          await registerShortcut('clipboard', next.settings.clipboardShortcutEnabled ? next.settings.clipboardShortcut : null);
        }
        if (action.changes.snapEnabled !== undefined || action.changes.snapShortcut !== undefined) {
          await registerShortcut('snap', next.settings.snapEnabled ? next.settings.snapShortcut || null : null);
        }
      }
      await invoke('save_data',{kind:'state',value:next});
    }
    catch (error) {
      await registerShortcut('color', priorShortcuts.color).catch(console.error);
      await registerShortcut('clipboard', priorShortcuts.clipboard).catch(console.error);
      await registerShortcut('workbench', priorShortcuts.workbench).catch(console.error);
      await registerShortcut('snap', priorShortcuts.snap).catch(console.error);
      throw error;
    }const before=state;state=next;result=next;
    if (snapGesture && (action.type.startsWith('snap.') || action.type === 'workspace.activate' ||
      (action.type === 'settings.update' && (action.changes.snapEnabled !== undefined || action.changes.snapShortcut !== undefined)))) {
      await closeSnapGesture(snapGesture);
    }
    if (action.type === 'settings.update' &&
        (before.settings.mouseAcrossDisplays !== next.settings.mouseAcrossDisplays || action.changes.mouseCalibration !== undefined)) {
      const reconfigured = restartMouse();
      if (!next.settings.mouseAcrossDisplays) await reconfigured;
    }
    await emit('state-changed',state);
    if (action.type === 'note.update' && action.changes.pinned !== undefined) {
      const label = key('note', action.id);
      const note = state.notes.find(item => item.id === action.id);
      if (note && windows.get(label)?.visible) await windowAction(label, 'note-pinned', note.pinned).catch(console.error);
    }
    if(action.type==='settings.update'){
      if(before.settings.clipboardHistory.enabled!==state.settings.clipboardHistory.enabled){
        await configureClipboard(state.settings.clipboardHistory.enabled);
      }
      if(before.settings.clipboardHistory.limit!==state.settings.clipboardHistory.limit){
        await transfer('ClipboardTrim',{limit:state.settings.clipboardHistory.limit});
        await emit('clipboard-history-changed',null);
      }
      if (action.changes.solarBrightness) {
        const { enabled, latitude, longitude, transition, monitors } = state.settings.solarBrightness;
        const previous = before.settings.solarBrightness;
        if (enabled && (!previous.enabled || latitude !== previous.latitude || longitude !== previous.longitude ||
          transition !== previous.transition || JSON.stringify(monitors) !== JSON.stringify(previous.monitors))) {
          solarNext = 0;
        }
      }
      if(action.changes.widgetMaterial&&windows.has('main'))await windowAction('main','material','frameless').catch(console.error);
      const q = windows.get('quick');
      if (q?.visible && (before.settings.widgetsCollapsed !== state.settings.widgetsCollapsed ||
          action.changes.hiddenWidgets || action.changes.dockEdge || action.changes.monitorEdges ||
          action.changes.widgetMaterial)) {
        await showSurface('quick', undefined, undefined, q.display);
      }
    }
    if(action.type==='color.clear' || state.settings.widgetsCollapsed)await closeSurface('color-comparison');
  });stateQueue=job.catch(console.error);await job;return result;
}
async function savePositions(){await invoke('save_data',{kind:'positions',value:positions});}

async function showSurface(surface:Surface,id?:string,anchor?:Bounds,target?:Display){
  if (surface === 'quick' && dockDrag) return;
  if (surface === 'quick' || isSystemPanel(surface)) await dismissSystemPanels(surface);
  let d=target||nearest();if(!d)throw new Error('No display connected');const area=d.workArea;const k=key(surface,id);let b:Bounds;
  let w=windows.get(k);
  if (surface === 'note' && w) {
    if (w.visible) await windowAction(k, 'show', true);
    return;
  }
  if(w && w.id!==id && surface!=='quick' && surface!=='main'){await closeSurface(k);w=undefined;}
  const dockArea = editorReservation?.displayId === d.id ? editorReservation.room : area;
  let scale = surface === 'quick' ? dockPanelScale(dockArea) : 1;
  if (surface === 'quick') {
    b = dockPanelBounds(dockArea, layout(d), count(), savedPanelSize(d), enabledWidgetCount());
    const last = positions[dockPositionKey(d)];
    if (last) b = restoreDockAnchor(dockArea, edge(d), b, last);
    else {
      const legacy = positions[legacyDockPositionKey(d)];
      if (legacy) b = attachDockPanel(dockArea, edge(d), { ...b, x: legacy.x, y: legacy.y });
    }
  }
  else if(surface==='color-comparison'){const owner=windows.get('quick')?.bounds||area;b=colorPanelBounds(area,owner,anchor||owner,edge(d),16);}
  else if (isWorkbenchEditor(surface)) {
    const owner = (surface === 'task-date' && taskDateOwner === 'task-edit' ? windows.get('task-edit') : undefined) ?? windows.get('quick');
    const size = workbenchPopupSizes[surface];
    let placement = owner?.visible && owner.display.id === d.id
      ? (isSystemPanel(surface) ? systemPopupPlacement : workbenchPopupPlacement)(area, owner.bounds, anchor ?? owner.bounds, edge(d), size) : workbenchPopupStandalone(area, size);
    if (!placement && owner) {
      const alternate = screens.filter(screen => screen.id !== owner.display.id)
        .sort((a, b) => Math.hypot(a.physical.x - owner.display.physical.x, a.physical.y - owner.display.physical.y)
          - Math.hypot(b.physical.x - owner.display.physical.x, b.physical.y - owner.display.physical.y))[0];
      if (alternate) { d = alternate; placement = workbenchPopupStandalone(d.workArea, size); }
      else {
        const reserve = workbenchPopupRoom(area, edge(d), size);
        if (reserve?.popup) {
          editorReservation = { displayId: d.id, room: reserve.room };
          try { await showSurface('quick', undefined, undefined, d); }
          catch (error) { await restoreEditorReservation(); throw error; }
          placement = reserve.popup;
        }
      }
    }
    if (!placement) throw new Error('No room for the workbench editor');
    ({ bounds: b, scale } = placement);
  }
  else if (surface === 'cat-reminder') {
    const width = Math.min(340, area.width), height = Math.min(196, area.height);
    b = fitBounds({
      x: id === 'peek' ? area.x + area.width - width : area.x + (area.width - width) / 2,
      y: id === 'peek' ? area.y + (area.height - height) / 2 : area.y + area.height - height,
      width, height,
    }, area);
  }
  else if(surface==='clipboard-history'){
    const point=logical({...cursor,width:0,height:0},d);
    b=fitBounds({x:point.x+12,y:point.y+14,width:460,height:510},area);
  }
  else if(surface==='add' && anchor && id && /^(layout|app):\d+$/.test(id)){
    const apps=id.startsWith('app:');
    const total=apps ? state.shelf.filter(i=>i.kind==='shortcut').length : state.workspaces.filter(i=>i.windows.length || i.urls.length).length;
    const rows=Math.max(1,Math.ceil((total-Number(id.split(':')[1]))/(apps?4:1)));
    const width=apps?388:328;
    const height=Math.min(460,2*popupShadowInset+70+rows*(apps?82:52));
    const below=anchor.y+anchor.height+6-popupShadowInset;
    const y=below+height<=area.y+area.height?below:anchor.y-height+popupShadowInset-6;
    b=fitBounds({x:anchor.x+(anchor.width-width)/2,y,width,height},area);
  }
  else if(surface==='main' && !layout(d).portrait) b=landscapeSettingsBounds(area);
  else {
    const dimensions:Record<string,[number,number]>={main:[1120,790],notes:[358,397],tasks:[358,397],osd:[387,397],reminder:[412,232],add:[388,408],shortcuts:[412,616]};
    const l = layout(d);
    const [width,height]=dimensions[surface]||[400,400];
    const y = surface === 'main' ? area.y + area.height - height - 100 : area.y + (area.height - height) / 2;
    b=fitBounds({x:area.x+(area.width-width)/2,y,width,height},area);
    if(anchor && surface!=='main'){b=fitBounds({...b,x:l.edge==='right'?anchor.x-b.width+8:l.edge==='left'?anchor.x+anchor.width-8:anchor.x-16,y:l.edge==='top'?anchor.y+anchor.height-8:anchor.y-16},area);}
    if(surface==='reminder')b=fitBounds({...b,x:area.x+area.width-width-24,y:area.y+24},area);
  }
  const l=layout(d);
  if(w){
    const changed = !sameRect(physical(w.bounds,w.display),physical(b,d)) || w.display.id !== d.id;
    const layoutChanged = changed;
    const zoomChanged = w.scale !== scale;
    Object.assign(w,{bounds:b,display:d,scale});
    if(changed)await windowAction(k,'bounds',physical(b,d));
    if(zoomChanged)await windowAction(k,'zoom',scale);
    if(layoutChanged)await emitTo(k,'panel-layout',l);
  }
  else{w={surface,id,bounds:b,display:d,scale,visible:false,ready:false,prepared:false,editing:false};windows.set(k,w);
    let url=`index.html?surface=${surface}&edge=${l.edge}&portrait=${l.portrait}${id?'&id='+encodeURIComponent(id):''}`;
    let initialBounds = physical(b, d);
    if (surface === 'cat-reminder' && id === 'run') {
      const work = physical(area, d);
      const end = { ...initialBounds, x: work.x + Math.round((work.width - initialBounds.width) / 2),
        y: work.y + work.height - initialBounds.height };
      const start = { ...end, x: work.x };
      initialBounds = state.settings.reduceMotion ? end : start;
      url += `&startX=${start.x}&startY=${start.y}&endX=${end.x}&endY=${end.y}`;
    }
    try{await invoke('window_create',{label:k,url,bounds:initialBounds,scale,transparent:true});}catch(e){windows.delete(k);if(isWorkbenchEditor(surface))await restoreEditorReservation();throw e;}
  }
  if(surface==='main')await windowAction(k,'material','frameless').catch(console.error);
  w.prepared=true;
  if(w.ready&&!w.visible){await present(k,w);}
  else if(w.visible&&(surface==='main'||surface==='image-palette'||surface==='clipboard-history'||surface==='task-edit'||surface==='task-date')){await windowAction(k,'show',true);}
}
async function present(label:string,w:RecordWindow){
 if(w.presenting)return w.presenting;

 const show=async()=>{
  if (w.surface === 'note') {
    const pinned = state.notes.find(note => note.id === w.id)?.pinned ?? false;
    await windowAction(label, 'note-pinned', pinned);
  }
  if(w.surface==='quick'&&!state.settings.reduceMotion){await invoke('motion_call',{label,action:'present',edge:edge(w.display)}).catch(()=>windowAction(label,'show',false));}
  else await windowAction(label,'show',isSystemPanel(w.surface)||(w.surface==='add' && !!w.id?.includes(':'))||w.surface==='main'||w.surface==='note'||w.surface==='image-palette'||w.surface==='transfer-pin'||w.surface==='clipboard-history'||w.surface==='task-edit'||w.surface==='task-date');
  w.visible=true;
  if(w.surface==='quick')await emitTo(label,'panel-visibility',true);
 };
 w.presenting=show();
 try{await w.presenting;}finally{w.presenting=undefined;}
}
async function openTransferPin(id: string, display: Display) {
  const pin = await native<TransferPinSource>('TransferPinSource',{id});
  const bounds = initialTransferPin(pin,physical(display.workArea,display),display.scaleFactor);
  const label = 'transfer-pin-' + crypto.randomUUID();
  const window: RecordWindow = {surface:'transfer-pin',bounds,display,scale:1,visible:false,
    ready:false,prepared:false,editing:false,pin};
  windows.set(label,window);
  try {
    await invoke('window_create',{label,url:'index.html?surface=transfer-pin',bounds,scale:1,transparent:true});
    window.prepared=true;
    if(window.ready)await present(label,window);
  } catch(error) {
    await closeSurface(label);
    throw error;
  }
}
async function closeSurface(label:string){
  if (label === 'quick') await dismissSystemPanels();
  if (snapGesture?.label === label) return closeSnapGesture(snapGesture);
  if (snapEditor?.drafts.has(label)) return finishSnapEditor(snapEditor, false);
  const w=windows.get(label);if(!w)return;if(label==='quick'||label==='main'){await windowAction(label,'hide');w.visible=false;if(label==='quick'){dockDrag=undefined;resize=undefined;await emitTo(label,'panel-visibility',false);}}else{await windowAction(label,'close').catch(()=>{});windows.delete(label);if(label==='image-palette')paletteDraft=undefined;if(isWorkbenchEditor(w.surface))await restoreEditorReservation();}
}
async function restoreEditorReservation() {
  if (!editorReservation || [...windows.values()].some(window => isWorkbenchEditor(window.surface))) return;
  editorReservation = undefined;
  const owner = windows.get('quick');
  if (owner?.visible) await showSurface('quick', undefined, undefined, owner.display).catch(console.error);
}
let measurementCache: { displays: Display[]; result: Promise<MonitorMeasurement[]> } | undefined;
async function mouseLayout():Promise<MouseDisplay[]> {
  const displays = screens;
  if (measurementCache?.displays !== displays) {
    const result = native<MonitorMeasurement[]>('MeasureMouseDisplays').catch(() => {
      if (measurementCache?.displays === displays) measurementCache = undefined;
      return [];
    });
    measurementCache = { displays, result };
  }
  const measurements = await measurementCache.result;
  return makeMouseLayout(displays, display => (display as Display).physical, measurements, state.settings.mouseCalibration);
}
let rulerGeneration=0;
async function redrawRulers(preview?: { id: string; x: number; y: number }) {
  const generation = ++rulerGeneration;
  if (!rulersVisible) return closeRulers();
  const displays = screens;
  const monitors = await mouseLayout();
  if (generation !== rulerGeneration || !rulersVisible || displays !== screens) return;
  const edited = monitors.find(monitor => monitor.id === preview?.id);
  if (edited && preview) Object.assign(edited.physical, { x: preview.x, y: preview.y });
  await updateRulers(monitors, displays);
}
let mouseGeneration=Date.now()*1000;
async function restartMouse() {
  const generation = ++mouseGeneration;
  mouseActive = false;
  mouseFailed = false;
  try {
    const layout = state.settings.mouseAcrossDisplays ? await mouseLayout() : [];
    if (generation !== mouseGeneration) return;
    const active = await invoke<boolean>('mouse_worker', { layout, generation });
    if (generation === mouseGeneration) mouseActive = active;
  } catch (error) {
    if (generation === mouseGeneration) mouseFailed = true;
    console.error(error);
  }
}
async function capture(includeMinimized=false):Promise<CapturedWindow[]>{
  const items = await native<(CapturedWindow & { minimized: boolean })[]>('Capture');
  return (items || []).filter(item => includeMinimized || !item.minimized).map(item => {
    const display = nearest({ x: item.bounds.x + item.bounds.width / 2, y: item.bounds.y + item.bounds.height / 2 });
    if (!display) return item;
    const key = monitorDockKey(display);
    return { ...item, displayId: display.id, displayKey: key === display.id ? undefined : key,
      displayFrame: display.bounds, bounds: logical(item.bounds, display),
      nativePlacement: { bounds: item.bounds, displayBounds: display.physical, scaleFactor: display.scaleFactor } };
  });
}
function restoreBounds(saved: CapturedWindow, displays: Display[]) {
  const original = matchWorkspaceDisplay(saved, displays);
  const display = original ?? displays.find(item => item.primary) ?? displays[0];
  if (!display) throw new Error('No display connected');
  const old = saved.nativePlacement;
  if (original && old && old.scaleFactor === display.scaleFactor &&
      sameRect(old.displayBounds, display.physical)) return old.bounds;
  return physical(targetBounds(saved, displays), display);
}

const snapHosts = new Map<string, Promise<RecordWindow>>();
const ringLabel = (screen: Display) => 'snap-ring-' + Array.from(screen.id, char => char.codePointAt(0)!.toString(16)).join('-');
type SnapGesture = {
  label: string;
  display: Display;
  client: Bounds;
  data: SnapMenuData;
  phase: 'opening' | 'tracking' | 'released' | 'moving';
  pointer?: SnapPointer;
  expires?: ReturnType<typeof setTimeout>;
};
let snapGesture: SnapGesture | undefined;
let ringQueue = Promise.resolve();
let ringWarmQueue = Promise.resolve();
const ringViewports = new Map<string, Pick<Bounds, 'width' | 'height'>>();
type EditorDraft = { data: SnapEditorData };
type SnapEditor = { drafts: Map<string, EditorDraft>; finishing: boolean; initial: SnapLayout };
let snapEditor: SnapEditor | undefined;
let editorSequence = 0;

async function snapHost(label: string, surface: 'snap-menu' | 'snap-editor', display: Display) {
  const inProgress = snapHosts.get(label);
  if (inProgress) return inProgress;
  const existing = windows.get(label);
  if (existing && sameRect(existing.display.physical, display.physical) && existing.display.scaleFactor === display.scaleFactor) return existing;
  const host: RecordWindow = { surface, bounds: display.bounds, display, scale: 1,
    visible: false, ready: false, prepared: false, editing: false };
  const create = (async () => {
    if (existing) await windowAction(label, 'close');
    windows.set(label, host);
    try {
      await invoke('window_create', { label, url: 'index.html?surface=' + surface,
        bounds: display.physical, scale: 1, transparent: true });
      return host;
    } catch (error) {
      await windowAction(label, 'close').catch(() => {});
      windows.delete(label);
      throw error;
    }
  })();
  snapHosts.set(label, create);
  try { return await create; }
  finally { snapHosts.delete(label); }
}

async function destroySnapHost(label: string) {
  await snapHosts.get(label)?.catch(() => {});
  if (!windows.has(label)) return;
  await windowAction(label, 'close').catch(console.error);
  windows.delete(label);
  ringViewports.delete(label);
}

function prepareSnapRings() {
  const job = ringWarmQueue.then(async () => {
    if (!registeredShortcuts.snap) return;
    const monitors = [...screens];
    const wanted = new Set(monitors.map(ringLabel));
    await Promise.all([...windows.keys()].filter(label => label.startsWith('snap-ring-') && !wanted.has(label)).map(destroySnapHost));
    await Promise.all(monitors.map(display => snapHost(ringLabel(display), 'snap-menu', display)));
  });
  ringWarmQueue = job.catch(() => {});
  return job;
}

async function waitSnapHost(host: RecordWindow, active: () => boolean) {
  for (let frame = 0; !host.ready && active() && frame < 420; frame++) await sleep(12);
  if (active() && !host.ready) throw new Error('Snap overlay did not finish loading');
}

function closeSnapGesture(gesture: SnapGesture) {
  if (snapGesture !== gesture) return Promise.resolve();
  snapGesture = undefined;
  clearTimeout(gesture.expires);
  const hide = ringQueue.then(async () => {
    const host = windows.get(gesture.label);
    if (host?.visible) {
      await windowAction(gesture.label, 'hide');
      host.visible = false;
    }
    if (host?.ready) await emitTo(gesture.label, 'snap-menu-data', null);
  });
  ringQueue = hide.catch(console.error);
  return Promise.all([hide.catch(console.error), invoke('cancel_snap', { token: gesture.data.token }).catch(console.error)]).then(() => {});
}

async function openSnapMenu({ token, x, y }: SnapPointer) {
  const display = nearest({ x, y });
  if (!display || !state.settings.snapEnabled || snapEditor) { await invoke('cancel_snap', { token }); return; }
  if (snapGesture) void closeSnapGesture(snapGesture);
  const language = resolveLanguage(state.settings.language, system.language);
  const label = (key: string, ...args: (string | number)[]) => translate(language, key, ...args);
  const workspace = state.workspaces.find(item => item.id === state.activeWorkspaceId);
  const options: SnapScreen[] = screens.map((screen, index) => {
    const usable = screen.workArea;
    const project = workspace?.windows.flatMap(window => {
      if (matchWorkspaceDisplay(window, screens)?.id !== screen.id) return [];
      const rect = rectToZone(targetBounds(window, [screen]), usable);
      return rect ? [{ rect, label: window.title || window.processName }] : [];
    }) ?? [];
    const uniqueProject = [...new Map(project.map(zone => [zone.rect.join(','), zone])).values()].slice(0, 24);
    const groups: SnapScreen['groups'] = [];
    if (workspace) groups.push({ kind: 'project', id: workspace.id, name: workspace.name, zones: uniqueProject });
    for (const layout of state.settings.snapLayouts) {
      const pane = layout.displays ? layout.displays[monitorDockKey(screen)] : layout;
      if (!pane) continue;
      groups.push({ kind: 'custom', id: layout.id, name: layout.name, multiDisplay: !!layout.displays,
        previewAspect: pane.previewAspect ?? snapLayoutAspect(layout, screens, state.settings.snapPresets, display.workArea.width / display.workArea.height),
        zones: pane.zones.map((rect, i) => ({ rect, label: label('区域 {0}', i + 1) })),
      });
    }
    return { id: screen.id, number: screenNumber(screen.id, index, screen.displayNumber), aspect: usable.width / usable.height,
      desktopBounds: screen.physical, workFrame: rectToZone(usable, screen.bounds) ?? undefined, groups };
  }).sort((a, b) => a.number - b.number);
  const gesture: SnapGesture = { label: ringLabel(display), display, phase: 'opening', client: display.physical,
    data: { token, screenId: display.id, screens: options, anchor: { x, y },
      viewport: { width: display.bounds.width, height: display.bounds.height } } };
  snapGesture = gesture;
  try {
    const [host] = await Promise.all([snapHost(gesture.label, 'snap-menu', display), sleep(90)]);
    const active = () => snapGesture === gesture;
    await waitSnapHost(host, active);
    const show = ringQueue.then(async () => {
      if (!active()) return;
      const client = await windowAction<Bounds>(gesture.label, 'client-geometry');
      if (!active()) return;
      gesture.client = client;
      gesture.data.viewport = ringViewports.get(gesture.label) ?? gesture.data.viewport;
      gesture.data.anchor = toSnapViewport({ x, y }, client, gesture.data.viewport);
      await emitTo(gesture.label, 'snap-menu-data', gesture.data);
      if (!active()) return;
      await windowAction(gesture.label, 'show', false);
      host.visible = true;
      if (!active()) return;
      gesture.phase = 'tracking';
      if (gesture.pointer) sendSnapPointer(gesture, gesture.pointer);
    });
    ringQueue = show.catch(() => {});
    await show;
  } catch (error) {
    await closeSnapGesture(gesture);
    throw error;
  }
}

function forwardSnapPointer(point: SnapPointer) {
  const gesture = snapGesture;
  if (!gesture || gesture.data.token !== point.token) return;
  if (point.cancelled || (point.released && gesture.phase === 'opening')) {
    void closeSnapGesture(gesture);
    return;
  }
  if (gesture.phase === 'released' || gesture.phase === 'moving') return;
  gesture.pointer = point;
  if (point.released) {
    gesture.phase = 'released';
    gesture.expires = setTimeout(() => void closeSnapGesture(gesture), 1600);
  }
  if (gesture.phase !== 'opening') sendSnapPointer(gesture, point);
}

function sendSnapPointer(gesture: SnapGesture, point: SnapPointer) {
  const local = { ...point, ...toSnapViewport(point, gesture.client, gesture.data.viewport) };
  void emitTo(gesture.label, 'snap-menu-position', local).catch(console.error);
}

async function openSnapEditor(monitorKey: string, initial: SnapLayout) {
  if (snapEditor) return;
  if (!sanitizeSnapLayout({ ...initial, name: initial.name || 'Layout' })) throw new Error('Invalid snap layout');
  const displays = [...screens];
  const selected = displays.find(display => monitorDockKey(display) === monitorKey);
  if (!selected) throw new Error('Display is no longer connected');
  if (snapGesture) await closeSnapGesture(snapGesture);
  const language = resolveLanguage(state.settings.language, system.language);
  const drafts = new Map<string, EditorDraft>();
  const sequence = ++editorSequence;
  let selectedLabel = '';
  const editor: SnapEditor = { drafts, finishing: false, initial };
  snapEditor = editor;
  const all = displays.map((display, index) => {
    const label = `snap-editor-${sequence}-${index}`;
    const number = screenNumber(display.id, index, display.displayNumber);
    const active = display === selected;
    const key = monitorDockKey(display);
    const applied = snapLayout(snapPresetFor(display, state.settings.snapPresets), state.settings.snapLayouts, key);
    const existing = initial.displays?.[key] ?? (active && !initial.displays ? initial : applied);
    const layout: SnapLayout = { id: initial.id, name: initial.name || translate(language, '自定义布局'),
      zones: existing?.zones ?? [[0, 0, 100, 100]] };
    if (active) selectedLabel = label;
    drafts.set(label, { data: { monitorKey: key, active, screenNumber: number,
      scaleFactor: display.scaleFactor, bounds: display.bounds, workArea: display.workArea, layout } });
    return { label, display };
  });
  try {
    const active = () => snapEditor === editor && !editor.finishing;
    await Promise.all(all.map(async ({ label, display }) => {
      const host = await snapHost(label, 'snap-editor', display);
      await waitSnapHost(host, active);
    }));
    if (!active()) return;
    // Show non-focused displays first so the initiating editor owns keyboard input.
    await Promise.all(all.filter(({ label }) => label !== selectedLabel).map(({ label }) => windowAction(label, 'show', false)));
    if (active()) await windowAction(selectedLabel, 'show', true);
  } catch (error) {
    await finishSnapEditor(editor, false);
    throw error;
  }
}

function updateSnapEditor(draft: EditorDraft, layout: unknown) {
  if (!layout || typeof layout !== 'object' || (layout as SnapLayout).id !== draft.data.layout.id) throw new Error('Invalid editor draft');
  const next = layout as SnapLayout;
  if (!sanitizeSnapLayout({ ...next, name: next.name || 'Layout' })) throw new Error('Invalid editor draft');
  if (JSON.stringify(next) === JSON.stringify(draft.data.layout)) return;
  draft.data.layout = next;
}

async function finishSnapEditor(editor: SnapEditor, save: boolean) {
  if (snapEditor !== editor || editor.finishing) return;
  editor.finishing = true;
  try {
    if (save) {
      const drafts = [...editor.drafts.values()].map(({ data }) => data);
      const selected = drafts.find(data => data.active);
      if (!selected) throw new Error('Missing source monitor');
      const displays = { ...editor.initial.displays, ...Object.fromEntries(drafts.map(data => [data.monitorKey, {
        zones: data.layout.zones, previewAspect: data.workArea.width / data.workArea.height,
      }])) };
      const layout = sanitizeSnapLayout({ id: selected.layout.id, name: selected.layout.name,
        ...displays[selected.monitorKey], displays });
      if (!layout) throw new Error(translate(resolveLanguage(state.settings.language, system.language), '请输入布局名称'));
      await commit({ type: 'snap.save', layout, monitorKey: selected.monitorKey, monitorKeys: drafts.map(data => data.monitorKey) });
    }
  } catch (error) {
    editor.finishing = false;
    throw error;
  }
  try {
    await Promise.all([...editor.drafts.keys()].map(destroySnapHost));
  } finally {
    if (snapEditor === editor) snapEditor = undefined;
  }
}
async function restore(id:string){
  if(restoring)throw new Error('正在恢复工作区');restoring=true;
  try{const ws=state.workspaces.find(w=>w.id===id);if(!ws)throw new Error('工作空间不存在');
    if (ws.windows.length) await refreshDisplays();
    const current=ws.windows.length?await capture(true):[];const handles=new Set(current.map(w=>w.handle));const used=new Set<string>();const requests:{handle:string;saved:CapturedWindow}[]=[];const errors:string[]=[];const missing:CapturedWindow[]=[];
    const place=(saved:CapturedWindow,found:CapturedWindow)=>{used.add(found.handle);requests.push({handle:found.handle,saved});};
    for(const saved of ws.windows){const unique=ws.windows.filter(w=>w.processName.toLowerCase()===saved.processName.toLowerCase()).length===1;const match=ws.moveExistingWindows===false?undefined:matchWindow(saved,current,used,unique);if(match)place(saved,match);else missing.push(saved);}
    let pending:CapturedWindow[]=[];for(const saved of missing){try{const file=saved.processName.toLowerCase()==='explorer'?saved.folderPath:saved.exePath;if(!file)throw new Error('缺少可启动的路径');if(saved.launchArguments||saved.launchElevated)await native('Launch',{executable:file,arguments:saved.launchArguments||'',elevated:!!saved.launchElevated});else await native('Open',{path:file});pending.push(saved);}catch(e){errors.push(`${saved.title}：${e}`);}}
    const deadline=Date.now()+15000;while(pending.length){const latest=await capture(true);const fresh=latest.filter(w=>!handles.has(w.handle));pending=pending.filter(saved=>{const available=saved.folderPath&&ws.moveExistingWindows!==false?latest:fresh;const match=matchWindow(saved,available,used,pending.filter(w=>w.processName===saved.processName).length===1);if(match)place(saved,match);return !match;});if(!pending.length||Date.now()>deadline)break;await sleep(450);}
    for(const saved of pending)errors.push(`${saved.title}：启动后未找到窗口`);
    const displays = requests.length ? await invoke<Display[]>('displays') : [];
    const results=requests.length?await native<{handle:string;restored:boolean;tabsFailed?:boolean}[]>('Restore',requests.map(({ handle, saved }) => ({
      handle, bounds: restoreBounds(saved, displays), maximized: saved.maximized, folderTabs: saved.folderTabs,
    }))):[];
    const successfulHandles = new Set(results.filter(result => result.restored).map(result => result.handle));
    for (const { handle, saved } of requests) {
      if (!successfulHandles.has(handle)) errors.push(`${saved.title}：窗口位置未能恢复`);
    }
    if (results.some(result => result.tabsFailed)) errors.push('部分资源管理器标签页未能恢复');
    let opened=0;
    for(const url of ws.urls) { try{await openUrl(url);opened++;}catch{errors.push(url);} }
    const restored=results.filter(r=>r.restored).length;
    await commit({type:'workspace.activate',id,launched:restored>0||opened>0});
    return {restored,skipped:ws.windows.length-restored,opened,errors};
  }finally{restoring=false;}
}
let adjusting=false;
let solarNext=0, solarRunning=false, manualWrites=0;
const manualPause=new Map<string,number>();
async function monitorChange(change?: MonitorChange) {
  if (change?.field !== 'brightness' || !state.settings.solarBrightness.enabled) return displayCall({change});
  const until=Date.now()+2*60*60*1000;
  manualPause.set(change.id,until);
  manualWrites++;
  try {
    const result=await displayCall({change});
    const current=state.settings.solarBrightness;
    await commit({type:'settings.update',changes:{solarBrightness:{...current,
      pausedUntil:{...current.pausedUntil,...Object.fromEntries(manualPause)}}}});
    return result;
  } finally { manualWrites--; }
}
async function applySolarBrightness(now: number) {
  const config=state.settings.solarBrightness;
  if (!config.enabled || config.latitude===null || config.longitude===null || solarRunning ||
      adjusting || manualWrites || now<solarNext) return;
  solarNext=now+120000;
  const paused={...config.pausedUntil,...Object.fromEntries(manualPause)};
  if ((paused['*']??0)>now) return;
  const light=daylightFraction(new Date(now),config.latitude,config.longitude,config.transition);
  const targets=Object.entries(config.monitors).flatMap(([id,profile]) =>
    (paused[id]??0)>now ? [] : [{id,percent:solarBrightnessTarget(profile,light)}]);
  if (!targets.length) return;
  solarRunning=true;
  try {
    const changes=await displayCall<MonitorStatus[]>({solar:{targets}});
    if(changes.length) await emit('solar-brightness-changed',changes);
  } catch(error) { console.error(error); }
  finally { solarRunning=false; }
}

type ClipboardTarget = { handle: number; process: number };
let clipboardTarget: ClipboardTarget | null = null;
let clipboardSequence: number | undefined, clipboardReading=false;
async function configureClipboard(enabled:boolean) {
  clipboardSequence=enabled?await invoke<number>('clipboard_sequence'):undefined;
  await emit('clipboard-history-changed',null);
}
async function recordClipboard(sequence:number) {
  const history=state.settings.clipboardHistory;
  if (!history.enabled || clipboardSequence===undefined || sequence===clipboardSequence || clipboardReading) return;
  clipboardSequence=sequence;
  clipboardReading=true;
  try {
    if(await transfer<boolean>('ClipboardCapture',{sequence,limit:history.limit,ignoredApps:history.ignoredApps}))
      await emit('clipboard-history-changed',null);
  } catch(error){ console.error(error); }
  finally { clipboardReading=false; }
}
async function adjustDisplay(id:string,change:DisplayAdjustment,inputLabel?:string){
 if(adjusting)throw new Error('正在调整显示器');adjusting=true;busy++;
 try{if(change.action==='input'){if(!await confirm(`切换到 ${inputLabel||change.source}？请确认目标信号已连接。`,{title:'PaneDuo',kind:'warning'}))return false;return await displayCall({advanced:{id,...change}});}
 await displayCall({advanced:{id,...change}});let keep=false;try{keep=await Promise.race([confirm('保留新的显示设置？15 秒后自动恢复。',{title:'PaneDuo'}),sleep(15000).then(()=>false)]);}finally{await displayCall({advanced:{action:'finish',keep}});}return keep;
 }finally{adjusting=false;busy--;}
}
async function handle(source:string,method:string,args:any[]):Promise<any>{
 const w=windows.get(source);const [a,b,c]=args;
 switch(method){
 case 'getState':return state;
 case 'dispatch':
   if ((a?.type === 'reminder.dismiss' || a?.type === 'reminder.snooze') &&
       String(a.reminder?.id).startsWith('preview:task:')) {
     if (reminderPreview?.reminder.id === a.reminder.id) reminderPreview = undefined;
     return;
   }
   return commit(a);
 case 'getDisplays':return screens;
 case 'appearance':return system;
 case 'getSystemInfo':return {platform:'Windows · Tauri / WebView2',version:'0.1.0',dataPath,shortcutRegistered:registeredShortcuts.workbench !== null,colorShortcutRegistered:registeredShortcuts.color !== null,snapShortcutRegistered:registeredShortcuts.snap !== null};
 case 'undoSnap':return invoke<boolean>('undo_snap');
 case 'getSnapMenu': return source === snapGesture?.label ? snapGesture.data : undefined;
 case 'finishSnapMenu':
   if (snapGesture?.label === source && snapGesture.data.token === a) await closeSnapGesture(snapGesture);
   return;
 case 'moveSnap': {
   const [token, screenId, group, index] = args;
   const gesture = snapGesture;
   if (!gesture || source !== gesture.label || gesture.data.token !== token || gesture.phase !== 'released') return 'expired';
   const display = screens.find(screen => screen.id === screenId);
   const zone = gesture.data.screens.find(screen => screen.id === screenId)?.groups[group]?.zones[index]?.rect;
   if (!display || !zone) return 'invalid';
   gesture.phase = 'moving';
   const box = zoneBounds(zone, display.workArea);
   const area = physical(box, display);
   const result = await invoke<string>('move_snap', { token, zone: [area.x, area.y, area.x + area.width, area.y + area.height] });
   if (result === 'moved' || result === 'unchanged' || result === 'expired') await closeSnapGesture(gesture);
   return result;
 }
 case 'openSnapEditor': if (source === 'main') return openSnapEditor(a, b); return;
 case 'getSnapEditor': return snapEditor?.drafts.get(source)?.data;
 case 'updateSnapEditor': {
   const draft = snapEditor?.drafts.get(source);
   if (draft && !snapEditor?.finishing) updateSnapEditor(draft, a);
   return;
 }
 case 'finishSnapEditor': {
   const editor = snapEditor;
   const draft = editor?.drafts.get(source);
   if (editor && draft && !editor.finishing) {
     if (a === true && b) updateSnapEditor(draft, b);
     await finishSnapEditor(editor, a === true);
   }
   return;
 }
 case 'getReminder':return pendingReminder;
 case 'previewTaskReminder': {
   const now = Date.now();
   const language = resolveLanguage(state.settings.language, system.language);
   reminderPreview = {
     expiresAt: now + (state.settings.taskReminderStyle === 'run' ? 20_000 : 12_000),
     reminder: {
       id: `preview:task:${now}`, kind: 'task', important: false,
       title: language === 'en' ? 'Take a moment to review your to-do list' : '看一下今天的待办清单',
       body: language === 'en' ? 'Task reminder preview' : '待办提醒预览',
     },
   };
   return;
 }
 case 'panelLayout':return layout(w?.display||nearest());
 case 'panelVisibility':return w?.visible===true;
 case 'surfaceReady':
   if (w) {
     if (w.surface === 'snap-menu' && a?.width > 0 && a?.height > 0) ringViewports.set(source, { width: a.width, height: a.height });
     w.ready = true;
     if (w.prepared && !w.visible) await present(source, w);
   }
   return;
 case 'closeSurface':
   if (source==='main'&&!state.settings.closeToTray) return invoke('quit');
   return closeSurface(source);
 case 'saveTaskDate':if(source==='task-date' && taskDateOwner) await emitTo(taskDateOwner,'task-date-saved',String(a));return;
 case 'openSurface':{
   if (isSystemPanel(a) && (source !== 'quick' || !w?.visible || !c)) return;
   if (a === 'task-date') taskDateOwner = source;
   let anchor: Bounds | undefined;
   if (c && w) {
     const actual = await windowAction<Bounds>(source,'geometry');
     anchor = mapDisplayRect(c,{x:0,y:0},logical(actual,w.display),w.scale);
   }
   return showSurface(a,b??undefined,anchor,w?.display);
 }
 case 'imagePaletteDraft':return source==='image-palette'?paletteDraft:undefined;
 case 'openImagePalette': {
   if ((source !== 'quick') || !w?.visible) throw new Error('Image palettes open from the visible color widget');
   const job = openingPalette.then(async () => {
     const actual = await windowAction<Bounds>(source, 'geometry');
     const anchor = mapDisplayRect(b, {x:0,y:0}, logical(actual,w.display), w.scale);
     paletteDraft = a;
     if (windows.has('image-palette')) await emitTo('image-palette', 'image-palette-draft', paletteDraft);
     await showSurface('image-palette', undefined, anchor, w.display);
   });
   openingPalette = job.catch(() => {});
   return job;
 }
 // Only explicit interactions, such as native file dialogs and drag reordering, hold the workbench open.
 case 'setEditing':if(w)w.editing=!!a;return;
 case 'moveDock':if(source==='quick')return moveDock(a,b);return;
 case 'setDockRailHeight':{
   if(source!=='quick'||!w||count()!==0||edge(w.display)!=='top'||resize||editorReservation||!Number.isFinite(a)||a<56)return;
   const area=w.display.workArea;
   const height=Math.min(area.y+area.height-w.bounds.y,Math.round((a+16)*w.scale));
   if(height!==w.bounds.height){
     const next={...w.bounds,height};
     w.bounds=next;
     await windowAction('quick','bounds',physical(next,w.display));
   }
   return;
 }
 case 'resetWidgetSize':positions=Object.fromEntries(Object.entries(positions).filter(([key])=>!key.startsWith('tauri:quick:')));await savePositions();if(windows.get('quick')?.visible)await showSurface('quick',undefined,undefined,windows.get('quick')!.display);return;
 case 'resizeWidget':{
   const q=windows.get('quick');if(!q||source!=='quick'||editorReservation||!b||!Number.isFinite(b.x)||!Number.isFinite(b.y))return;
   if(a==='start'){await dismissSystemPanels();if(!dockDrag)resize={bounds:{...q.bounds},cursor:b,direction:b.direction};return;}
   if(!resize)return;
   const {bounds:start,cursor:origin,direction}=resize;
   const area=q.display.workArea;
   const dx=b.x-origin.x,dy=b.y-origin.y;
   const right=start.x+start.width,bottom=start.y+start.height;
   const minWidth=Math.min(start.width,350*q.scale),minHeight=Math.min(start.height,270*q.scale);
   const canResizeWidth=count()>0||edge(q.display)==='top';
   const x=canResizeWidth&&direction.includes('w')?Math.max(area.x,Math.min(right-minWidth,start.x+dx)):start.x;
   const y=direction.includes('n')?Math.max(area.y,Math.min(bottom-minHeight,start.y+dy)):start.y;
   const r=canResizeWidth&&direction.includes('e')?Math.min(area.x+area.width,Math.max(x+minWidth,right+dx)):right;
   const lower=direction.includes('s')?Math.min(area.y+area.height,Math.max(y+minHeight,bottom+dy)):bottom;
   const next=attachDockPanel(area,edge(q.display),{x,y,width:r-x,height:lower-y});
   if(JSON.stringify(next)!==JSON.stringify(q.bounds)){await windowAction('quick','bounds',physical(next,q.display));q.bounds=next;}
   if(a==='end'){
     const width=portraitSide(q.display)&&count()===0
       ? savedPanelSize(q.display)?.width ?? dockPanelBounds(area,layout(q.display),Math.max(1,enabledWidgetCount())).width/q.scale
       : q.bounds.width/q.scale;
     positions[sizeKey(q.display)]={...q.bounds,width,height:q.bounds.height/q.scale};
     positions[dockPositionKey(q.display)]=dockAnchor(q.display.workArea, edge(q.display), q.bounds);
     resize=undefined;await savePositions();
   }
   return;
 }
 case 'mouseLayout':return {monitors:await mouseLayout(),active:mouseActive,failed:mouseFailed};
 case 'mouseRulers':rulersVisible=!!a;return redrawRulers(b);
 case 'syncDisplayPositions':{const monitors=await mouseLayout();rulersVisible=false;await redrawRulers();const changed=await displayCall({positions:windowsDisplayPositions(monitors)});await refreshDisplays();return changed;}
 case 'captureWorkspace':return capture();
 case 'restoreWorkspace':return restore(a);
 case 'createWorkspaceShortcut':{const ws=state.workspaces.find(w=>w.id===a);if(!ws)throw new Error('工作区不存在');return native('Shortcut',{id:a,name:ws.name});}
 case 'applications':return catalog??=native('Applications').catch(e=>{catalog=undefined;throw e;});
 case 'shortcutIcon':if(!icons.has(a))icons.set(a,native('Icon',{path:a}));return icons.get(a);
 case 'monitors':return monitorChange(a);
 case 'nightLight':return displayCall({enabled:a},'night');
 case 'displayAdvanced':return displayCall({advanced:{id:a,action:'read'}});
 case 'adjustDisplay':return adjustDisplay(a,b,c);
 case 'pickColor':{if(busy)return;busy++;try{const hex=normalizeColor(await native('PickColor'));if(!hex)return;await commit({type:'color.add',hex});if(state.settings.copyPickedColor)await writeText(formatColor(hex,state.settings.colorFormat));return hex;}finally{busy--;}}
 case 'copyColor':return writeText(formatColor(a,b||state.settings.colorFormat));
 case 'updateComparisonColor':return emitTo('quick','comparison-color',{original:w?.id?.split(':')[0],hex:a});
 case 'listTransfers':return transfer('TransferList');
 case 'addTransfers':return transfer('TransferAdd',a);
 case 'pasteTransfers':return transfer('TransferPaste');
 case 'copyTransfer':return transfer('TransferCopy',{id:a});
 case 'openTransfer':return transfer('TransferOpen',{id:a});
 case 'revealTransferFile':return transfer('TransferReveal',{id:a});
 case 'removeTransfer':return transfer('TransferRemove',{id:a});
 case 'clearTransfers':return transfer('TransferClear');
 case 'transferPreview':return transfer('TransferPreview',{id:a});
 case 'clipboardList':return transfer('ClipboardList',{query:typeof a==='string'?a.slice(0,250):''});
 case 'clipboardPreview':return transfer('ClipboardPreview',{id:a});
 case 'revealClipboardFile':return transfer('ClipboardReveal',{id:a});
 case 'clipboardShortcutReady':return registeredShortcuts.clipboard !== null;
 case 'clipboardPin':
 case 'clipboardRemove':
 case 'clipboardClear':{
   await transfer(method==='clipboardPin'?'ClipboardPin':method==='clipboardRemove'?'ClipboardRemove':'ClipboardClear',{id:a,pinned:b});
   await emit('clipboard-history-changed',null);
   return;
 }
 case 'clipboardStageImages':{
   const result=await transfer<{added:number;skipped:number;failed:number}>('ClipboardStageImages');
   if(result.added)await emit('transfers-changed',null);
   return result;
 }
 case 'clipboardStage':{
   const item=await transfer<{text:string}|{added:number}>('ClipboardStage',{id:a});
   if ('text' in item) await transfer('TransferAdd',item);
   if ('text' in item || item.added) await emit('transfers-changed',null);
   return;
 }
 case 'clipboardRestore':{
   const sequence=await transfer<number>('ClipboardRestore',{id:a,plain:b===true});
   if(source!=='clipboard-history'||!clipboardTarget||c!==true)return 'copied';
   const target=clipboardTarget;
   clipboardTarget=null;
   await windowAction(source,'hide');
   try {
     if(await invoke<boolean>('paste_clipboard',{target,sequence})){
       setTimeout(()=>void closeSurface(source).catch(console.error),100);
       return 'pasted';
     }
   } catch(error){console.error(error);}
   await windowAction(source,'show',true);
   return 'copied';
 }
 case 'pinTransfer':if ((source==='quick') && w) return openTransferPin(a,nearest()||w.display);break;
 case 'transferPinSource':if (w?.pin) return w.pin;break;
 case 'resizeTransferPin': {
   if(!w?.pin || (a!==null && (!Number.isFinite(a) || a<=0)) ||
      !b || ![b.x,b.y].every(value=>Number.isFinite(value) && value>=0 && value<=1)) return;
   const current=await windowAction<Bounds>(source,'geometry');
   return windowAction(source,'bounds',resizeTransferPin(current,w.pin,a,b));
 }
 case 'exportTransferImages':if(source==='quick')return native('TransferExportImages',{directory:a});break;
 case 'photoshopReferences':return native('TransferPhotoshop',{ids:a,layerName:b});
 default:throw new Error(`Unknown API method: ${method}`);
 }
}
let trackedExplorer: Set<number> | undefined;
async function trackExplorer() {
  const { explorerDefaultSize: size, explorerCenterOnPrimary: position } = state.settings;
  if (!size && !position) { trackedExplorer = undefined; return; }
  const entries = await invoke<{ handle: number; bounds: Bounds | null }[]>('explorer_windows');
  const current = new Set(entries.map(entry => entry.handle));
  if (!trackedExplorer) { trackedExplorer = current; return; }
  const primary = screens.find(display => display.primary);
  for (const { handle, bounds } of entries) {
    if (!bounds || trackedExplorer.has(handle) || restoring) continue;
    const display = (position ? primary : screens.find(d => bounds.x < d.physical.x + d.physical.width
      && bounds.x + bounds.width > d.physical.x && bounds.y < d.physical.y + d.physical.height
      && bounds.y + bounds.height > d.physical.y)) ?? primary ?? nearest();
    if (!display) continue;
    const area = physical(display.workArea, display);
    const width = size ? Math.min(area.width, 1200 * display.scaleFactor) : bounds.width;
    const height = size ? Math.min(area.height, 800 * display.scaleFactor) : bounds.height;
    const x = position ? area.x + (area.width - width) / 2 : bounds.x;
    const y = position ? area.y + (area.height - height) / 2 : bounds.y;
    await invoke('restore_explorer', { handle, bounds: [x, y, width, height].map(Math.round), size, position });
  }
  trackedExplorer = current;
}
async function refreshReminder() {
  const now = Date.now();
  if (reminderPreview && now >= reminderPreview.expiresAt) reminderPreview = undefined;
  const due = getDueReminders(state, now, resolveLanguage(state.settings.language, system.language))
    .filter(reminder => reminder.kind !== 'focus');
  const next = due.find(reminder => reminder.id === pendingReminder?.id) ?? due[0] ?? reminderPreview?.reminder ?? null;
  if (JSON.stringify(next) !== JSON.stringify(pendingReminder)) {
    pendingReminder = next;
    await emit('reminder-changed', next);
  }

  const style = state.settings.taskReminderStyle;
  if (!next) {
    await closeSurface('reminder');
    await closeSurface('cat-reminder');
  } else if (next.kind === 'task' && style !== 'popup') {
    await closeSurface('reminder');
    if (windows.get('cat-reminder')?.id !== style) await showSurface('cat-reminder', style);
  } else {
    await closeSurface('cat-reminder');
    if (!windows.has('reminder')) await showSurface('reminder');
  }
}

let tickBusy=false;
async function tick(p:{cursor:{x:number;y:number};second:boolean;pollDisplays:boolean;clipboardSequence:number}){
 void recordClipboard(p.clipboardSequence);
 if(p.second)void applySolarBrightness(Date.now());
 cursor=p.cursor;if(tickBusy||!state)return;tickBusy=true;
 try{await trackExplorer();if(p.pollDisplays)await refreshDisplays();const d=nearest();if(!d||snapGesture||snapEditor)return;const now=Date.now();
 const region = state.settings.revealRegion;
 const dock = edge(d);
 const at=state.settings.edgeReveal&&monitorDockOverride(d,state.settings.monitorEdges)!=='off'&&!rulersVisible&&!dockDrag&&!resize&&!windows.get('quick')?.editing
   && isDockRevealPoint(d.physical,cursor,dock,region,Math.round(4*d.scaleFactor));
 const slot=at?`${d.id}:${dock}:${dock==='top'?region:''}`:'';if(slot!==edgeSlot){edgeSince=now;edgeSlot=slot;latched=false;}
 if(slot&&!latched&&!busy&&now-edgeSince>=state.settings.revealDelay){latched=true;try{await showSurface('quick',undefined,undefined,d);}catch(error){latched=false;throw error;}}
 const q=windows.get('quick');if(q?.visible){const b=physical(q.bounds,q.display);const inside=cursor.x>=b.x-16&&cursor.x<=b.x+b.width+16&&cursor.y>=b.y-40&&cursor.y<=b.y+b.height+16;const popup=[...windows.values()].some(w=>w.visible&&!['main','quick','note','transfer-pin'].includes(w.surface));
 if(inside||state.settings.widgetPinned||at||popup||q.editing||dockDrag||resize||busy) {
   outsideSince=0;
 } else {
   outsideSince||=now;
   if(now-outsideSince>=state.settings.hideDelay) {
     await closeSurface('quick');
     outsideSince=0;
   }
 }
 }
  if (p.second && !busy) await refreshReminder();
 }catch(e){console.error(e);}finally{tickBusy=false;}
}
export async function startController(){
 const saved=await invoke<{state:unknown;positions:Record<string,Bounds>|null;dataPath:string;args:string[]}>('load_data');system=await native('Appearance');state=saved.state?reconcileState(saved.state):createInitialState(Date.now(),resolveLanguage('system',system.language));positions=saved.positions||{};dataPath=saved.dataPath;
 await refreshDisplays();
 // A single active screen might be a temporary profile using the old desktop origin.
 if (screens.length > 1) state = { ...state, workspaces: state.workspaces.map(workspace => ({
   ...workspace, windows: workspace.windows.map(window => {
     const old = window.nativePlacement;
     if (window.displayKey || !old) return window;
     const matches = screens.filter(display => !display.primary && sameRect(display.physical, old.displayBounds));
     if (matches.length !== 1 || !matches[0].monitorDevicePaths?.length) return window;
     return { ...window, displayKey: monitorDockKey(matches[0]) };
   }),
 })) };
 state = { ...state, settings: { ...state.settings, snapLayouts: state.settings.snapLayouts.map(layout => {
   const aspect = snapLayoutAspect(layout, screens, state.settings.snapPresets, 0);
   return aspect && !layout.previewAspect ? { ...layout, previewAspect: aspect } : layout;
 }) } };
 await invoke('save_data',{kind:'state',value:state});
 if(!Object.keys(positions).some(key=>key.startsWith('default:tauri:quick:'))){
   const savedSizes=Object.entries(positions).filter(([key])=>key.startsWith('tauri:quick:'));
   for(const [key,bounds] of savedSizes)positions[`default:${key}`]=bounds;
   if(savedSizes.length)await savePositions();
 }

 await listen<{id:string;source:string;method:string;args:any[]}>('rpc',async({payload:r})=>{try{const value=await handle(r.source,r.method,r.args);await emitTo(r.source,'rpc-result',{id:r.id,value:value??null});}catch(e){await emitTo(r.source,'rpc-result',{id:r.id,error:String(e)});}});
 await listen<any>('native-tick',e=>void tick(e.payload));
 await listen<{id:string;axis:'x'|'y';value:number}>('ruler-move',async({payload:p})=>{const calibration=state.settings.mouseCalibration;await commit({type:'settings.update',changes:{mouseCalibration:{...calibration,[p.id]:{...calibration[p.id],[p.axis]:Math.round(p.value*10)/10}}}});if(rulersVisible)await redrawRulers();});
 await listen<string>('glance-restore',({payload})=>{
   if(state.workspaces.some(w=>w.id===payload)) void restore(payload).catch(console.error);
 });
 await listen<string>('glance-tool',({payload})=>{
   switch(payload){
     case 'quick': case 'notes': case 'tasks': case 'clipboard-history': case 'main':
       void showSurface(payload).catch(console.error);
   }
 });
 await listen<string>('tray',e=>{
   if(e.payload==='widgets'||e.payload==='settings'){
     void showSurface(e.payload==='widgets'?'quick':'main').catch(console.error);
   }
 });
 await listen('pick-color-shortcut',()=>{
   if(state.settings.colorShortcutEnabled)void handle('quick','pickColor',[]).catch(console.error);
 });
 await listen<ClipboardTarget|null>('clipboard-shortcut',({payload})=>{
   if(!state.settings.clipboardShortcutEnabled)return;
   if(windows.get('clipboard-history')?.visible){clipboardTarget=null;void closeSurface('clipboard-history');return;}
   clipboardTarget=payload;
   void showSurface('clipboard-history').catch(console.error);
 });
 await configureClipboard(state.settings.clipboardHistory.enabled);
 await listen('workbench-shortcut',()=>{
   if(!state.settings.workbenchShortcutEnabled)return;
   const action=windows.get('quick')?.visible ? closeSurface('quick') : showSurface('quick');
   void action.catch(console.error);
 });
 if(state.settings.workbenchShortcutEnabled)await registerShortcut('workbench',state.settings.workbenchShortcut).catch(console.error);
 if(state.settings.colorShortcutEnabled)await registerShortcut('color',state.settings.colorShortcut).catch(console.error);
 if(state.settings.clipboardShortcutEnabled)await registerShortcut('clipboard',state.settings.clipboardShortcut).catch(console.error);
 await listen<SnapPointer>('snap-menu', ({payload}) => void openSnapMenu(payload).catch(console.error));
 await listen<SnapPointer>('snap-menu-pointer', ({payload}) => forwardSnapPointer(payload));
 await listen<SnapPointer>('snap-menu-release', ({payload}) => forwardSnapPointer({ ...payload, released: true }));
 if(state.settings.snapEnabled && state.settings.snapShortcut)await registerShortcut('snap',state.settings.snapShortcut).catch(console.error);
 await listen<string[]>('activation',async e=>{const arg=e.payload.find(v=>v.startsWith('--workspace='));if(arg)await restore(arg.slice(12));else await showSurface('main');});
 await listen<string>('window-close',e=>void handle(e.payload,'closeSurface',[]));
 const launch=saved.args.find(v=>v.startsWith('--workspace='));if(launch)await restore(launch.slice(12));else if(!saved.args.includes('--startup'))await showSurface('main');
}

