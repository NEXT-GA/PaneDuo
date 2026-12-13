import { screenNumber } from '../core/screen-number';
import { t } from '../core/i18n';
import { useState, type CSSProperties } from 'react';
import { AppWindow, ChevronDown, ChevronRight, Folder, Save, ScanLine } from 'lucide-react';
import { api } from '../bridge';
import { workspaceUrl } from '../core/model';
import { useApp } from '../store';
import { workspaceIcons, type Bounds, type CapturedWindow, type DisplayInfo, type Workspace } from '../core/types';
import { ShortcutGlyph } from './ShortcutPicker';
import { WorkspaceGlyph } from './WorkspaceEdit';
import { savedDisplayFrame, workspacePreviewWindow } from '../native/placement';
import { monitorDockKey } from '../core/monitor-dock';
import './workspace-layout.css';

const iconLabels = ['布局', '工作', '代码', '设计', '显示器', '文件夹', '书本', '星标'];
const fields = [['x', '左侧'], ['y', '顶部'], ['width', '宽度'], ['height', '高度']] as const;
const windowName = (item: CapturedWindow) => item.title || item.processName || t('窗口');

type PreviewScreen = Pick<DisplayInfo, 'id' | 'label' | 'bounds' | 'workArea' | 'displayNumber'>;

function previewScreens(displays: DisplayInfo[], windows: CapturedWindow[]): PreviewScreen[] {
  const screens: PreviewScreen[] = [...displays];
  for (const item of windows) {
    if (screens.some(screen => screen.id === item.displayId)) continue;
    const bounds = savedDisplayFrame(item) ?? item.bounds;
    screens.push({ id: item.displayId, label: item.displayId ? t('已断开的显示器') : t('未分配显示器'), bounds, workArea: bounds });
  }
  return screens;
}

function LayoutPreview({ screens, windows, selected, select }: {
  screens: PreviewScreen[]; windows: CapturedWindow[]; selected: string | null; select: (id: string) => void;
}) {
  if (!screens.length) return null;
  const x = Math.min(...screens.map(screen => screen.bounds.x));
  const y = Math.min(...screens.map(screen => screen.bounds.y));
  const width = Math.max(...screens.map(screen => screen.bounds.x + screen.bounds.width)) - x;
  const height = Math.max(...screens.map(screen => screen.bounds.y + screen.bounds.height)) - y;
  function position(rect: Bounds, frame: Bounds): CSSProperties {
    return {
      left: (rect.x - frame.x) / frame.width * 100 + '%', top: (rect.y - frame.y) / frame.height * 100 + '%',
      width: rect.width / frame.width * 100 + '%', height: rect.height / frame.height * 100 + '%',
    };
  }
  return <div className="workspace-map" aria-label={t('多屏布局预览')} style={{ width: Math.min(620, 210 * width / height), aspectRatio: width / height }}>
    {screens.map((screen, index) => <div key={screen.id} className="workspace-map-screen"
      title={screen.label} style={position(screen.bounds, { x, y, width, height })}>
      <span className="workspace-screen-number">{screenNumber(screen.id, index, screen.displayNumber)}</span>
      {windows.filter(item => item.displayId === screen.id).slice().reverse().map(item => <button
        className="workspace-map-window" aria-label={t('编辑') + " " + windowName(item)} aria-pressed={item.handle === selected}
        key={item.handle} type="button" title={windowName(item)} onClick={() => select(item.handle)}
        style={position(item.maximized ? screen.workArea : item.bounds, screen.bounds)}>
        {item.folderPath ? <Folder size={16} /> : item.exePath ? <ShortcutGlyph file={item.exePath} /> : <AppWindow size={16} />}
      </button>)}
    </div>)}
  </div>;
}

