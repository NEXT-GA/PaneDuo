import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { ImagePlus, X } from 'lucide-react';
import { extractPalette, hexColor, makePaletteDraft, type PaletteDraft } from '../core/image-palette';
import { t } from '../core/i18n';
import { useApp } from '../store';
import { api } from '../bridge';
import { PaletteExportButton } from './PaletteExportButton';

export type PaletteImage = File | string;
const imageExtension = /\.(avif|bmp|gif|ico|jpe?g|png|webp)$/i;

export function droppedPaletteImage(files: FileList) {
  return Array.from(files).find(file => file.type.startsWith('image/') || imageExtension.test(file.name));
}

export function useNativePaletteDrop(ref: RefObject<HTMLElement | null>, receive: (image?: string) => void) {
  useEffect(() => {
    const element = ref.current;
    const drop = (event: Event) => {
      const paths = (event as CustomEvent<string[]>).detail;
      receive(paths.find(path => imageExtension.test(path)));
    };
    element?.addEventListener('paneduo-palette-drop', drop);
    return () => element?.removeEventListener('paneduo-palette-drop', drop);
  }, [receive, ref]);
}

export function ImagePalette() {
  const { dispatch, isNative } = useApp();
  const panel = useRef<HTMLElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const request = useRef(0);
  const [image, setImage] = useState<PaletteDraft>();
  const [count, setCount] = useState(6);
  const [extra, setExtra] = useState<string[]>([]);
  const [excluded, setExcluded] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [choosing, setChoosing] = useState(false);
  const [saving, setSaving] = useState(false);
  const auto = useMemo(() => image ? extractPalette(image.mosaic.cells, count) : [], [image, count]);
  const colors = [...new Set([...auto, ...extra])].filter(hex => !excluded.includes(hex));

  function replaceImage(draft: PaletteDraft) {
    setImage(draft);
    setExtra([]);
    setExcluded([]);
    setError('');
    setLoading(false);
  }

  function close() { void api.closeSurface().catch(() => {}); }

  useEffect(() => {
    const token = ++request.current;
    panel.current?.focus({ preventScroll: true });
    const unsubscribe = api.onImagePaletteDraft(draft => {
      request.current++;
      replaceImage(draft);
    });
    void api.imagePaletteDraft().then(draft => {
      if (request.current !== token) return;
      if (draft) replaceImage(draft);
      else setLoading(false);
    }).catch(() => {
      if (request.current !== token) return;
      setError(t('无法读取图片，请换一张 32 MB 以内的图片。'));
      setLoading(false);
    });
    return () => { request.current++; unsubscribe(); };
  }, []);

  async function load(source: PaletteImage) {
    const token = ++request.current;
    setLoading(true);
    setError('');
    try {
      const file = typeof source === 'string' ? await api.readPaletteImage(source) : source;
      if (token !== request.current) return;
      const draft = await makePaletteDraft(file);
      if (token !== request.current) return;
      replaceImage(draft);
    } catch {
      if (token === request.current) setError(t('无法读取图片，请换一张 32 MB 以内的图片。'));
    } finally {
      if (token === request.current) setLoading(false);
    }
  }

  useNativePaletteDrop(panel, path => {
    if (saving) return;
    if (path) void load(path);
    else setError(t('请拖入图片文件'));
  });

  async function save() {
    setSaving(true);
    setError('');
    try {
      await dispatch({ type: 'palette.add', palette: { id: crypto.randomUUID(), name: image?.name || t('图片色卡'), colors } });
      close();
    } catch {
      setError(t('保存色卡失败，请重试'));
      setSaving(false);
    }
  }

  async function choose() {
    if (!isNative) { input.current?.click(); return; }
    setChoosing(true);
    try {
      const file = await api.choosePaletteImage();
      if (file && panel.current) await load(file);
    } catch { setError(t('无法读取图片，请换一张 32 MB 以内的图片。')); }
    finally { setChoosing(false); }
  }

  return <section ref={panel} data-palette-drop className="desk-widget image-palette-panel" role="dialog" tabIndex={-1} aria-labelledby="image-palette-title"
    onKeyDown={event => {
      if (event.key === 'Escape' && !event.currentTarget.querySelector(':popover-open')) {
        event.stopPropagation();
        close();
      }
    }}
    onDragOver={event => event.preventDefault()}
    onDrop={event => {
      event.preventDefault();
      if (saving) return;
      const file = droppedPaletteImage(event.dataTransfer.files);
      if (file) void load(file);
      else if (event.dataTransfer.files.length) setError(t('请拖入图片文件'));
    }}
    onPaste={event => {
      const file = Array.from(event.clipboardData.files).find(item => item.type.startsWith('image/'));
      if (file && !saving) { event.preventDefault(); void load(file); }
    }}>
    <header className="drag-region"><strong id="image-palette-title">{t('图片取色')}</strong>
      <button className="icon-button" type="button" aria-label={t('关闭')} onClick={close}><X size={16} /></button>
    </header>
    <div className="image-palette-body">
      <input ref={input} type="file" accept="image/*" hidden onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) void load(file);
      }} />
      <div className="image-palette-tools">
        <button type="button" className="button" disabled={saving || choosing} onClick={() => void choose()}><ImagePlus size={15} />{t('选择图片')}</button>
        {image && <label>{t('提取色数')} <select value={count} onChange={event => {
          setCount(Number(event.target.value));
          setExcluded([]);
        }}>{[4, 6, 8, 12].map(value => <option key={value}>{value}</option>)}</select></label>}
      </div>
      {loading && <p role="status">{t('正在读取图片…')}</p>}
      {error && <p role="alert">{error}</p>}
      {!image && !loading && <p>{t('拖入图片或粘贴截图')}</p>}
      {image && <>
        <p>{t('点击马赛克色块补选颜色')}</p>
        <div className="image-palette-result">
        <div className="image-palette-mosaic" style={{
          aspectRatio: image.mosaic.columns / image.mosaic.rows,
          width: `min(100%, ${170 * image.mosaic.columns / image.mosaic.rows}px)`,
          gridTemplateColumns: `repeat(${image.mosaic.columns}, minmax(0, 1fr))`,
          gridTemplateRows: `repeat(${image.mosaic.rows}, minmax(0, 1fr))`,
        }}>
          {image.mosaic.cells.map((rgb, index) => {
            if (!rgb) return <span key={index} />;
            const hex = hexColor(rgb);
            return <button key={index} type="button" style={{ backgroundColor: hex }} title={hex}
              aria-label={t('添加颜色') + ' ' + hex} disabled={extra.length >= 12 && !auto.includes(hex) && !extra.includes(hex)}
              onClick={() => {
                setExcluded(items => items.filter(item => item !== hex));
                if (!auto.includes(hex) && !extra.includes(hex)) setExtra(items => [...items, hex]);
              }} />;
          })}
        </div>
        <div className="image-palette-swatches">
          {colors.map(hex => <button className="button" type="button" key={hex}
            title={t('移除') + ' ' + hex} aria-label={t('移除') + ' ' + hex} onClick={() => {
              setExtra(items => items.filter(item => item !== hex));
              if (auto.includes(hex)) setExcluded(items => [...items, hex]);
            }}><i style={{ backgroundColor: hex }} />{hex}<X size={12} /></button>)}
        </div>
        </div>
      </>}
    </div>
    <footer>
      <PaletteExportButton colors={colors} name={image?.name} label={t('导出色卡')} disabled={loading || choosing || saving} />
      <button type="button" className="button primary" disabled={!colors.length || loading || choosing || saving}
        onClick={() => void save()}>{t('保存色卡')}</button>
    </footer>
  </section>;
}
