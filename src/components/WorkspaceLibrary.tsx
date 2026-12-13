import { currentLanguage, errorText, t } from '../core/i18n';
import { useState } from 'react';
import { AppWindow, Folder, History, MoreHorizontal, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { api, openNear } from '../bridge';
import { useApp } from '../store';
import { ShortcutGlyph } from './ShortcutPicker';
import { WorkspaceLayoutEditor } from './WorkspaceLayoutEditor';
import type { Workspace } from '../core/types';

export function WorkspaceLibrary() {
  const { state, dispatch, isNative, notify } = useApp();
  const [restoring, setRestoring] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState<{ workspace: Workspace; isNew: boolean } | null>(null);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('manual');
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const term = query.trim().toLocaleLowerCase();
  const items = state.workspaces.filter(item => item.windows.length > 0 || item.urls.length > 0);
  const results = items.filter(item => item.name.toLocaleLowerCase().includes(term) ||
    item.windows.some(window => [window.title, window.processName].some(label => label.toLocaleLowerCase().includes(term))));
  if (sort === 'name') results.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  if (sort === 'recent') results.sort((a, b) => (b.lastLaunchedAt ?? 0) - (a.lastLaunchedAt ?? 0));

  function edit(item: Workspace) {
    setOpenMenu(null);
    setDeleteTarget(null);
    setDraft({ workspace: item, isNew: false });
  }

  async function deleteWorkspace(id: string) {
    if (deleting || restoring) return;
    setDeleting(true);
    try {
      await dispatch({ type: 'workspace.delete', id });
      setDeleteTarget(null);
    } catch { /* The store displays the error. */ }
    finally { setDeleting(false); }
  }

  async function create() {
    setCreating(true);
    try {
      const windows = await api.captureWorkspace();
      let number = 1;
      while (state.workspaces.some(item => item.name === t('工作区 {0}', number))) number++;
      setDraft({ isNew: true, workspace: { id: crypto.randomUUID(), name: t('工作区 {0}', number), icon: 'grid',
        description: '', color: '#7878bc', sceneId: state.activeSceneId, windows, urls: [], updatedAt: Date.now() } });
    } catch { notify(t('无法捕获当前窗口')); }
    finally { setCreating(false); }
  }

  async function restore(id: string) {
    if (restoring) return;
    setRestoring(id);
    try {
      const result = await api.restoreWorkspace(id);
      const summary = result.skipped ? t('已恢复 {0} 个窗口，{1} 个未恢复', result.restored, result.skipped) : t('已恢复 {0} 个窗口', result.restored);
      notify([summary, result.opened ? t('已打开 {0} 个网址',result.opened) : '', result.errors[0]].filter(Boolean).join(' · '));
    } catch (error) {
      notify(errorText(error, '恢复失败'));
    } finally { setRestoring(null); }
  }

  if (draft) return <WorkspaceLayoutEditor initial={draft.workspace} isNew={draft.isNew} onClose={() => setDraft(null)} />;

  return <section className="manager-library workspace-library">
    <div className="manager-library-toolbar">
      <h1>{t('工作区')}</h1>
      <button type="button" className="button primary" disabled={!isNative || creating || restoring !== null}
        onClick={() => void create()}><Plus size={16} />{creating ? t('正在捕获…') : t('创建工作区')}</button>
    </div>
    <div className="workspace-list-controls">
      <label className="workspace-list-search"><input aria-label={t('搜索工作区')} placeholder={t('搜索工作区')} value={query}
        onChange={event => setQuery(event.target.value)} /><Search size={16} aria-hidden="true" /></label>
      <label className="workspace-list-sort"><span>{t('排序依据')}</span><select value={sort} onChange={event => setSort(event.target.value)}>
        <option value="manual">{t('工作区顺序')}</option><option value="recent">{t('上次启动时间')}</option><option value="name">{t('名称')}</option>
      </select></label>
    </div>
    {results.length ? <ul className="manager-list">
      {results.map(item => <li key={item.id} className="workspace-list-item"
        onContextMenu={event => { event.preventDefault(); if (!deleting) edit(item); }}>
        <div className="workspace-list-identity">
          <strong title={item.name}>{item.name}</strong>
          <div className="workspace-list-apps">
            <div className="workspace-list-icons">
              {item.windows.map((window, index) => {
                const label = window.title || window.processName || t('窗口');
                return <span className="workspace-list-icon" key={window.handle + ':' + index} role="img" aria-label={label} title={window.folderPath || label}>
                  {window.folderPath ? <Folder size={19} fill="currentColor" strokeWidth={1.4} /> :
                    window.exePath ? <ShortcutGlyph file={window.exePath} /> : <AppWindow size={18} />}
                </span>;
              })}
            </div>
            <span className="workspace-list-count">{item.windows.length} <span>{t('个窗口')}</span></span>
          </div>
          <div className="workspace-list-history"><History size={14} aria-hidden="true" /><span>{t('上次启动时间')}</span>
            {item.lastLaunchedAt ? <time dateTime={new Date(item.lastLaunchedAt).toISOString()}>
              {new Intl.DateTimeFormat(currentLanguage(), { dateStyle: 'medium', timeStyle: 'short' }).format(item.lastLaunchedAt)}
            </time> : <span>{t('从未启动')}</span>}
          </div>
        </div>
        <div className="workspace-list-actions">
        <button type="button" className="button" disabled={!isNative || restoring !== null || deleting}
          onClick={() => void restore(item.id)}>{restoring === item.id ? t('恢复中…') : t('启动')}</button>
        <div className="workspace-list-more" onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget)) setOpenMenu(current => current === item.id ? null : current);
        }} onKeyDown={event => {
          if (event.key === 'Escape' && openMenu === item.id) {
            event.stopPropagation();
            event.currentTarget.querySelector<HTMLButtonElement>('button')?.focus();
            setOpenMenu(null);
          }
        }}>
          <button type="button" className="button" aria-label={t('工作区选项') + " " + item.name} title={t('工作区选项')} aria-expanded={openMenu === item.id} disabled={deleting}
            onClick={() => setOpenMenu(current => current === item.id ? null : item.id)}><MoreHorizontal size={17} /></button>
          {openMenu === item.id && <div className="workspace-list-menu">
            <button type="button" className="button" onClick={() => edit(item)}><Pencil size={15} />{t('编辑工作区')}</button>
            <button type="button" className="button workspace-list-delete" disabled={restoring !== null} onClick={() => {
              setOpenMenu(null);
              setDeleteTarget(item.id);
            }}><Trash2 size={15} />{t('删除工作区')}</button>
          </div>}
        </div>
        </div>
        {deleteTarget === item.id && <div className="workspace-inline-confirm workspace-list-confirm" role="group" aria-label={t('确认操作')}
          onKeyDown={event => {
            if (event.key === 'Escape' && !deleting) setDeleteTarget(null);
          }}>
          <strong>{t('删除「{0}」？', item.name)}</strong>
          <button type="button" className="button" autoFocus disabled={deleting} onClick={() => setDeleteTarget(null)}>{t('取消')}</button>
          <button type="button" className="button workspace-list-delete" disabled={deleting || restoring !== null}
            onClick={() => void deleteWorkspace(item.id)}>{t('确认删除')}</button>
        </div>}
      </li>)}
    </ul> : <p className="manager-empty">{items.length ? t('没有匹配的工作区') : t('暂无已保存的工作空间')}</p>}
  </section>;
}

