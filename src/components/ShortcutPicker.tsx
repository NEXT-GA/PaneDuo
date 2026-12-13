import { t } from '../core/i18n';
import { useEffect, useRef, useState } from 'react';
import { AppWindow, Check, File, FolderOpen, Plus, Search, X } from 'lucide-react';
import { api } from '../bridge';
import { useApp } from '../store';

type Tab = 'app' | 'file' | 'folder';
type Result = { name: string; path: string };
const collator = new Intl.Collator('zh-u-co-pinyin');
const boundaries = [...'阿八嚓哒妸发旮哈击喀垃妈拿噢妑七呥仨他挖夕丫匝'];
const initials = 'abcdefghjklmnopqrstwxyz';
function searchKey(name: string) {
  return [...name.toLowerCase()].map(char => {
    if (!/\p{Script=Han}/u.test(char)) return char;
    let index = boundaries.length - 1;
    while (index > 0 && collator.compare(char, boundaries[index]) < 0) index--;
    return initials[index];
  }).join('');
}

export function ShortcutGlyph({ file }: { file: string }) {
  const [icon, setIcon] = useState('');
  const marker = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let active = true;
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      void api.shortcutIcon(file).then(value => { if (active) setIcon(value); }).catch(() => {});
    });
    if (marker.current) observer.observe(marker.current);
    return () => { active = false; observer.disconnect(); };
  }, [file]);
  return <span className="shortcut-glyph" ref={marker}>{icon ? <img src={icon} alt="" /> : <AppWindow size={16} />}</span>;
}

export function ShortcutPicker() {
  const { state, dispatch, notify } = useApp();
  const [tab, setTab] = useState<Tab>('app');
  const [query, setQuery] = useState('');
  const [apps, setApps] = useState<Result[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [limit, setLimit] = useState(120);
  const saved = state.shelf.filter(item => item.kind === 'shortcut');
  const savedPaths = new Set(saved.map(item => item.path.toLowerCase()));
  useEffect(() => { void api.applications().then(setApps).catch(() => setFailed(true)); }, []);
  const term = query.trim().toLowerCase();
  const results = (apps ?? []).filter(item => !term || item.name.toLowerCase().includes(term) || searchKey(item.name).includes(term));
  async function choose() {
    if (choosing) return;
    setChoosing(true);
    try {
      const entries = await api.chooseFiles(tab);
      if (entries.length) await dispatch({ type: 'shelf.add', items: entries });
    } catch { notify(t('无法添加快捷方式')); }
    finally { setChoosing(false); }
  }
  return <section className="desk-widget shortcut-picker" onKeyDown={event => { if (event.key === 'Escape') void api.closeSurface(); }}>
    <header className="desk-widget-bar drag-region">
      <strong>{t('添加到快捷栏')}</strong><small>{t('已添加 {0} 项', saved.length)}</small>
      <button className="icon-button" aria-label={t('关闭')} onClick={() => void api.closeSurface()}><X size={16} /></button>
    </header>
    <div className="picker-tabs" aria-label={t('快捷方式类型')}>
      {([['app', t('程序'), AppWindow], ['file', t('文件'), File], ['folder', t('文件夹'), FolderOpen]] as const).map(([key, text, Icon]) =>
        <button className="button" key={key} aria-pressed={tab === key} onClick={() => setTab(key)}><Icon size={14} />{text}</button>)}
    </div>
    {tab === 'app' ? <>
      <label className="picker-search"><Search size={15} /><input autoFocus aria-label={t('搜索程序')} placeholder={t('搜索程序或拼音首字母')}
        value={query} onChange={event => { setQuery(event.target.value); setLimit(120); }} /></label>
      <div className="picker-results">
        {results.slice(0, limit).map(item => {
          const added = savedPaths.has(item.path.toLowerCase());
          return <button key={item.path} className="picker-result" disabled={added} title={item.name}
            aria-label={(added ? t('已添加') + " " : t('添加') + " ") + item.name} onClick={() => void dispatch({ type: 'shelf.add', items: [
              { ...item, id: crypto.randomUUID(), kind: 'shortcut', addedAt: Date.now(), size: 0 },
            ] })}><ShortcutGlyph file={item.path} /><span>{item.name}</span>{added ? <Check size={15} /> : <Plus size={15} />}</button>;
        })}
        {!results.length && <p>{failed ? t('无法读取程序列表') : apps ? t('没有找到程序') : t('正在读取程序…')}</p>}
        {results.length > limit && <button type="button" className="picker-more" onClick={() => setLimit(current => current + 120)}>{t('显示更多')}</button>}
      </div>
    </> : <div className="picker-results picker-empty"><p>{tab === 'file' ? t('选择要固定到快捷栏的文件') : t('选择要固定到快捷栏的文件夹')}</p></div>}
    <footer><button className="button" disabled={choosing} onClick={() => void choose()}>
      {tab === 'folder' ? <FolderOpen size={15} /> : <File size={15} />}
      {tab === 'app' ? t('从电脑选择程序') : tab === 'file' ? t('从电脑选择文件') : t('从电脑选择文件夹')}
    </button></footer>
  </section>;
}
