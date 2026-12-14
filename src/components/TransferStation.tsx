import { currentLanguage, errorText, t } from '../core/i18n';
import { useEffect, useRef, useState, type DragEvent } from 'react';
import { Clipboard, Copy, Download, File, FolderOpen, FolderPlus, Grid2X2, Inbox, List, Images, Pin, Trash2 } from 'lucide-react';
import { api, type TransferItem } from '../bridge';
import { useApp } from '../store';

const isImage = (item: TransferItem) => item.kind === 'image' ||
  (item.kind === 'file' && /\.(png|jpe?g|gif|bmp|tiff?)$/i.test(item.value));

function encodeImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result).split(',', 2)[1]);
    reader.readAsDataURL(file);
  });
}

export function TransferStation({ enabled = true }: { enabled?: boolean }) {
  const { isNative, notify } = useApp();
  const [items, setItems] = useState<TransferItem[]>([]);
  const [layout, setLayout] = useState(() => localStorage.getItem('museq.transfer-layout') === 'list' ? 'list' : 'grid');
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const imageIds = items.filter(isImage).map(item => item.id);
  async function exportImages() {
    setExporting(true);
    try {
      const result = await api.exportTransferImages();
      if (!result) return;
      notify(result.failed
        ? t('已导出 {0} 张图片，{1} 张未能导出', result.exported, result.failed)
        : t('已导出 {0} 张图片', result.exported));
    } catch (error) {
      notify(errorText(error, '无法导出中转站图片'));
    } finally { setExporting(false); }
  }
  async function pinImage(id: string) {
    try { await api.pinTransfer(id); }
    catch (error) {
      notify(error instanceof Error && error.message.includes('TRANSFER_PIN_TOO_LARGE')
        ? t('图片太大，无法贴到桌面') : t('无法打开桌面贴图'));
    }
  }
  async function importReferences(ids: string[]) {
    if (importing) return;
    setImporting(true);
    try {
      const result = await api.photoshopReferences(ids, t('参考图'));
      notify(result.openedAsDocument ? t('已在 Photoshop 打开分层参考板，共 {0} 个图层', result.count)
        : t('已将 {0} 张图片作为独立图层导入 Photoshop', result.count));
    } catch (error) {
      const detail = error instanceof Error ? error.message : '';
      notify(detail.includes('PHOTOSHOP_UNAVAILABLE') ? t('无法连接 Photoshop') :
        detail.includes('TOO_MANY_REFERENCE_IMAGES') ? t('每次最多导入 64 张参考图') :
        detail.includes('REFERENCE_CANVAS_TOO_LARGE') ? t('参考板画布过大，请分批导入以保留原图尺寸') :
        detail.includes('PHOTOSHOP_IMPORT_TIMEOUT') ? t('Photoshop 未及时响应，请检查是否有打开的对话框后重试') :
        errorText(error, '无法导入 Photoshop 参考图'));
    } finally { setImporting(false); }
  }
  const changing = useRef(false);
  const station = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = station.current;
    const receiveNativeDrop = (event: Event) => {
      const input = (event as CustomEvent<{ paths: string[]; text?: string }>).detail;
      setDragging(false);
      void change(() => api.addTransfers(input));
    };
    element?.addEventListener('paneduo-transfer-drop', receiveNativeDrop);
    return () => element?.removeEventListener('paneduo-transfer-drop', receiveNativeDrop);
  });

  const dirty = useRef(true);
  const visiblePanel = useRef(enabled);
  useEffect(() => { visiblePanel.current = enabled; }, [enabled]);
  const [revision, setRevision] = useState(0);
  useEffect(() => api.onTransfers(() => {
    dirty.current = true;
    if (visiblePanel.current) setRevision(v => v + 1);
  }), []);
  useEffect(() => {
    if (!enabled || busy || !dirty.current) return;
    let active = true;
    void api.listTransfers().then(value => {
      if (active && !changing.current) {
        dirty.current = false;
        setItems(value);
      }
    }).catch(() => { if (active) notify(t('无法读取中转站')); });
    return () => { active = false; };
  }, [notify, enabled, busy, revision]);

  async function change(action: () => Promise<TransferItem[]>) {
    if (changing.current || !isNative) return;
    changing.current = true;
    setBusy(true);
    try { setItems(await action()); setConfirmClear(false); }
    catch (error) {
      notify(errorText(error, '中转站操作失败'));
    } finally { changing.current = false; setBusy(false); }
  }

  function receive(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    if (event.dataTransfer.types.includes('application/x-museq-transfer')) return;
    const files = Array.from(event.dataTransfer.files);
    const url = event.dataTransfer.getData('text/uri-list').split(/\r?\n/).find(line => line.trim() && !line.startsWith('#'));
    const text = url ?? event.dataTransfer.getData('text/plain');
    const paths = files.map(file => api.pathForDroppedFile(file)).filter(Boolean);
    const inMemoryImage = files.find(file => /^image\//.test(file.type));
    void change(async () => {
      if (paths.length) return api.addTransfers({ paths });
      if (inMemoryImage) {
        if (inMemoryImage.size > 24 * 1024 * 1024) throw new Error(t('图片超过 24 MB'));
        return api.addTransfers({ imageBase64: await encodeImage(inMemoryImage) });
      }
      return api.addTransfers({ text });
    });
  }

  function copy(item: TransferItem) {
    void api.copyTransfer(item.id).then(() => notify(t('已复制到剪贴板'))).catch(() => notify(t('无法复制中转内容')));
  }

  return <div ref={station} className="transfer-station" tabIndex={0} aria-label={t('中转站')}
    data-drag={dragging} onDragOver={event => {
      if (!isNative || event.dataTransfer.types.includes('application/x-museq-transfer')) return;
      event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; setDragging(true);
    }} onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false); }}
    onDrop={receive} onPaste={event => { event.preventDefault(); void change(api.pasteTransfers); }}>
    <div className="transfer-toolbar">
      <span aria-label={t('已暂存 {0} 项', items.length)}>{items.length}</span>
      <div>
        <button type="button" aria-label={t('粘贴')} title={t('粘贴')} className="icon-button" disabled={busy || !isNative}
          onClick={() => void change(api.pasteTransfers)}><Clipboard size={16} /></button>
        <button type="button" aria-label={t('添加文件')} title={t('添加文件')} className="icon-button" disabled={busy || !isNative}
          onClick={() => void change(async () => {
            const files = await api.chooseFiles('file');
            return api.addTransfers({ paths: files.map(file => file.path) });
          })}><FolderPlus size={16} /></button>
        <button type="button" className="icon-button" aria-label={t('将全部图片导入 Photoshop 参考图层')}
          title={t('将全部图片导入 Photoshop 参考图层')} disabled={!isNative || busy || importing || confirmClear || imageIds.length === 0}
          onClick={() => void importReferences(imageIds)}><Images size={16} /></button>
        <button type="button" className="icon-button" aria-label={t('导出全部图片')} title={t('导出全部图片')}
          disabled={!isNative || busy || exporting || confirmClear || !imageIds.length}
          onClick={() => void exportImages()}><Download size={16} /></button>
        <button type="button" className="icon-button" aria-label={layout === 'grid' ? t('列表视图') : t('网格视图')} title={layout === 'grid' ? t('列表视图') : t('网格视图')}
          onClick={() => { const next = layout === 'grid' ? 'list' : 'grid'; setLayout(next); localStorage.setItem('museq.transfer-layout', next); }}>
          {layout === 'grid' ? <List size={16} /> : <Grid2X2 size={16} />}
        </button>
        <button type="button" className="icon-button" aria-label={t('清空中转站')} title={t('清空中转站')}
          aria-expanded={confirmClear} disabled={!isNative || busy || importing || exporting || !items.length}
          onClick={() => setConfirmClear(open => !open)}><Trash2 size={16} /></button>
      </div>
    </div>
    {confirmClear && <div className="transfer-clear-confirm">
      <p>{t('清空中转站里的全部内容？原始文件会保留。')}</p>
      <button className="button" type="button" disabled={busy} onClick={() => setConfirmClear(false)}>{t('取消')}</button>
      <button className="button danger" type="button" disabled={busy || importing}
        onClick={() => void change(api.clearTransfers)}>{t('确认清空')}</button>
    </div>}
    {items.length ? <div className={'transfer-items ' + layout}>
      {items.map(item => <TransferCard key={item.id} item={item} enabled={enabled} copy={() => copy(item)}
        remove={exporting ? undefined : () => void change(() => api.removeTransfer(item.id))}
        pin={isNative && isImage(item) ? () => void pinImage(item.id) : undefined}
        importImage={!importing && isImage(item) ? () => void importReferences([item.id]) : undefined} />)}
    </div> : <div className="transfer-empty"><Inbox size={22} /><span>{t('拖入文件、图片或文字')}</span></div>}
  </div>;
}

