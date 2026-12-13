import { useDockFit } from './useDockFit';
import { widgetIds } from '../core/types';
import { errorText, t } from '../core/i18n';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { AppWindow, Ellipsis, Pin, Plus, ScanLine, Settings, X } from 'lucide-react';
import { api, openNear } from '../bridge';
import { useApp } from '../store';
import { WorkspaceGlyph } from './WorkspaceEdit';
import { ShortcutGlyph } from './ShortcutPicker';
import { useDockRailReorder } from './useDockRailReorder';
import { useDockMagnification } from './useDockMagnification';

export function Workbench({ adding = false, saveDirectly = false, vertical = false, overflow }: { overflow?:string|null; adding?: boolean; saveDirectly?: boolean; vertical?: boolean }) {
  const { state, dispatch, notify, isNative } = useApp();
  const shell = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = shell.current;
    if (adding || vertical || !element || !isNative) return;
    const reportHeight = () => {
      void api.setDockRailHeight(element.offsetHeight).catch(console.error);
    };
    const observer = new ResizeObserver(reportHeight);
    observer.observe(element);
    const unsubscribe = api.onPanelVisibility(visible => { if (visible) reportHeight(); });
    return () => { observer.disconnect(); unsubscribe(); };
  }, [adding, vertical, isNative, state.settings.widgetsCollapsed]);
  const [menu, setMenu] = useState<'add' | 'save' | null>(adding ? (saveDirectly ? 'save' : 'add') : null);
  const [name, setName] = useState('');
  const [targetId, setTargetId] = useState('');
  const [overwriteConfirmed, setOverwriteConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const workspaces = state.workspaces.filter(item => item.windows.length || item.urls.length);
  const target = workspaces.find(item => item.id === targetId);
  const shortcuts = state.shelf.filter(item => item.kind === 'shortcut');
  const layouts = useDockRailReorder(vertical, state.settings.dockHoldDelay,
    state.settings.reduceMotion, (id, target) =>
    dispatch({ type: 'dock.reorder', group: 'layout', id, targetId: target.id, after: target.side === 'after' })
      .catch(() => notify(t('无法保存排序'))));
  const apps = useDockRailReorder(vertical, state.settings.dockHoldDelay,
    state.settings.reduceMotion, (id, target) =>
    dispatch({ type: 'dock.reorder', group: 'app', id, targetId: target.id, after: target.side === 'after' })
      .catch(() => notify(t('无法保存排序'))));
  const magnification = useDockMagnification(vertical, state.settings.dockMagnification, state.settings.reduceMotion);
  function inDraftOrder<Item extends { id: string }>(items: Item[], order: string[] | null) {
    if (!order) return items;
    const rank = new Map(order.map((id, index) => [id, index]));
    return [...items].sort((a, b) => (rank.get(a.id) ?? order.length) - (rank.get(b.id) ?? order.length));
  }
  const {lane,fit}=useDockFit(workspaces.map(item=>item.name),shortcuts.length,!vertical && !adding);
  const workspaceCount=vertical ? workspaces.length : fit.widths.length;
  const shortcutCount=vertical ? shortcuts.length : fit.apps;
  const visibleWorkspaces=inDraftOrder(workspaces.slice(0,workspaceCount),layouts.order);
  const visibleShortcuts=inDraftOrder(shortcuts.slice(0,shortcutCount),apps.order);
  function more(group:'layout'|'app',start:number){
    const label=group==='layout'?t('工作区布局'):t('应用快捷方式');
    return <button className="dock-more no-drag" title={label} aria-label={label} aria-haspopup="dialog"
      onClick={e=>void openNear('add',e.currentTarget,group+':'+start)}><Ellipsis size={18}/></button>;
  }

  const liftedWorkspace = workspaces.find(item => item.id === layouts.lift?.id);
  const liftedShortcut = shortcuts.find(item => item.id === apps.lift?.id);
  const lift = liftedWorkspace ? layouts.lift : apps.lift;

  function workspaceGlyph(item: (typeof workspaces)[number]) {
    return <WorkspaceGlyph icon={item.icon} />;
  }

  useEffect(() => {
    if (!targetId || target) return;
    setTargetId('');
    setOverwriteConfirmed(false);
  }, [targetId, target]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        if (menu) if (adding) void api.closeSurface(); else setMenu(null);
        else void api.closeSurface();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menu]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy || (targetId ? !target : !name.trim())) return;
    if (target && !overwriteConfirmed) {
      setOverwriteConfirmed(true);
      return;
    }
    setBusy(true);
    try {
      const windows = await api.captureWorkspace();
      if (!windows.length) { notify(t('没有可保存的窗口')); return; }
      if (target) {
        const latest = await api.getState();
        if (!latest.workspaces.some(item => item.id === target.id)) {
          notify(t('此工作区已删除'));
          setTargetId('');
          setOverwriteConfirmed(false);
          return;
        }
        await dispatch({ type: 'workspace.update', id: target.id, changes: { windows } });
      } else await dispatch({ type: 'workspace.add', workspace: {
        id: crypto.randomUUID(), name: name.trim(), windows, sceneId: 'work',
        description: '', color: '#7b91b8', urls: [], updatedAt: Date.now(),
      } });
      if (adding) void api.closeSurface(); else setMenu(null);
    } catch (error) { notify(errorText(error, '保存失败')); }
    finally { setBusy(false); }
  }

  async function restore(id: string) {
    if (busy) return;
    setBusy(true);
    try {
      const result = await api.restoreWorkspace(id);
      const summary = result.skipped ? t('已恢复 {0} 个窗口，{1} 个未恢复', result.restored, result.skipped) : t('已恢复 {0} 个窗口', result.restored);
      notify([summary, result.opened ? t('已打开 {0} 个网址',result.opened) : '', result.errors[0]].filter(Boolean).join(' · '));
    } catch (error) { notify(errorText(error, '恢复失败')); }
    finally { setBusy(false); }
  }

  const overflowMatch=overflow?.match(/^(layout|app):(\d+)$/);
  useEffect(()=>{
    if(!overflowMatch) return;
    const close=()=>void api.closeSurface();
    window.addEventListener('blur',close);
    return ()=>window.removeEventListener('blur',close);
  },[overflow]);
  if(overflowMatch){
    const group: 'layout' | 'app'=overflowMatch[1]==='layout'?'layout':'app';
    const items=group==='layout'?workspaces:shortcuts;
    const start=Number(overflowMatch[2]);
    async function move(id:string,targetId:string,after=false){
      if(id===targetId)return;
      await dispatch({type:'dock.reorder',group,id,targetId,after});
    }
    return <div className="dock-shell dock-popup">
      <header className="desk-widget-bar drag-region"><strong>{group==='layout'?t('工作区布局'):t('应用快捷方式')}</strong>
        <button className="icon-button" aria-label={t('关闭')} onClick={()=>void api.closeSurface()}><X size={16}/></button>
      </header>
      <div className="rail-overflow" data-group={group}>
        {items.slice(start).map(item=><div key={item.id} draggable
          onDragStart={e=>e.dataTransfer.setData('application/x-paneduo-id',item.id)}
          onDragOver={e=>e.preventDefault()} onDrop={e=>{
            e.preventDefault();
            const id=e.dataTransfer.getData('application/x-paneduo-id');
            if(items.some(i=>i.id===id))void move(id,item.id,items.findIndex(i=>i.id===id)<items.findIndex(i=>i.id===item.id));
          }}>
          <button title={item.name} disabled={busy} onClick={async()=>{
            if('windows' in item) await restore(item.id);
            else await api.openFile(item.path);
            await api.closeSurface();
          }} onContextMenu={e=>{
            e.preventDefault();
            if('windows' in item) void openNear('workspace-edit',e.currentTarget,item.id);
            else void api.shortcutMenu(item.id);
          }}>
            {'windows' in item ? workspaceGlyph(item) : <ShortcutGlyph file={item.path}/>}
            <span>{item.name}</span>
          </button>
          <button className="rail-promote" title={t('移到最前')} aria-label={t('移到最前')+' '+item.name}
            onClick={()=>void move(item.id,items[0].id)}><Pin size={13}/></button>
        </div>)}
      </div>
    </div>;
  }

  return <div ref={shell} className={'dock-shell' + (adding ? ' dock-popup' : '')}>
    {!adding && <div className="dock drag-region">
      <button className="dock-add" aria-label={t('添加')} title={t('添加')} aria-expanded={!!menu} onClick={e => void openNear('add', e.currentTarget)}><Plus size={19} /></button>
      <div ref={lane} className="dock-items" {...magnification}>
        {workspaces.length > 0 && <div ref={layouts.rail} style={vertical?undefined:{gap:fit.gap}} className="dock-layouts" role="group" aria-label={t('工作区布局')} {...layouts.handlers}>
          {visibleWorkspaces.map((item,index) => <div className="dock-layout-slot no-drag" key={item.id} data-rail-item={item.id} data-rail-workspace={item.id} data-dock-magnify
            data-rail-dragging={layouts.lift?.id === item.id || undefined}>
            <div className="dock-workspace">
            <button style={vertical?undefined:{width:fit.widths[index],paddingInline:fit.pad}} title={item.name} aria-label={t('恢复') + ' ' + item.name}
              disabled={busy || !isNative} onClick={() => void restore(item.id)}
              onContextMenu={event => { event.preventDefault(); void openNear('workspace-edit', event.currentTarget, item.id); }}>
              {workspaceGlyph(item)}
              {!vertical && <span>{item.name}</span>}
            </button>
            </div>
          </div>)}
          {workspaceCount<workspaces.length && more('layout',workspaceCount)}
        </div>}
        {shortcuts.length > 0 && <div ref={apps.rail} style={vertical?undefined:{gap:fit.gap}} className="dock-apps" role="group" aria-label={t('应用快捷方式')} {...apps.handlers}>
          {visibleShortcuts.map(item => <div className="dock-layout-slot no-drag" key={item.id}
            data-rail-item={item.id} data-rail-shortcut={item.id} data-dock-magnify
            data-rail-dragging={apps.lift?.id === item.id || undefined}>
            <div className="dock-shortcut">
              <button style={vertical?undefined:{width:fit.icon}} className="dock-launch" title={item.name} aria-label={item.name}
                aria-haspopup="menu" onContextMenu={event => {
                  event.preventDefault();
                  void api.shortcutMenu(item.id).catch(() => notify(t('无法打开菜单')));
                }}
                onClick={() => void api.openFile(item.path).then(error => { if (error) notify(error); }).catch(() => notify(t('无法打开应用')))}>
                <ShortcutGlyph file={item.path} />
              </button>
            </div>
          </div>)}
          {shortcutCount<shortcuts.length && more('app',shortcutCount)}
        </div>}
        {lift && (liftedWorkspace || liftedShortcut) && createPortal(
          <div className="dock-layout-proxy" aria-hidden="true" ref={liftedWorkspace ? layouts.proxy : apps.proxy}
            style={{ width: lift.width, height: lift.height }}>
            <div className="dock-layout-proxy-card">
              {liftedWorkspace ? <>{workspaceGlyph(liftedWorkspace)}{!vertical && <span>{liftedWorkspace.name}</span>}</>
                : liftedShortcut && <ShortcutGlyph file={liftedShortcut.path} />}
            </div>
          </div>, document.body)}
      </div>
      <div className="dock-tools no-drag">
        <button type="button" aria-label={state.settings.widgetPinned ? t('取消固定工作台') : t('固定工作台')}
          title={state.settings.widgetPinned ? t('取消固定工作台') : t('固定工作台')} aria-pressed={state.settings.widgetPinned}
          onClick={() => void dispatch({ type: 'settings.update', changes: { widgetPinned: !state.settings.widgetPinned } }).catch(() => {})}>
          <Pin size={17} fill={state.settings.widgetPinned ? 'currentColor' : 'none'} />
        </button>
        <button title={t('设置')} aria-label={t('设置')} onClick={e => void openNear('main', e.currentTarget)}><Settings size={18} /></button>
        <button type="button" className="dock-widget-switch" role="switch" aria-label={t('显示桌面组件')}
          title={t('显示桌面组件')} aria-checked={!state.settings.widgetsCollapsed && state.settings.hiddenWidgets.length < widgetIds.length}
          disabled={state.settings.hiddenWidgets.length === widgetIds.length}
          onClick={() => void dispatch({ type: 'settings.update', changes: { widgetsCollapsed: !state.settings.widgetsCollapsed } }).catch(() => {})}>
          <span aria-hidden="true" />
        </button>
      </div>
    </div>
    }
    {adding && <header className="desk-widget-bar drag-region"><strong>{menu === 'save' ? t('保存当前工作区') : t('添加')}</strong><button className="icon-button" aria-label={t('关闭')} onClick={() => void api.closeSurface()}><X size={16} /></button></header>}
    {menu && <div className="dock-menu">
      {menu === 'add' ? <>
        <button onClick={() => { setName(''); setMenu('save'); }} disabled={!isNative || busy}><ScanLine size={17} />{t('保存当前工作区')}</button>
        <button onClick={async event => { await openNear('shortcuts', event.currentTarget); await api.closeSurface(); }} disabled={!isNative || busy}><AppWindow size={17} />{t('添加应用快捷方式')}</button>
      </> : <form onSubmit={save}>
        <div className="dock-save-fields">
        {overwriteConfirmed && target ? <>
          <strong>{t('覆盖工作区？')}</strong>
          <p className="dock-confirm-text">{t('用当前窗口布局替换「{0}」已保存的布局。', target.name)}</p>
        </> : <>
          <label htmlFor="dock-target">{t('保存到')}</label>
          <select id="dock-target" value={target?.id ?? ''} disabled={busy}
            onChange={event => { setTargetId(event.target.value); setOverwriteConfirmed(false); }}>
            <option value="">{t('新建工作区')}</option>
            {workspaces.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
          {!target && <input aria-label={t('工作区名称')} value={name} placeholder={t('工作区名称')} autoFocus maxLength={50} onChange={event => { setName(event.target.value); setTargetId(''); }} />}
        </>}
        </div>
        <div className="dock-form-actions">
          <button type="button" disabled={busy} onClick={() => { if (overwriteConfirmed) setOverwriteConfirmed(false); else void api.closeSurface(); }}>{t('取消')}</button>
          <button disabled={busy || (!target && !name.trim())}>{busy ? t('保存中…') : overwriteConfirmed && target ? t('确认覆盖') : target ? t('覆盖…') : t('保存')}</button>
        </div>
      </form>}
    </div>}
  </div>;
}
