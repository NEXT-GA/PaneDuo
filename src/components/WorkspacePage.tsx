import { screenNumber } from '../core/screen-number';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowDownToLine, ArrowRight, Check, ChevronDown, CircleHelp, Copy, FolderOpen, LayoutGrid, LoaderCircle, Monitor, MoreHorizontal, Plus, RefreshCw, ScanLine, Settings2, X } from 'lucide-react';
import { useApp } from '../store';
import { api } from '../bridge';
import type { CapturedWindow, DisplayInfo, Workspace } from '../core/types';
import { workspacePreviewWindow } from '../native/placement';

export function ScreenMap({ displays, windows = [], compact = false }: { displays: DisplayInfo[]; windows?: CapturedWindow[]; compact?: boolean }) {
  const previewWindows = windows.map(item => workspacePreviewWindow(item, displays));
  const list: Pick<DisplayInfo, 'id' | 'label' | 'bounds' | 'primary' | 'displayNumber'>[] =
    displays.length ? displays : [{ id: 'pending', label: '显示器', bounds: { x: 0, y: 0, width: 1920, height: 1080 }, primary: true }];
  const left = Math.min(...list.map(d => d.bounds.x));
  const top = Math.min(...list.map(d => d.bounds.y));
  const width = Math.max(...list.map(d => d.bounds.x + d.bounds.width)) - left;
  const height = Math.max(...list.map(d => d.bounds.y + d.bounds.height)) - top;
  const scale = Math.min((compact ? 280 : 650) / width, (compact ? 88 : 185) / height);
  return <div className={`screen-map ${compact ? 'compact' : ''}`}>
    <div className="screen-map-inner" style={{ width: width * scale, height: height * scale }}>
      {list.map((d, index) => <div key={d.id} className={`monitor-object ${d.primary ? 'primary-monitor' : ''}`} style={{ left: (d.bounds.x - left) * scale, top: (d.bounds.y - top) * scale, width: d.bounds.width * scale, height: d.bounds.height * scale }}>
        <div className="monitor-glass"><div className="wallpaper-wave wave-one" /><div className="wallpaper-wave wave-two" /><div className="wallpaper-wave wave-three" />
          <span className="monitor-number">{screenNumber(d.id, index, d.displayNumber)}</span>
          {previewWindows.filter(w => w.displayId === d.id).slice(0, 6).map((w, i) => <div className={`mapped-window tone-${i % 3}`} key={w.handle} title={w.title} style={{ left: `${Math.max(0, (w.bounds.x - d.bounds.x) / d.bounds.width * 100)}%`, top: `${Math.max(0, (w.bounds.y - d.bounds.y) / d.bounds.height * 100)}%`, width: `${Math.min(100, w.bounds.width / d.bounds.width * 100)}%`, height: `${Math.min(100, w.bounds.height / d.bounds.height * 100)}%` }}><span>{w.processName}</span></div>)}
          {!compact && <span className="monitor-caption">{d.primary ? '主显示器' : '扩展显示器'}</span>}
        </div><div className="monitor-foot" />
      </div>)}
    </div>
  </div>;
}

