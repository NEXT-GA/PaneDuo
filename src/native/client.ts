import { invoke, isTauri } from '@tauri-apps/api/core';
import { emitTo } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { Menu } from '@tauri-apps/api/menu';
import { open, save } from '@tauri-apps/plugin-dialog';
import { readText, writeText } from '@tauri-apps/plugin-clipboard-manager';
import type { NativeApi, Surface } from '../bridge';
import type { AppState, Action, ColorFormat, PanelLayout } from '../core/types';
import { formatColor } from '../core/colors';
import type { PaletteDraft } from '../core/image-palette';
import { exportPalette, palettePrefix, type PaletteExportFormat } from '../core/palette-export';
import { t } from '../core/i18n';

function startDockDrag(dock: HTMLElement, pointer: number, move: (phase: 'start' | 'move' | 'end') => Promise<unknown>) {
  let queued: 'move' | 'end' | undefined;
  let running = true;
  async function flush() {
    if (running) return;
    running = true;
    try {
      while (queued) {
        const phase = queued;
        queued = undefined;
        await move(phase);
      }
    } catch (error) { console.error(error); }
    finally { running = false; if (queued) void flush(); }
  }
  const moved = (event: PointerEvent) => {
    if (event.pointerId !== pointer) return;
    queued = 'move';
    void flush();
  };
  const finished = (event: PointerEvent) => {
    if (event.pointerId !== pointer) return;
    dock.removeEventListener('pointermove', moved);
    dock.removeEventListener('pointerup', finished);
    dock.removeEventListener('pointercancel', finished);
    dock.removeEventListener('lostpointercapture', finished);
    dock.removeAttribute('data-dragging');
    queued = 'end';
    void flush();
  };
  dock.setPointerCapture(pointer);
  dock.dataset.dragging = 'true';
  dock.addEventListener('pointermove', moved);
  dock.addEventListener('pointerup', finished);
  dock.addEventListener('pointercancel', finished);
  dock.addEventListener('lostpointercapture', finished);
  void move('start').catch(console.error).finally(() => { running = false; void flush(); });
}

