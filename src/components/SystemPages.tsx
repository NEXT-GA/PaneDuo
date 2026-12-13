import { screenNumber } from '../core/screen-number';
import { useEffect, useState } from 'react';
import { ArrowUpRight, Check, ChevronRight, CircleHelp, Command, File, FolderOpen, HardDrive, Info, Layers2, Monitor, MousePointer2, MoveUpRight, Plus, RefreshCw, Settings2, ShieldCheck, Trash2, Tv, X } from 'lucide-react';
import { useApp } from '../store';
import { api } from '../bridge';
import { ScreenMap } from './WorkspacePage';

export function DisplaysPage() {
  const { state, displays, dispatch, notify } = useApp();
  return <><div className="page-heading"><div><h1>显示器</h1></div><button className="button" onClick={() => { void api.getDisplays().then(d => notify(`已识别 ${d.length} 台显示器，连接变化会自动同步`)); }}><RefreshCw size={15} />检查连接</button></div>
    <section className="panel displays-panel"><div className="panel-heading"><h3>当前显示器布局</h3><span className="tag"><i className="status-dot" />实时识别</span></div><ScreenMap displays={displays} /><p className="diagram-help">按 Windows 中的实际排列显示 · {displays.length} 台已连接</p></section>
    <div className="display-cards">{displays.map((d, index) => <div className="panel display-card" key={d.id}><div className="display-number">{screenNumber(d.id, index, d.displayNumber)}</div><div><h3>{d.label || `显示器 ${screenNumber(d.id, index, d.displayNumber)}`}{d.primary && <span className="tag">主屏</span>}</h3><p>{Math.round(d.bounds.width * d.scaleFactor)} × {Math.round(d.bounds.height * d.scaleFactor)}<span>·</span>缩放 {Math.round(d.scaleFactor * 100)}%<span>·</span>{d.rotation}°</p></div><Monitor size={20} /></div>)}</div>
  </>;
}

export function MousePage() {
  const { displays } = useApp();
  return <><div className="page-heading"><div><h1>跨屏交互</h1></div><span className="tag roadmap-tag">框架预览</span></div>
    <div className="panel mouse-preview"><span className="eyebrow">物理位置校准</span><ScreenMap displays={displays} /><div className="mouse-path"><span /><MousePointer2 size={26} fill="currentColor" /><span /></div><h2>跨屏校准</h2><p>显示器已接入识别。下一阶段将加入物理尺寸与高度校准，<br />让光标在不同屏幕间保持视觉连续。</p></div>
    <div className="panel settings-panel"><div className="setting-row"><span className="setting-icon"><MoveUpRight size={18} /></span><div><h3>DPI 与物理位置补偿</h3><p>按屏幕尺寸和实际摆放位置计算鼠标映射</p></div><span className="tag">待接入</span></div><div className="setting-row"><span className="setting-icon"><MousePointer2 size={18} /></span><div><h3>边缘阻力与鼠标定位</h3><p>减少误穿屏，快速找到当前光标</p></div><span className="tag">待接入</span></div><div className="setting-row"><span className="setting-icon"><ShieldCheck size={18} /></span><div><h3>一键暂停跨屏增强</h3><p>为鼠标映射提供独立的紧急停止入口</p></div><span className="tag">随校准功能上线</span></div></div>
  </>;
}

export function ShelfPage() {
  const { state, dispatch, notify, isNative } = useApp();
  const [busy, setBusy] = useState(false);
  async function add() { setBusy(true); try { const items = await api.chooseFiles(); if (items.length) { await dispatch({ type: 'shelf.add', items }); notify(`已放入 ${items.length} 个文件`); } } catch (e) { notify(e instanceof Error ? e.message : '添加文件失败'); } finally { setBusy(false); } }
  async function open(path: string) { try { const error = await api.openFile(path); if (error) notify(error); } catch { notify('文件无法打开，请确认原文件仍然存在'); } }
  return <><div className="page-heading"><div><h1>文件暂存架</h1></div><button className="button primary" onClick={add} disabled={!isNative || busy}><Plus size={16} />添加文件</button></div>
    {state.shelf.some(item => !item.kind) ? <div className="panel shelf-list"><div className="shelf-list-heading"><span>文件</span><span>大小</span><span>操作</span></div>{state.shelf.filter(item => !item.kind).map(item => <div className="shelf-row" key={item.id}><div className="shelf-file-icon"><File size={23} /></div><button className="file-name" onClick={() => void open(item.path)}><strong>{item.name}</strong><small title={item.path}>{item.path}</small></button><span className="file-size">{formatSize(item.size)}</span><button className="icon-button" aria-label={`打开 ${item.name} 所在位置`} onClick={() => void api.revealFile(item.path)}><FolderOpen size={17} /></button><button className="icon-button" aria-label={`移除 ${item.name}`} onClick={() => void dispatch({ type: 'shelf.remove', id: item.id })}><X size={16} /></button></div>)}</div> : <div className="panel shelf-empty"><div className="shelf-illustration"><div className="shelf-paper"><i /><i /><i /></div><div className="shelf-paper back" /><div className="shelf-base" /></div><h2>暂无文件</h2><p>把常用素材放到这里，跨项目也能随时找到。<br />仅保存文件位置，不复制或移动原文件。</p><button className="button" onClick={add} disabled={!isNative || busy}><Plus size={15} />选择本地文件</button></div>}
    <div className="info-strip"><Info size={16} /><p>已支持添加、打开和定位文件。移出暂存架不会删除原文件；跨应用拖放将在下一阶段接入。</p></div>
  </>;
}
function formatSize(size: number) { if (size < 1024) return `${size} B`; if (size < 1024 ** 2) return `${(size / 1024).toFixed(1)} KB`; return `${(size / 1024 ** 2).toFixed(1)} MB`; }