export function WorkspacePage({ onNavigate }: { onNavigate: (page: string) => void }) {
  const { state, displays, dispatch, notify, isNative } = useApp();
  const current = state.workspaces.find(w => w.id === state.activeWorkspaceId);
  const [editor, setEditor] = useState<Workspace | 'new' | null>(null);
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const tasks = state.tasks.filter(t => !t.completed && (!t.workspaceId || t.workspaceId === current?.id)).slice(0, 3);
  const mode = state.scenes.find(s => s.id === state.activeSceneId);
  async function restore() {
    if (!current) return;
    setBusy(true);
    try { const result = await api.restoreWorkspace(current.id); notify(`已恢复 ${result.restored} 个窗口${result.skipped ? `，${result.skipped} 个窗口尚未打开` : ''}${result.errors.length ? `。${result.errors[0]}` : ''}`); }
    catch (e) { notify(e instanceof Error ? e.message : '恢复失败，请重试'); }
    finally { setBusy(false); }
  }
  return <>
    <div className="page-heading"><div><h1>我的工作空间</h1></div><button className="button primary" onClick={() => setEditor('new')}><Plus size={16} />新建工作空间</button></div>
    {current && <div className="workspace-overview">
      <div className="workspace-stage panel">
        <div className="stage-top"><span className="eyebrow"><i className="status-dot" />当前工作空间</span><span className="tag"><Monitor size={12} />{displays.length} 块屏幕已连接</span></div>
        <div className="stage-name"><div><h2>{current.name}</h2><p>{current.description || '为这个项目留一个专属的位置'}</p></div><button className="icon-button" onClick={() => setEditor(current)} aria-label="编辑当前工作空间"><Settings2 size={18} /></button></div>
        <ScreenMap displays={displays} windows={current.windows} />
        <div className="layout-caption">{current.windows.length ? <><span className="small-dot" />已保存 {current.windows.length} 个窗口</> : <><ScanLine size={13} />捕获一次桌面，下次就能回到这里</>}</div>
        <div className="stage-bottom"><div className="app-badges">{current.windows.length ? [...new Set(current.windows.map(w => w.processName))].slice(0, 4).map(name => <span className="app-badge" key={name} title={name}>{name.substring(0, 2).toUpperCase()}</span>) : <><span className="app-badge neutral"><LayoutGrid size={17} /></span><span className="stage-hint">你的应用，各就各位</span></>}</div><div className="stage-actions"><button className="button subtle" onClick={() => setEditor(current)}><ScanLine size={15} />{current.windows.length ? '重新捕获' : '捕获布局'}</button><button className="button primary" disabled={!current.windows.length || busy || !isNative} onClick={restore}>{busy ? <LoaderCircle className="spin" size={15} /> : <RefreshCw size={15} />}恢复工作空间</button></div></div>
      </div>
      <aside className="today-panel panel"><div className="panel-heading"><h3>待办</h3><button className="text-button" onClick={() => onNavigate('notes')}>全部 <ArrowRight size={13} /></button></div><div className="today-tasks">{tasks.length ? tasks.map(task => <div className="today-task" key={task.id}><button className="task-checkbox" onClick={() => void dispatch({ type: 'task.update', id: task.id, changes: { completed: true } })} aria-label={`完成 ${task.title}`} /><div><span>{task.title}</span><small>{task.dueAt ? new Date(task.dueAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '随时开始'}</small></div></div>) : <div className="all-done"><Check size={22} /><p>当前任务都完成了</p><small>给下一个想法留点空白。</small></div>}</div><div className="today-focus"><div className="focus-mini-mark"><span /><span /><span /></div><div><h4>留一段不被打扰的时间</h4><p>{state.focus.running ? '专注正在进行中' : '一次专注，只做一件事'}</p></div><button className="button focus-start" onClick={() => onNavigate('focus')}>{state.focus.running ? '查看专注' : '开始专注'}<ArrowRight size={15} /></button></div></aside>
    </div>}
    <div className="section-heading"><div><h3>所有工作空间</h3><span>{state.workspaces.length} 个项目，随时接着做</span></div><span className="quiet-label">保存在这台电脑上</span></div>
    <div className="workspace-grid">{state.workspaces.map(workspace => <article key={workspace.id} className={`workspace-card ${workspace.id === current?.id ? 'selected' : ''}`}>
      <button className="workspace-card-main" onClick={() => void dispatch({ type: 'workspace.activate', id: workspace.id })} aria-label={`切换到${workspace.name}`}>
        <div className="card-art" style={{ '--workspace-color': workspace.color } as React.CSSProperties}><div className="mini-window mini-window-back"><i /><i /></div><div className="mini-window mini-window-front"><div className="mini-window-toolbar"><b /><b /><b /></div><div className="mini-window-lines"><i /><i /><i /></div></div><span className="card-orbit" />{workspace.id === current?.id && <span className="selected-label"><Check size={11} />使用中</span>}</div>
        <div className="workspace-card-info"><h4>{workspace.name}</h4><p>{workspace.windows.length ? `${workspace.windows.length} 个窗口` : '待捕获布局'}</p></div>
      </button>
      <div className="card-menu-wrap"><button className="icon-button card-menu-button" aria-label={`${workspace.name}的更多操作`} onClick={() => setMenu(menu === workspace.id ? null : workspace.id)}><MoreHorizontal size={18} /></button>{menu === workspace.id && <><button className="menu-dismiss" aria-label="关闭菜单" onClick={() => setMenu(null)} /><div className="dropdown-menu"><button onClick={() => { setEditor(workspace); setMenu(null); }}><Settings2 size={14} />编辑工作空间</button><button onClick={() => { void dispatch({ type: 'workspace.add', workspace: { ...workspace, id: crypto.randomUUID(), name: `${workspace.name} 副本`, updatedAt: Date.now() } }); setMenu(null); }}><Copy size={14} />创建副本</button><button className="danger-text" onClick={() => { setDeleteId(workspace.id); setMenu(null); }}>删除工作空间</button></div></>}</div>
    </article>)}</div>
    <div className="workspace-footnote"><CircleHelp size={14} /><span>恢复已打开应用的窗口位置；尚未运行的应用会保留在预设中。</span><button className="text-button" onClick={() => onNavigate('settings')}>了解当前版本 <ArrowRight size={13} /></button></div>
    {editor && <WorkspaceEditor workspace={editor === 'new' ? null : editor} onClose={() => setEditor(null)} />}
    {deleteId && <Modal title="删除这个工作空间？" onClose={() => setDeleteId(null)}><p className="dialog-description">关联的便签和待办会移到全局，已打开的应用不会被关闭。</p><div className="dialog-actions"><button className="button" onClick={() => setDeleteId(null)}>取消</button><button className="button danger" onClick={() => { void dispatch({ type: 'workspace.delete', id: deleteId }); setDeleteId(null); }}>删除工作空间</button></div></Modal>}
  </>;
}

export function Modal({ title, children, onClose, wide = false }: { title: string; children: React.ReactNode; onClose: () => void; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('input,button')?.focus();
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
      if (e.key === 'Tab') { const elements = ref.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input, textarea, select, [tabindex="0"]'); if (!elements?.length) return; const first = elements[0], last = elements[elements.length - 1]; if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); } }
    }
    document.addEventListener('keydown', key); return () => { document.removeEventListener('keydown', key); previous?.focus(); };
  }, [onClose]);
  return <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}><div ref={ref} className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}><div className="modal-header"><h2>{title}</h2><button className="icon-button" aria-label="关闭对话框" onClick={onClose}><X size={18} /></button></div>{children}</div></div>;
}

