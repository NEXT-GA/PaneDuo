import { t } from '../core/i18n';
import { useRef, useState } from 'react';
import { Copy, Pipette, Trash2 } from 'lucide-react';
import { api } from '../bridge';
import { formatColor } from '../core/colors';
import { useApp } from '../store';
import { droppedPaletteImage, useNativePaletteDrop, type PaletteImage } from './ImagePalette';
import { ColorComparison } from './ColorComparison';
import { makePaletteDraft } from '../core/image-palette';
import { PaletteExportButton } from './PaletteExportButton';

const detailFormats = ['HEX', 'RGB', 'HSL'] as const;

export function ColorPicker({ moving }: { moving?: 'source' | 'target' }) {
  const { state, isNative, notify, dispatch } = useApp();
  const [picking, setPicking] = useState(false);
  const [selected, setSelected] = useState<string>();
  const [readingImage, setReadingImage] = useState(false);
  const [draggingImage, setDraggingImage] = useState(false);
  const paletteArea = useRef<HTMLDivElement>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const current = selected && (state.colors.includes(selected) || state.palettes.some(palette => palette.colors.includes(selected)))
    ? selected : state.colors[0];

  async function receiveImage(image?: PaletteImage) {
    setDraggingImage(false);
    if (confirmClear || picking || readingImage || !paletteArea.current) return;
    if (!image) { notify(t('请拖入图片文件')); return; }
    setReadingImage(true);
    let draft;
    try {
      const file = typeof image === 'string' ? await api.readPaletteImage(image) : image;
      draft = await makePaletteDraft(file);
    } catch {
      notify(t('无法读取图片，请换一张 32 MB 以内的图片。'));
      setReadingImage(false);
      return;
    }
    try {
      const rect = paletteArea.current?.getBoundingClientRect();
      if (rect) await api.openImagePalette(draft, { x: rect.x, y: rect.y, width: rect.width, height: rect.height });
    } catch { notify(t('无法打开图片取色窗口')); }
    finally { setReadingImage(false); }
  }
  useNativePaletteDrop(paletteArea, receiveImage);

  async function pick() {
    if (picking) return;
    setPicking(true);
    try {
      const hex = await api.pickColor();
      if (hex) setSelected(hex);
    } catch { notify(t('无法取色，请重试')); }
    finally { setPicking(false); }
  }

  async function clearColors() {
    setClearing(true);
    try {
      await dispatch({ type: 'color.clear' });
      setSelected(undefined);
      setConfirmClear(false);
    } catch { /* The store reports save errors. */ }
    finally { setClearing(false); }
  }

  return <section className="desk-widget screen-color-widget" data-widget="colors" data-widget-moving={moving}>
    <header className="desk-widget-bar"><strong>{t('颜色选择器')}</strong></header>
    <div className="color-picker-toolbar">
      <button type="button" className="button color-picker-trigger" aria-label={t('屏幕取色')} aria-busy={picking}
        onClick={() => void pick()} disabled={!isNative || picking || confirmClear}>
        <Pipette size={15} />{picking ? t('取色中…') : t('取色')}
      </button>
      <div className="color-history" aria-label={t('色块历史')}>
        {state.colors.map(hex => <button key={hex} type="button" className="color-history-dot"
          style={{ backgroundColor: hex }} title={hex} aria-label={hex} aria-pressed={current === hex}
          onClick={() => setSelected(hex)} onFocus={event => event.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' })}
          onContextMenu={event => { event.preventDefault(); setSelected(hex); void api.colorMenu(hex).catch(() => {}); }} />)}
      </div>
      <div className="color-picker-actions">
        <PaletteExportButton colors={state.colors} label={t('导出色块历史')} disabled={confirmClear} />
        <button type="button" className="icon-button color-picker-tool" aria-label={t('清空所有颜色')} title={t('清空所有颜色')}
          aria-expanded={confirmClear} disabled={picking || clearing || (!state.colors.length && !state.palettes.length)}
          onClick={() => setConfirmClear(open => !open)}><Trash2 size={16} /></button>
      </div>
    </div>
    <div ref={paletteArea} className="desk-widget-body color-picker-content" data-palette-drop data-drag={draggingImage}
      onDragOver={event => {
        if (!event.dataTransfer.types.includes('Files') || confirmClear || picking) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
        setDraggingImage(true);
      }} onDragLeave={event => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDraggingImage(false);
      }} onDrop={event => {
        if (!event.dataTransfer.files.length) return;
        event.preventDefault();
        receiveImage(droppedPaletteImage(event.dataTransfer.files));
      }}>
    {confirmClear && <div className="color-clear-confirm">
      <p>{t('清空取色历史和图片色卡？')}</p>
      <button className="button" type="button" disabled={clearing} onClick={() => setConfirmClear(false)}>{t('取消')}</button>
      <button className="button danger" type="button" disabled={clearing} onClick={() => void clearColors()}>{t('确认清空')}</button>
    </div>}
    {current && <div className="color-picker-details">
      <ColorComparison key={current} original={current} />
      <div className="color-picker-values">
        {detailFormats.map(format => {
          const value = formatColor(current, format);
          return <button key={format} type="button" className="color-picker-value" title={value}
            aria-label={format + ' ' + value} onClick={() => void api.copyColor(current, format).catch(() => notify(t('无法复制颜色')))}>
            <span>{format}</span><code>{value}</code><Copy size={14} />
          </button>;
        })}
      </div>
    </div>}
    {!confirmClear && <div className="palette-drop-hint" role="status">
      {t(readingImage ? '正在读取图片…' : '拖入图片提取色卡')}
    </div>}
    {state.palettes.map(palette => <div className="saved-palette-row" key={palette.id}><details className="saved-image-palette">
      <summary onContextMenu={event => {
        event.preventDefault();
        void api.paletteMenu(palette.id).catch(() => {});
      }}><span title={palette.name}>{palette.name || t('图片色卡')}</span>
        <span className="saved-palette-preview" aria-hidden="true">{palette.colors.slice(0, 12).map(hex => <i key={hex} style={{ backgroundColor: hex }} />)}</span>
      </summary>
      <div className="image-palette-swatches">
        {palette.colors.map(hex => <button type="button" className="button" key={hex} title={hex}
          onClick={() => setSelected(hex)} onContextMenu={event => {
            event.preventDefault();
            setSelected(hex);
            void api.colorMenu(hex, palette.id).catch(() => {});
          }}><i style={{ backgroundColor: hex }} />{hex}</button>)}
      </div>
    </details><PaletteExportButton colors={palette.colors} name={palette.name} label={t('导出色卡')} disabled={confirmClear} /></div>)}
    </div>
  </section>;
}
