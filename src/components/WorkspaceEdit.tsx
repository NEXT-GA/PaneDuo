import { t } from '../core/i18n';
import { useState } from 'react';
import { BookOpen, Briefcase, Code2, FolderOpen, LayoutGrid, Monitor, Palette, Star, X } from 'lucide-react';
import { api } from '../bridge';
import { useApp } from '../store';
import { workspaceIcons, type WorkspaceIcon } from '../core/types';

const icons = { grid: LayoutGrid, work: Briefcase, code: Code2, design: Palette, monitor: Monitor, folder: FolderOpen, book: BookOpen, star: Star };
const iconLabels = { grid:'布局', work:'工作', code:'代码', design:'设计', monitor:'显示器', folder:'文件夹', book:'书本', star:'星标' };

export function WorkspaceGlyph({ icon }: { icon?: WorkspaceIcon }) {
  const Icon = icons[icon ?? 'grid'];
  return <Icon size={16} />;
}

export function WorkspaceEdit({ id }: { id: string }) {
  const { state } = useApp();
  const item = state.workspaces.find(workspace => workspace.id === id);
  if (!item) return <section className="desk-widget"><header className="desk-widget-bar"><strong>{t('未找到工作区')}</strong>
    <button className="icon-button" aria-label={t('关闭')} onClick={() => void api.closeSurface()}><X size={16} /></button></header></section>;
  return <Editor key={id} id={id} originalName={item.name} originalIcon={item.icon ?? 'grid'} />;
}

function Editor({ id, originalName, originalIcon }: {
  id: string; originalName: string; originalIcon: WorkspaceIcon;
}) {
  const { dispatch, notify } = useApp();
  const [name, setName] = useState(originalName);
  const [icon, setIcon] = useState(originalIcon);
  const [confirming, setConfirming] = useState<'delete' | 'overwrite' | null>(null);
  const [busy, setBusy] = useState(false);
  async function confirmChange() {
    if (busy) return;
    setBusy(true);
    try {
      if (confirming === 'delete') {
        await dispatch({ type: 'workspace.delete', id });
      } else {
        const windows = await api.captureWorkspace();
        if (!windows.length) { notify(t('没有可保存的窗口')); return; }
        const latest = await api.getState();
        if (!latest.workspaces.some(item => item.id === id)) { notify(t('此工作区已删除')); return; }
        await dispatch({ type: 'workspace.update', id, changes: { windows } });
        setConfirming(null);
        notify(t('已覆盖保存当前布局'));
        return;
      }
      await api.closeSurface();
    } catch { notify(confirming === 'delete' ? t('删除失败，请重试') : t('覆盖保存失败，请重试')); }
    finally { setBusy(false); }
  }
  return <section className="desk-widget workspace-editor">
    <header className="desk-widget-bar drag-region"><strong>{confirming === 'overwrite' ? t('覆盖工作区布局') : confirming === 'delete' ? t('删除工作区') : t('编辑工作区')}</strong>
      <button className="icon-button" aria-label={t('关闭')} onClick={() => void api.closeSurface()}><X size={16} /></button></header>
    {confirming ? <div className="desk-widget-body workspace-confirm">
      <strong title={originalName}>「{originalName}」</strong>
      {confirming === 'overwrite' && <p>{t('用当前窗口布局替换已保存的布局。')}</p>}
      <div className="dock-form-actions">
        <button className="button" disabled={busy} onClick={() => setConfirming(null)}>{t('取消')}</button>
        <button className={confirming === 'delete' ? 'button danger' : 'button primary'} disabled={busy} onClick={() => void confirmChange()}>
          {busy ? t('处理中…') : confirming === 'delete' ? t('确认删除') : t('确认覆盖')}
        </button>
      </div>
    </div> : <form className="workspace-edit-form" onSubmit={async event => {
      event.preventDefault();
      if (!name.trim()) return;
      await dispatch({ type: 'workspace.update', id, changes: { name: name.trim(), icon } });
      await api.closeSurface();
    }}>
      <div className="desk-widget-body workspace-edit-fields">
      <label>{t('名称')}<input aria-label={t('工作区名称')} value={name} maxLength={50} onChange={event => setName(event.target.value)} /></label>
      <div className="workspace-icon-label">{t('图标')}</div>
      <div className="workspace-icons">
        {workspaceIcons.map(key => <button type="button" className="button" key={key}
          aria-label={t(iconLabels[key])} title={t(iconLabels[key])} aria-pressed={icon === key} onClick={() => setIcon(key)}>
          <WorkspaceGlyph icon={key} />
        </button>)}
      </div>
      <button className="button" type="button" onClick={() => setConfirming('overwrite')}>{t('覆盖保存当前布局')}</button>
      </div>
      <footer className="desk-widget-body dock-form-actions workspace-edit-footer"><button className="button danger workspace-delete" type="button" onClick={() => setConfirming('delete')}>{t('删除')}</button><button className="button" type="button" onClick={() => void api.closeSurface()}>{t('取消')}</button>
        <button className="button primary" disabled={!name.trim()}>{t('保存')}</button></footer>
    </form>}
  </section>;
}