export function WorkspaceEditor({ workspace, onClose }: { workspace: Workspace | null; onClose: () => void }) {
  const { state, dispatch, notify, isNative } = useApp();
  const [name, setName] = useState(workspace?.name || '');
  const [description, setDescription] = useState(workspace?.description || '');
  const [sceneId, setSceneId] = useState(workspace?.sceneId || 'work');
  const [color, setColor] = useState(workspace?.color || '#7b91b8');
  const [windows, setWindows] = useState<CapturedWindow[]>(workspace?.windows || []);
  const [selected, setSelected] = useState(new Set(windows.map(w => w.handle)));
  const [busy, setBusy] = useState(false);
  async function capture() { setBusy(true); try { const list = await api.captureWorkspace(); setWindows(list); setSelected(new Set(list.map(w => w.handle))); if (!list.length) notify('没有找到可保存的应用窗口，请先打开常用应用'); } catch (e) { notify(e instanceof Error ? e.message : '读取窗口失败'); } finally { setBusy(false); } }
  async function save(e: FormEvent) { e.preventDefault(); if (!name.trim()) return; const changes = { name: name.trim(), description: description.trim(), sceneId, color, windows: windows.filter(w => selected.has(w.handle)), updatedAt: Date.now() }; if (workspace) await dispatch({ type: 'workspace.update', id: workspace.id, changes }); else { const id = crypto.randomUUID(); await dispatch({ type: 'workspace.add', workspace: { id, ...changes, urls: [] } }); await dispatch({ type: 'workspace.activate', id }); } notify('工作空间已保存'); onClose(); }
  return <Modal title={workspace ? '编辑工作空间' : '新建工作空间'} onClose={onClose} wide><form onSubmit={save}>
    <div className="form-grid"><label>工作空间名称<input value={name} maxLength={50} onChange={e => setName(e.target.value)} placeholder="例如：品牌设计、日常办公" required /></label></div>
    <label>一句话描述<input value={description} maxLength={120} onChange={e => setDescription(e.target.value)} placeholder="这里承载着什么工作？" /></label>
    <div className="color-picker"><span>项目颜色</span>{['#7b91b8', '#92a694', '#baa385', '#a399ba', '#b78f96'].map(c => <button type="button" key={c} className={`color-swatch ${color === c ? 'active' : ''}`} style={{ background: c }} onClick={() => setColor(c)} aria-label={`选择颜色 ${c}`}>{color === c && <Check size={12} />}</button>)}</div>
    <div className="capture-heading"><div><h3>应用与窗口</h3><p>只保存你勾选的窗口，稍后可以重新捕获。</p></div><button className="button" type="button" disabled={busy || !isNative} onClick={capture}>{busy ? <LoaderCircle size={14} className="spin" /> : <ScanLine size={14} />}读取当前窗口</button></div>
    <div className="capture-list">{windows.length ? windows.map(w => <label className="capture-window" key={w.handle}><input type="checkbox" checked={selected.has(w.handle)} onChange={() => setSelected(previous => { const next = new Set(previous); if (next.has(w.handle)) next.delete(w.handle); else next.add(w.handle); return next; })} /><div className="app-badge">{w.processName.slice(0, 2)}</div><span><strong>{w.title}</strong><small>{w.processName} · {w.bounds.width} × {w.bounds.height}</small></span></label>) : <div className="capture-empty"><Monitor size={28} strokeWidth={1.3} /><p>先打开常用应用，摆好窗口，再读取当前布局。</p><small>也可以先保存一个空白工作空间。</small></div>}</div>
    <div className="dialog-actions"><span className="muted">{selected.size} 个窗口已选择</span><button type="button" className="button" onClick={onClose}>取消</button><button className="button primary" disabled={!name.trim() || busy}><ArrowDownToLine size={15} />保存工作空间</button></div>
  </form></Modal>;
}