function TransferCard({ item, copy, remove, pin, importImage, enabled }: { item: TransferItem; copy: () => void; remove?: () => void; pin?: () => void; importImage?: () => void; enabled: boolean }) {
  const { isNative, notify } = useApp();
  const fileDrag = isNative && item.kind !== 'text';
  const pressed = useRef<{ id: number; x: number; y: number } | undefined>(undefined);
  const dragged = useRef(false);
  const title = item.kind === 'image' ? t('图片 {0}', new Date(item.addedAt).toLocaleTimeString(currentLanguage(), { hour12: false })) : item.title;
  const [preview, setPreview] = useState('');
  const element = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!enabled || preview || !isImage(item) || !element.current) return;
    let active = true;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      void api.transferPreview(item.id).then(value => { if (active) setPreview(value); }).catch(() => {});
    });
    observer.observe(element.current);
    return () => { active = false; observer.disconnect(); };
  }, [item.id, item.kind, item.value, enabled, preview]);

  return <div className="transfer-card" ref={element} data-context-row>
    <button className="transfer-entry" data-context-action={item.kind === 'text' ? undefined : t('打开')} aria-label={title} title={item.kind === 'file' ? item.value : title}
      data-file-drag={fileDrag || undefined} draggable={item.kind === 'text'} onDragStart={event => {
        if (item.kind !== 'text') return;
        event.dataTransfer.setData('text/plain', item.value);
        event.dataTransfer.setData('application/x-museq-transfer', item.id);
      }}
      onPointerDown={event => {
        if (!fileDrag || event.button !== 0 || event.pointerType !== 'mouse') return;
        dragged.current = false;
        pressed.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onLostPointerCapture={() => { pressed.current = undefined; }}
      onPointerMove={event => {
        const origin = pressed.current;
        if (!origin || origin.id !== event.pointerId || !(event.buttons & 1)
          || Math.hypot(event.clientX - origin.x, event.clientY - origin.y) < 5) return;
        pressed.current = undefined;
        dragged.current = true;
        event.currentTarget.releasePointerCapture(event.pointerId);
        void api.dragTransfer(item.id).catch(() => notify(t('无法拖出中转文件')));
      }}
      onClick={event => {
        if (event.detail && dragged.current) return;
        if (item.kind === 'text') { copy(); return; }
        void api.openTransfer(item.id).then(error => { if (error) notify(t('无法打开中转文件')); }).catch(() => notify(t('无法打开中转文件')));
      }}>
      <span className="transfer-preview">{preview ? <img src={preview} alt="" draggable={false} /> :
        item.kind === 'text' ? <span>{item.value}</span> : <File size={20} />}</span>
      <span className="transfer-title">{title}</span>
    </button>
    <div className="transfer-actions" data-context-actions>
      {pin && <button className="icon-button transfer-pin-button" type="button" aria-label={t('贴到桌面')}
        title={t('贴到桌面')} onClick={pin}><Pin size={13} /></button>}
      {importImage && <button className="icon-button" type="button" aria-label={t('导入 Photoshop 参考图层')}
        title={t('导入 Photoshop 参考图层')} onClick={importImage}><Images size={13} /></button>}
      <button className="icon-button" type="button" aria-label={t('复制')} title={t('复制')} onClick={copy}><Copy size={13} /></button>
      {isNative && item.kind !== 'text' && <button className="icon-button" type="button" aria-label={t('打开文件位置')}
        title={t('打开文件位置')} onClick={() => void api.revealTransferFile(item.id).catch(() => notify(t('无法打开文件位置')))}>
        <FolderOpen size={13} />
      </button>}
      <button className="icon-button" type="button" aria-label={t('移除')} title={t('移除')} disabled={!remove} onClick={remove}><Trash2 size={13} /></button>
    </div>
  </div>;
}