export async function installNativeBridge() {
  if (!isTauri()) throw new Error('Please launch with npm run dev (Tauri), not a browser preview.');
  const tokens = await invoke<Record<string,Record<string,string>> | null>('glance_tokens').catch(() => null);
  if (tokens) {
    const root = document.documentElement;
    root.dataset.glance = 'fluent';
    for (const [mode, values] of Object.entries(tokens)) {
      for (const [key,value] of Object.entries(values)) root.style.setProperty('--'+mode+key,value);
    }
  }
  const win=getCurrentWindow();
  if (win.label !== 'main') window.addEventListener('contextmenu', event => {
    if (event.defaultPrevented || !(event.target instanceof Element)) return;
    event.preventDefault();
    const target = event.target;
    const items: {text: string; enabled?: boolean; action: () => void}[] = [];
    const field = target.closest('textarea,input');
    if ((field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement) && field.selectionStart !== null && !field.disabled) {
      field.focus();
      const start = field.selectionStart, end = field.selectionEnd ?? start;
      const selection = field.value.slice(start, end);
      const edit = (command: string, value?: string) => {
        if (!field.isConnected) return;
        field.focus();
        field.setSelectionRange(start, end);
        document.execCommand(command, false, value);
      };
      if (!field.readOnly) items.push({text:t('剪切'), enabled:!!selection, action:()=>void writeText(selection).then(()=>edit('delete')).catch(console.error)});
      items.push({text:t('复制'), enabled:!!selection, action:()=>void writeText(selection).catch(console.error)});
      if (!field.readOnly) items.push({text:t('粘贴'), action:()=>void readText().then(value=>{if(value) edit('insertText',value)}).catch(console.error)});
      items.push({text:t('全选'), action:()=>{field.focus();field.select()}});
    } else {
      const row = target.closest('[data-context-row]');
      if (!row) return;
      const buttons = row instanceof HTMLButtonElement ? [row] : Array.from(row.querySelectorAll<HTMLButtonElement>('button[data-context-action],[data-context-actions] button'));
      for (const button of buttons) {
        const label = button.dataset.contextAction;
        const text = (label && label !== 'true' ? label : '') || button.title || button.getAttribute('aria-label');
        if (text) items.push({text, enabled:!button.disabled, action:()=>{if(button.isConnected) button.click()}});
      }
    }
    if (items.length) void Menu.new({items}).then(async menu => {
      try { await menu.popup(); } finally { setTimeout(()=>void menu.close().catch(console.error),60000); }
    }).catch(console.error);
  });
  const pending=new Map<string,{resolve:(value:any)=>void;reject:(error:Error)=>void;timer:ReturnType<typeof setTimeout>}>();
  await win.listen<{id:string;value:unknown;error?:string}>('rpc-result',({payload:r})=>{const p=pending.get(r.id);if(!p)return;pending.delete(r.id);clearTimeout(p.timer);r.error?p.reject(new Error(r.error)):p.resolve(r.value);});
  const rpc=<T=any>(method:string,...args:unknown[])=>new Promise<T>((resolve,reject)=>{
    const id=crypto.randomUUID();const timer=setTimeout(()=>{pending.delete(id);reject(new Error(`PaneDuo service timeout: ${method}`));},120000);
    pending.set(id,{resolve,reject,timer});void emitTo('controller','rpc',{id,source:win.label,method,args}).catch(error=>{clearTimeout(timer);pending.delete(id);reject(error);});
  });
  function subscribe<T>(event:string,cb:(v:T)=>void){let disposed=false;let off:(()=>void)|undefined;void win.listen<T>(event,e=>{if(!disposed)cb(e.payload)}).then(fn=>{off=fn;if(disposed)fn();});return()=>{disposed=true;off?.();};}
  // A display switch can arrive while the initial snapshot is still in flight.
  // Install the listener first and never let the snapshot overwrite newer events.
  function subscribePanel<T>(event:string, method:string, cb:(value:T)=>void) {
    let disposed=false, received=false;
    let off:(()=>void)|undefined;
    void win.listen<T>(event, e=>{
      if(!disposed){received=true;cb(e.payload);}
    }).then(unlisten=>{
      if(disposed){unlisten();return;}
      off=unlisten;
      return rpc<T>(method).then(value=>{if(!disposed&&!received)cb(value);});
    }).catch(console.error);
    return()=>{disposed=true;off?.();};
  }
  const dropped=new WeakMap<File,string>();
  async function readPaletteImage(path: string) {
    const bytes = await invoke<ArrayBuffer>('read_file', { path });
    return new File([bytes], path.split(/[\\/]/).pop() || 'image');
  }
  function sendPaletteDrop(target: Element | null, paths: string[]) {
    const palette = target?.closest('[data-palette-drop]');
    if (!palette || !paths.length) return false;
    palette.dispatchEvent(new CustomEvent('paneduo-palette-drop', { bubbles: true, detail: paths }));
    return true;
  }
  const native=<T=any>(method:string,input:unknown={})=>invoke<T>('native_call',{method,input});
  async function shortcutMenu(id: string) {
    const menu = await Menu.new({ items: [{
      id: 'remove', text: t('删除快捷方式'),
      action: () => void rpc('dispatch', { type: 'shelf.remove', id }).catch(console.error),
    }] });
    try { await menu.popup(); }
    finally { setTimeout(() => void menu.close().catch(console.error), 60_000); }
  }
  async function colorMenu(hex:string|null,paletteId?:string) {
    const current=await rpc<AppState>('getState');const zh=current.settings.language!=='en';
    const remove:Action=hex ? paletteId?{type:'palette.removeColor',id:paletteId,hex}:{type:'color.remove',hex}:{type:'palette.remove',id:paletteId!};
    const items:any[]=hex ? (['HEX','RGB'] as const).map(format=>({id:format,text:`${zh?'复制':'Copy'} ${format}`,action:()=>void writeText(formatColor(hex,format))})):[];
    items.push({id:'remove',text:zh?(hex?'删除色块':'删除整组色卡'):(hex?'Delete swatch':'Delete entire palette'),action:()=>void rpc('dispatch',remove)});
    const menu=await Menu.new({items});await menu.popup();setTimeout(()=>void menu.close(),60000);
  }
  async function exportColorPalette(colors: string[], format: PaletteExportFormat, name?: string) {
    const { paletteExportPrefix } = (await rpc<AppState>('getState')).settings;
    if (format === 'illustrator') {
      const result = await native<{groupName:string;count:number}>('IllustratorPalette', {
        colors, name: name || t('色块历史'), prefix: paletteExportPrefix,
      });
      return t('已在 Illustrator 创建「{0}」，共 {1} 个色板', result.groupName, result.count);
    }
    const result = exportPalette(colors, paletteExportPrefix, format);
    if (typeof result === 'string') {
      await writeText(result);
      return t('色卡已复制到剪贴板');
    }
    await rpc('setEditing', true);
    try {
      const path = await save({
        defaultPath: palettePrefix(name || paletteExportPrefix) + '.ase',
        filters: [{ name: 'Adobe Swatch Exchange', extensions: ['ase'] }],
      });
      if (!path) return;
      await invoke('save_palette_file', { path, bytes: Array.from(result) });
      return t('已导出 Adobe ASE 色板');
    } finally {
      await rpc('setEditing', false);
    }
  }
  const api:NativeApi={
    getState:()=>rpc('getState'),dispatch:action=>rpc('dispatch',action),onState:cb=>subscribe('state-changed',cb),
    getDisplays:()=>rpc('getDisplays'),onDisplays:cb=>subscribe('displays-changed',cb),
    appearance:()=>rpc('appearance'),getSystemInfo:()=>rpc('getSystemInfo'),undoSnap:()=>rpc('undoSnap'),
    getSnapMenu:()=>rpc('getSnapMenu'),moveSnap:(token,screenId,group,zone)=>rpc('moveSnap',token,screenId,group,zone),
    onSnapMenu:cb=>subscribe('snap-menu-data',cb),onSnapPointer:cb=>subscribe('snap-menu-position',cb),
    finishSnapMenu:token=>rpc('finishSnapMenu',token),
    openSnapEditor:(key,layout)=>rpc('openSnapEditor',key,layout),getSnapEditor:()=>rpc('getSnapEditor'),
    updateSnapEditor:layout=>rpc('updateSnapEditor',layout),finishSnapEditor:(save,layout)=>rpc('finishSnapEditor',save,layout),
    saveTaskDate:value=>rpc('saveTaskDate',value), onTaskDate:cb=>subscribe('task-date-saved',cb),
    openSurface:(surface,id,anchor)=>rpc('openSurface',surface,id,anchor),closeSurface:()=>rpc('closeSurface'),
    minimize:()=>win.minimize(),toggleMaximize:()=>win.toggleMaximize(),setPinned:value=>win.setAlwaysOnTop(value),
    getReminder:()=>rpc('getReminder'),onReminder:cb=>subscribe('reminder-changed',cb),
    previewTaskReminder:()=>rpc('previewTaskReminder'),
    onPanelLayout:cb=>subscribePanel<PanelLayout>('panel-layout','panelLayout',cb),
    onPanelVisibility:cb=>subscribePanel<boolean>('panel-visibility','panelVisibility',cb),
    onColorSettings:cb=>subscribe('color-settings',cb),
    onComparisonColor:cb=>subscribe<{original:string;hex:string}>('comparison-color',p=>cb(p.original,p.hex)),
    updateComparisonColor:hex=>rpc('updateComparisonColor',hex),
    mouseLayout:()=>rpc('mouseLayout'),mouseRulers:(visible,preview)=>rpc('mouseRulers',visible,preview),syncDisplayPositions:()=>rpc('syncDisplayPositions'),
    pickColor:()=>rpc('pickColor'),copyColor:(hex,format)=>rpc('copyColor',hex,format),colorMenu:(hex,id)=>colorMenu(hex,id),paletteMenu:id=>colorMenu(null,id),shortcutMenu,
    exportColorPalette,
    clipboardList:query=>rpc('clipboardList',query),clipboardPreview:id=>rpc('clipboardPreview',id),
    revealClipboardFile:id=>rpc('revealClipboardFile',id),revealTransferFile:id=>rpc('revealTransferFile',id),
    clipboardShortcutReady:()=>rpc('clipboardShortcutReady'),
    clipboardPin:(id,pinned)=>rpc('clipboardPin',id,pinned),clipboardRemove:id=>rpc('clipboardRemove',id),
    clipboardClear:()=>rpc('clipboardClear'),clipboardStage:id=>rpc('clipboardStage',id),
    clipboardStageImages:()=>rpc('clipboardStageImages'),
    clipboardRestore:(id,plain,paste)=>rpc('clipboardRestore',id,plain,paste),
    onClipboardHistory:cb=>subscribe('clipboard-history-changed',cb),
    onTransfers:cb=>subscribe('transfers-changed',cb),onSolarBrightness:cb=>subscribe('solar-brightness-changed',cb),
    readPaletteImage,
    openImagePalette:(draft,anchor)=>rpc('openImagePalette',draft,anchor),
    imagePaletteDraft:()=>rpc('imagePaletteDraft'),
    onImagePaletteDraft:cb=>subscribe<PaletteDraft>('image-palette-draft',cb),
    choosePaletteImage:async()=>{const path=await open({multiple:false,filters:[{name:'Images',extensions:['png','jpg','jpeg','webp','bmp','gif','avif','ico']}]});return path ? readPaletteImage(path) : undefined;},
    grayscale:enabled=>invoke<boolean>('grayscale',{enabled}),
    nightLight:enabled=>rpc('nightLight',enabled),monitors:request=>rpc('monitors',request),displayAdvanced:id=>rpc('displayAdvanced',id),adjustDisplay:(id,change,label)=>rpc('adjustDisplay',id,change,label),
    setEditing:active=>rpc('setEditing',active),startup:enabled=>native('Startup',{enabled}),resetWidgetSize:()=>rpc('resetWidgetSize'),resizeWidget:(phase,point)=>rpc('resizeWidget',phase,point),
    setDockRailHeight:height=>rpc('setDockRailHeight',height),
    captureWorkspace:()=>rpc('captureWorkspace'),restoreWorkspace:id=>rpc('restoreWorkspace',id),createWorkspaceShortcut:id=>rpc('createWorkspaceShortcut',id),
    applications:()=>rpc('applications'),shortcutIcon:path=>rpc('shortcutIcon',path),
    chooseFiles:async kind=>{const paths=await open({multiple:true,directory:kind==='folder',filters:kind==='app'||kind===true?[{name:'Applications',extensions:['exe','lnk']}]:undefined});return (paths?(Array.isArray(paths)?paths:[paths]):[]).map(path=>({id:crypto.randomUUID(),kind:'shortcut' as const,name:path.split(/[\\/]/).pop()!,path,size:0,addedAt:Date.now()}));},
    openFile:path=>native('Open',{path}),revealFile:path=>native('Reveal',{path}),
    pinTransfer:id=>rpc('pinTransfer',id),transferPinSource:()=>rpc('transferPinSource'),
    resizeTransferPin:(factor,anchor)=>rpc('resizeTransferPin',factor,anchor),
    exportTransferImages:async()=>{
      await rpc('setEditing',true);
      try {
        const directory=await open({directory:true,multiple:false});
        return directory ? rpc('exportTransferImages',directory) : null;
      } finally { await rpc('setEditing',false); }
    },
    listTransfers:()=>rpc('listTransfers'),addTransfers:input=>rpc('addTransfers',input),pasteTransfers:()=>rpc('pasteTransfers'),copyTransfer:id=>rpc('copyTransfer',id),openTransfer:id=>rpc('openTransfer',id),removeTransfer:id=>rpc('removeTransfer',id),clearTransfers:()=>rpc('clearTransfers'),photoshopReferences:(ids,layerName)=>rpc('photoshopReferences',ids,layerName),transferPreview:id=>rpc('transferPreview',id),dragTransfer:id=>invoke('drag_transfer',{id}),pathForDroppedFile:file=>dropped.get(file)||'',quit:()=>invoke('quit'),
  };
  window.museq=api;
  document.addEventListener('pointerdown',event=>{
    if(event.button!==0)return;const target=event.target as HTMLElement;
    if(target.closest('button,input,textarea,select,a,[role=slider],.no-drag'))return;
    if (win.label === 'quick') {
      const dock = target.closest<HTMLElement>('.dock.drag-region');
      if (!dock || dock.dataset.dragging) return;
      event.preventDefault();
      const grab = { x: event.clientX / innerWidth, y: event.clientY / innerHeight };
      startDockDrag(dock, event.pointerId, phase => rpc('moveDock', phase, phase === 'start' ? grab : null));
      return;
    }
    const drag=target.closest('.drag-region,.color-comparison-dialog > header,.settings-titlebar');
    if(drag || getComputedStyle(target).getPropertyValue('-webkit-app-region')==='drag') void win.startDragging();
  });
  if (win.label === 'quick') await win.listen<{ paths: string[]; text?: string; x: number; y: number }>('transfer-drop', ({ payload }) => {
    const target = document.elementFromPoint(payload.x / devicePixelRatio, payload.y / devicePixelRatio);
    if (sendPaletteDrop(target, payload.paths)) return;
    if (!target?.closest('.transfer-station')) return;
    target.closest('.transfer-station')?.dispatchEvent(new CustomEvent('paneduo-transfer-drop', { detail: { paths: payload.paths, text: payload.text } }));
  });
  await getCurrentWebview().onDragDropEvent(async({payload})=>{
    if(payload.type!=='drop')return;
    const point=payload.position;const target=document.elementFromPoint(point.x/devicePixelRatio,point.y/devicePixelRatio);
    if (sendPaletteDrop(target, payload.paths)) return;
    if(!target)return;const transfer=new DataTransfer();
    for (const path of payload.paths) { const file=new File([],path.split(/[\\/]/).pop()!);dropped.set(file,path);transfer.items.add(file); }
    target.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer}));
  });
  // Do not show a surface until React has rendered with persisted state.
  const observer=new MutationObserver(()=>{
    if(!document.querySelector('#root > :not(.loading-screen)'))return;
    observer.disconnect();
    // WebView2 can suspend animation frames while the native window is hidden.
    void rpc('surfaceReady', { width: window.innerWidth, height: window.innerHeight }).catch(console.error);
  });
  observer.observe(document.getElementById('root')!,{childList:true,subtree:true});
}
