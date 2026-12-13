import { useState } from 'react';
import { Pencil, Plus, X } from 'lucide-react';
import { t } from '../core/i18n';
import { snapPresets, type SnapChoice, type SnapLayout, type SnapLayoutPane, type SnapRect } from '../core/snap';
import './snap-layouts.css';

const fullZone: SnapRect = [0, 0, 100, 100];
const zoneStyle = ([l, t, r, b]: SnapRect) => ({ left: l + '%', top: t + '%', width: (r - l) + '%', height: (b - t) + '%' });

export function SnapLayoutLibrary({ aspect, customAspect, selection, layouts, choose, openEditor, remove }: {
  aspect: number; selection: SnapChoice; layouts: SnapLayout[]; choose: (value: SnapChoice) => void;
  customAspect: (layout: SnapLayout) => number;
  openEditor: (layout: SnapLayout) => Promise<void>; remove: (id: string) => Promise<void>;
}) {
  const [opening, setOpening] = useState(false);
  async function edit(layout: SnapLayout) {
    if (opening) return;
    setOpening(true);
    try { await openEditor(layout); }
    finally { setOpening(false); }
  }
  const create = (name: string, zones: SnapRect[]) => void edit({ id: crypto.randomUUID(), name, zones }).catch(() => {});
  const templates = (['wide', 'columns', 'tall', 'rows'] as const).map(key => [key, snapPresets[key]] as const);
  if (aspect < 1) templates.sort(([a], [b]) => +['tall', 'rows'].includes(b) - +['tall', 'rows'].includes(a));
  const cards = (items: { name: string; panes: SnapLayoutPane[]; value: SnapChoice; edit: () => void; remove?: () => void }[]) =>
    <div className="snap-library">{items.map(item => <div className="snap-library-card" key={item.value}>
      <button type="button" className="snap-library-choice" aria-pressed={item.value === selection} onClick={() => choose(item.value)}>
        <span className="snap-mini-group" aria-hidden="true">
          {item.panes.map((pane, index) => {
            const ratio = pane.previewAspect ?? aspect;
            return <span className="snap-mini-slot" key={index}>
              <span className="snap-mini" style={{ aspectRatio: ratio, width: `min(100cqw, ${76 * ratio}px)` }}>
                {pane.zones.map((rect, index) => <i key={index} style={zoneStyle(rect)} />)}
              </span>
            </span>;
          })}
        </span>
        <span>{item.name}</span>
      </button>
      <div className="snap-library-tools">
        <button type="button" className="button" disabled={opening} title={t('编辑布局')} aria-label={t('编辑布局')} onClick={item.edit}><Pencil size={15} /></button>
        {item.remove && <button type="button" className="button" title={t('删除布局')} aria-label={t('删除布局')} onClick={item.remove}><X size={15} /></button>}
      </div>
    </div>)}</div>;
  return <>
    <h3>{t('布局模板')}</h3>
    {cards(templates.map(([value, preset]) => ({ value, name: t(preset.label), panes: [{ zones: preset.zones as SnapRect[], previewAspect: aspect }],
      edit: () => create(t(preset.label), preset.zones as SnapRect[]) })))}
    <div className="snap-library-heading"><h3>{t('自定义布局')}</h3>
      <button type="button" className="button prefs-action" disabled={opening} onClick={() => create(t('自定义布局'), [fullZone])}><Plus size={16} />{t('新建布局')}</button>
    </div>
    {cards(layouts.map(layout => ({ value: `layout:${layout.id}`, name: layout.name,
      panes: layout.displays ? Object.values(layout.displays) : [{ zones: layout.zones, previewAspect: customAspect(layout) }],
      edit: () => void edit(layout).catch(() => {}), remove: () => void remove(layout.id).catch(() => {}) })))}
  </>;
}