export function SettingsPage() {
  const { state, dispatch, isNative, notify } = useApp();
  const [info, setInfo] = useState<Awaited<ReturnType<typeof api.getSystemInfo>> | null>(null);
  useEffect(() => { api.getSystemInfo().then(setInfo).catch(() => notify('暂时无法读取系统信息')); }, [notify]);
  return <><div className="page-heading"><div><h1>偏好设置</h1></div><span className="tag">v{info?.version || '0.1.0'} · 框架版</span></div>
    <h3 className="settings-section-title">日常使用</h3><div className="panel settings-panel"><div className="setting-row"><span className="setting-icon"><Layers2 size={18} /></span><div><h3>关闭窗口后留在托盘</h3><p>继续计时和提醒，点击托盘图标唤出快捷工作台</p></div><button role="switch" aria-checked={state.settings.closeToTray} aria-label="关闭窗口后留在托盘" className={`toggle ${state.settings.closeToTray ? 'on' : ''}`} onClick={() => void dispatch({ type: 'settings.update', changes: { closeToTray: !state.settings.closeToTray } })}><span /></button></div><div className="setting-row"><span className="setting-icon"><Settings2 size={18} /></span><div><h3>减少动画</h3><p>缩短界面切换，保持安静、直接的交互</p></div><button role="switch" aria-checked={state.settings.reduceMotion} aria-label="减少动画" className={`toggle ${state.settings.reduceMotion ? 'on' : ''}`} onClick={() => void dispatch({ type: 'settings.update', changes: { reduceMotion: !state.settings.reduceMotion } })}><span /></button></div></div>
    <h3 className="settings-section-title">浮窗</h3><div className="panel settings-panel"><div className="setting-row"><span className="setting-icon"><MousePointer2 size={18} /></span><div><h3>贴边唤出</h3><p>鼠标停在所选屏幕边缘时，展开整组组件。</p></div><button role="switch" aria-checked={state.settings.edgeReveal} aria-label="贴边唤出" className={state.settings.edgeReveal ? "toggle on" : "toggle"} onClick={() => void dispatch({ type: "settings.update", changes: { edgeReveal: !state.settings.edgeReveal } })}><span /></button></div></div><div className="panel settings-panel"><div className="setting-row"><div><h3>组件停靠边缘</h3></div><select aria-label="组件停靠边缘" value={state.settings.dockEdge} onChange={e => void dispatch({ type: 'settings.update', changes: { dockEdge: e.target.value === 'right' ? 'right' : 'top' } })}><option value="top">顶部</option><option value="right">右侧</option></select></div></div><h3 className="settings-section-title">快捷键</h3><div className="panel settings-panel"><div className="setting-row"><span className="setting-icon"><Command size={18} /></span><div><h3>唤出快捷工作台</h3><p>{info?.shortcutRegistered ? '已注册 · 跟随鼠标所在屏幕' : isNative ? '快捷键未注册，可能已被其他应用占用；可使用托盘入口' : '全局快捷键在桌面版中可用'}</p></div><div className="shortcut"><kbd>Ctrl</kbd><kbd>Alt</kbd><kbd>Space</kbd></div></div><div className="setting-row"><span className="setting-icon"><Plus size={18} /></span><div><h3>新建独立便签</h3><p>快速记录到当前工作空间</p></div><div className="shortcut"><kbd>Ctrl</kbd><kbd>Alt</kbd><kbd>N</kbd></div></div></div>
    <h3 className="settings-section-title">数据与版本</h3><div className="panel settings-panel"><div className="setting-row"><span className="setting-icon"><HardDrive size={18} /></span><div><h3>本地保存</h3><p className="data-path">{info?.dataPath || '正在读取…'}</p></div><button className="button subtle" disabled={!isNative || !info} onClick={() => { if (info) void api.openFile(info.dataPath).then(error => { if (error) notify(error); }); }}>打开文件夹<ArrowUpRight size={14} /></button></div><div className="setting-row about-row"><div className="about-brand">P</div><div><h3>PaneDuo <span className="tag">0.1.0</span></h3><p>多屏有序，工作自如。</p></div><span className="quiet-label">Windows 11</span></div></div>
    <div className="version-note"><Info size={16} /><div><h4>这一版已经可以做什么</h4><p>管理项目、识别显示器、捕获并恢复已打开的窗口；使用独立便签、待办提醒、专注计时与文件暂存。</p><p>后续接入应用启动、浏览器标签页、显示器硬件控制、鼠标映射和跨应用文件拖放。提醒在 PaneDuo 运行期间有效。</p></div></div>
  </>;
}