export function WorkspaceLayoutEditor({ initial, isNew, onClose }: { initial: Workspace; isNew: boolean; onClose: () => void }) {
  const { dispatch, displays, isNative, notify } = useApp();
  const [draft, setDraft] = useState(initial);
  const [urlText, setUrlText] = useState(initial.urls.join('\n'));
  const lines = urlText.split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
  const urls = lines.flatMap(line=>workspaceUrl(line) ?? []);
  const urlsValid = lines.length <= 100 && urls.length === lines.length;
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [createShortcut, setCreateShortcut] = useState(false);
  const [confirmation, setConfirmation] = useState<'capture' | 'delete' | null>(null);
  const previewWindows = draft.windows.map(item => workspacePreviewWindow(item, displays));
  const screens = previewScreens(displays, previewWindows);
  const update = (changes: Partial<Workspace>) => setDraft(current => ({ ...current, ...changes }));
  function updateWindow(handle: string, changes: Partial<CapturedWindow>) {
    setDraft(current => ({ ...current, windows: current.windows.map(item => item.handle === handle ? { ...item, ...changes } : item) }));
  }
  function changeDisplay(item: CapturedWindow, id: string) {
    const before = screens.find(screen => screen.id === item.displayId)?.workArea;
    const target = displays.find(screen => screen.id === id);
    if (!target) return;
    const after = target.workArea;
    const width = Math.min(item.bounds.width, after.width);
    const height = Math.min(item.bounds.height, after.height);
    const x = Math.max(0, Math.min(item.bounds.x - (before?.x ?? item.bounds.x), after.width - width));
    const y = Math.max(0, Math.min(item.bounds.y - (before?.y ?? item.bounds.y), after.height - height));
    const key = monitorDockKey(target);
    updateWindow(item.handle, { displayId: id, displayKey: key === id ? undefined : key, displayFrame: target.bounds,
      bounds: { x: after.x + x, y: after.y + y, width, height }, nativePlacement: undefined });
  }
  async function confirm() {
    setBusy(true);
    try {
      if (confirmation === 'delete') {
        await dispatch({ type: 'workspace.delete', id: draft.id });
        onClose();
      } else {
        const windows = await api.captureWorkspace();
        if (!windows.length) { notify(t('没有可保存的窗口')); return; }
        update({ windows });
        setSelected(null);
        setConfirmation(null);
      }
    } catch { notify(confirmation === 'delete' ? t('无法删除工作区') : t('无法捕获当前窗口')); }
    finally { setBusy(false); }
  }
  async function save() {
    const name = draft.name.trim();
    if (!name || (!draft.windows.length && !urls.length) || !urlsValid || busy) return;
    const { windows, icon, moveExistingWindows } = draft;
    setBusy(true);
    try {
      await dispatch(isNew ? { type: 'workspace.add', workspace: { ...draft, name, urls, updatedAt: Date.now() } }
        : { type: 'workspace.update', id: draft.id, changes: { name, windows, urls, icon, moveExistingWindows } });
      if (createShortcut) {
        try { await api.createWorkspaceShortcut(draft.id); }
        catch { notify(t('工作区已保存，桌面快捷方式创建失败')); }
      }
      onClose();
    } catch { /* The store displays the save error. */ }
    finally { setBusy(false); }
  }
  return <section className="manager-library workspace-layout-editor">
    <header className="manager-library-toolbar">
      <h1>{t('工作区')}<ChevronRight size={19} /> {isNew ? t('创建工作区') : t('编辑工作区')}</h1>
      <div className="workspace-editor-actions">
        <button type="button" className="button primary" disabled={busy || !draft.name.trim() || (!draft.windows.length && !urls.length) || !urlsValid || !!confirmation} onClick={() => void save()}><Save size={15} />{t('保存')}</button>
        <button type="button" className="button" disabled={busy} onClick={onClose}>{t('取消')}</button>
      </div>
    </header>
    <section className="workspace-preview-panel" aria-label={t('布局预览')}>
      <div className="workspace-preview-header"><strong>{t('布局预览')}</strong><span>{screens.length}{t('块屏幕 ·')}{draft.windows.length}{t('个窗口')}</span></div>
      <LayoutPreview screens={screens} windows={previewWindows} selected={selected} select={id => {
        setSelected(id);
        document.getElementById('workspace-window-' + id)?.scrollIntoView({ block: 'nearest' });
      }} />
      <div className="workspace-preview-footer">
        {!isNew && <button type="button" className="button workspace-delete-action" disabled={busy} onClick={() => setConfirmation('delete')}>{t('删除工作区')}</button>}
        <button type="button" className="button" disabled={!isNative || busy} onClick={() => setConfirmation('capture')}><ScanLine size={15} />{t('重新捕获')}</button>
      </div>
      {confirmation && <div className="workspace-inline-confirm" role="group" aria-label={t('确认操作')}>
        <strong>{confirmation === 'capture' ? t('用当前桌面替换窗口清单？') : t("删除「{0}」？", initial.name)}</strong>
        <button type="button" className="button" disabled={busy} onClick={() => setConfirmation(null)}>{t('取消')}</button>
        <button type="button" className="button primary" disabled={busy} onClick={() => void confirm()}>{confirmation === 'capture' ? t('确认捕获') : t('确认删除')}</button>
      </div>}
    </section>
    <div className="workspace-editor-options">
      <label>{t('工作区名称')}<input value={draft.name} maxLength={80} onChange={event => update({ name: event.target.value })} /></label>
      <label>{t('图标')}<span className="workspace-icon-select"><WorkspaceGlyph icon={draft.icon} />
        <select value={draft.icon ?? 'grid'} onChange={event => update({ icon: workspaceIcons.find(icon => icon === event.target.value) })}>
          {workspaceIcons.map((icon, index) => <option key={icon} value={icon}>{t(iconLabels[index])}</option>)}
        </select></span></label>
      <label className="workspace-check" title={t('开启时优先移动已打开的匹配窗口。关闭时尝试启动新窗口。')}>
        <input type="checkbox" checked={draft.moveExistingWindows !== false} onChange={event => update({ moveExistingWindows: event.target.checked })} />{t('移动现有窗口')}</label>
      {isNative && <label className="workspace-check">
        <input type="checkbox" checked={createShortcut} onChange={event => setCreateShortcut(event.target.checked)} />{t('创建桌面快捷方式')}</label>}
    </div>
    <label className="workspace-urls">{t('启动时打开的网址')}
      <textarea rows={3} value={urlText} onChange={event=>setUrlText(event.target.value)} aria-invalid={!urlsValid} placeholder="https://example.com" />
      <small>{t(urlsValid ? '每行一个网址，使用系统默认浏览器打开。' : '请输入有效的 HTTP 或 HTTPS 网址，每行一个，最多 100 条。')}</small>
    </label>
    {!draft.windows.length && !urls.length && <p className="manager-empty">{t('添加网址或重新捕获窗口后即可保存。')}</p>}
    {screens.map((screen, index) => {
      const windows = previewWindows.filter(item => item.displayId === screen.id);
      if (!windows.length) return null;
      return <section className="workspace-window-group" key={screen.id} aria-label={screen.label}>
        <h2>{t('屏幕')}{screenNumber(screen.id, index, screen.displayNumber)} <span>{screen.label}</span></h2>
        {windows.map(item => {
          const expanded = selected === item.handle;
          const launchable = /\.exe$/i.test(item.exePath) && !['explorer', 'applicationframehost'].includes(item.processName.toLowerCase());
          const detailsId = 'workspace-window-details-' + item.handle;
          return <article className="workspace-window-row" key={item.handle} id={'workspace-window-' + item.handle}>
            <div className="workspace-window-header">
              <button type="button" className="workspace-window-trigger" aria-expanded={expanded} aria-controls={detailsId}
                onClick={() => setSelected(expanded ? null : item.handle)}>
                {item.folderPath ? <Folder size={19} /> : item.exePath ? <ShortcutGlyph file={item.exePath} /> : <AppWindow size={19} />}
                <span title={item.folderPath || item.title}>{windowName(item)}</span><ChevronDown className={expanded ? 'expanded' : ''} size={16} />
              </button>
              <button type="button" className="button" aria-label={t('移除') + " " + windowName(item)} onClick={() => {
                update({ windows: draft.windows.filter(window => window.handle !== item.handle) });
                if (expanded) setSelected(null);
              }}>{t('移除')}</button>
            </div>
            {expanded && <div className="workspace-window-details" id={detailsId}>
              <div className="workspace-position-controls">
                <label>{t('显示器')}<select value={item.displayId} onChange={event => changeDisplay(item, event.target.value)}>
                  {screens.map((target, i) => <option key={target.id} value={target.id} disabled={!displays.some(display => display.id === target.id)}>{t('屏幕')}{screenNumber(target.id, i, target.displayNumber)} · {target.label}</option>)}
                </select></label>
                <label>{t('窗口状态')}<select value={item.maximized ? 'maximized' : 'normal'}
                  onChange={event => updateWindow(item.handle, { maximized: event.target.value === 'maximized' })}>
                  <option value="normal">{t('普通窗口')}</option><option value="maximized">{t('最大化')}</option>
                </select></label>
              </div>
              {!item.maximized && <div className="workspace-window-bounds">
                {fields.map(([field, label]) => <label key={field}>{t(label)}<input type="number" step={1}
                  min={field === 'x' || field === 'y' ? -200000 : 32} max={field === 'x' || field === 'y' ? 200000 : 100000}
                  key={item.bounds[field]} defaultValue={item.bounds[field]}
                  onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}
                  onBlur={event => {
                    const value = Math.round(event.currentTarget.valueAsNumber);
                    if (!Number.isFinite(value) || !event.currentTarget.validity.valid) {
                      event.currentTarget.value = String(item.bounds[field]);
                      return;
                    }
                    if (value !== item.bounds[field]) {
                      const projected = displays.some(display => display.id === item.displayId)
                        ? { displayId: item.displayId, displayKey: item.displayKey } : {};
                      updateWindow(item.handle, { ...projected, displayFrame: savedDisplayFrame(item),
                        bounds: { ...item.bounds, [field]: value }, nativePlacement: undefined });
                    }
                  }} /></label>)}
              </div>}
              {launchable && <>
                <label>{t("CLI 参数")}<input value={item.launchArguments ?? ''} maxLength={2048}
                  onChange={event => updateWindow(item.handle, { launchArguments: event.target.value })} /></label>
                <label className="workspace-check"><input type="checkbox" checked={!!item.launchElevated}
                  onChange={event => updateWindow(item.handle, { launchElevated: event.target.checked })} />{t('以管理员身份启动新窗口')}</label>
              </>}
            </div>}
          </article>;
        })}
      </section>;
    })}
  </section>;
}