export function ShortcutLibrary() {
  const { state, dispatch, isNative, notify } = useApp();
  const items = state.shelf.filter(item => item.kind === 'shortcut');
  async function start(file: string) {
    try { const error = await api.openFile(file); if (error) notify(error); }
    catch { notify(t('无法打开快捷方式')); }
  }
  return <section className="manager-library">
    <div className="manager-library-toolbar">
      <h1>{t('快捷方式')}</h1>
      <button type="button" className="button primary" disabled={!isNative}
        onClick={event => void openNear('shortcuts', event.currentTarget)}><Plus size={16} />{t('添加快捷方式')}</button>
    </div>
    {items.length ? <ul className="manager-list">
      {items.map(item => <li key={item.id} className="manager-item">
        <div className="manager-item-icon"><ShortcutGlyph file={item.path} /></div>
        <div className="manager-item-name"><strong title={item.name}>{item.name}</strong><small title={item.path}>{item.path}</small></div>
        <button type="button" className="button" onClick={() => void start(item.path)}><AppWindow size={15} />{t('打开')}</button>
        <button type="button" className="icon-button" aria-label={t('移除') + " " + item.name} title={t('移除快捷方式')}
          onClick={() => void dispatch({ type: 'shelf.remove', id: item.id }).catch(() => {})}><Trash2 size={16} /></button>
      </li>)}
    </ul> : <p className="manager-empty">{t('暂无快捷方式')}</p>}
  </section>;
}
