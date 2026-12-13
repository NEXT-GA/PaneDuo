import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { Menu } from '@tauri-apps/api/menu';
import { LogicalPosition } from '@tauri-apps/api/dpi';
import { useEffect, useRef, useState } from 'react';
import { api } from '../bridge';
import { t } from '../core/i18n';

export function TransferPin() {
  const [image, setImage] = useState<{ url: string; name: string }>();
  const [error, setError] = useState(false);
  const [mirror, setMirror] = useState(false);
  const [gray, setGray] = useState(false);
  const [locked, setLocked] = useState(false);
  const surface = useRef<HTMLDivElement>(null);
  const zoom = useRef<{ factor: number | null; anchor: { x: number; y: number } } | undefined>(undefined);
  const zooming = useRef(false);

  useEffect(() => {
    let active = true;
    let objectUrl: string | undefined;
    async function load() {
      const source = await api.transferPinSource();
      const url = source.data ?? URL.createObjectURL(new Blob([await invoke<ArrayBuffer>('read_file', { path: source.path })]));
      if (!source.data) objectUrl = url;
      if (!active) { if (objectUrl) URL.revokeObjectURL(objectUrl); return; }
      const image = new Image();
      image.src = url;
      await image.decode();
      if (active) setImage({ url, name: source.name });
    }
    void load().catch(() => { if (active) setError(true); });
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, []);

  async function requestZoom(factor: number | null, anchor = { x: .5, y: .5 }) {
    const pending = zoom.current;
    zoom.current = {
      factor: factor === null || pending?.factor === null ? null : (pending?.factor ?? 1) * factor,
      anchor,
    };
    if (zooming.current) return;
    zooming.current = true;
    try {
      while (zoom.current) {
        const next = zoom.current;
        zoom.current = undefined;
        await api.resizeTransferPin(next.factor, next.anchor);
      }
    } catch (error) { console.error(error); }
    finally { zooming.current = false; }
  }

  useEffect(() => {
    const node = surface.current;
    if (!node || !image) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      if (event.deltaY === 0) return;
      const direction = event.deltaY < 0 ? 1 : -1;
      const { left, top, width, height } = node.getBoundingClientRect();
      const clamp = (value: number) => Math.max(0, Math.min(1, value));
      void requestZoom(1.12 ** direction, { x: clamp((event.clientX - left) / width), y: clamp((event.clientY - top) / height) });
    };
    window.addEventListener('wheel', wheel, { capture: true, passive: false });
    const off = listen<{ steps: number; x: number; y: number }>('transfer-pin-wheel', ({ payload }) => {
      const { steps, x, y } = payload;
      void requestZoom(1.12 ** steps, { x, y });
    }).catch(console.error);
    node.focus({ preventScroll: true });
    return () => {
      window.removeEventListener('wheel', wheel, true);
      void off.then(unlisten => unlisten?.());
    };
  }, [image]);

  async function showMenu(position?: LogicalPosition) {
    const options = [
      { id: 'pin-zoom-in', text: t('放大贴图'), action: () => void requestZoom(1.12) },
      { id: 'pin-zoom-out', text: t('缩小贴图'), action: () => void requestZoom(1 / 1.12) },
      { id: 'actual', text: t('1:1 原始尺寸'), action: () => void requestZoom(null) },
      { id: 'mirror', text: t(mirror ? '取消水平镜像' : '水平镜像'), action: () => setMirror(value => !value) },
      { id: 'gray', text: t(gray ? '恢复彩色' : '灰度预览'), action: () => setGray(value => !value) },
      { id: 'lock', text: t(locked ? '解锁拖动' : '锁定拖动'), action: () => setLocked(value => !value) },
      { id: 'close', text: t('关闭贴图'), action: () => void api.closeSurface() },
    ];
    const menu = await Menu.new({ items: options });
    try { await menu.popup(position); }
    finally { setTimeout(() => void menu.close().catch(() => {}), 60000); }
  }

  if (error) return <div className="transfer-pin-error">
    <span role="alert">{t('无法打开桌面贴图')}</span>
    <button className="button" onClick={() => void api.closeSurface()}>{t('关闭')}</button>
  </div>;
  if (!image) return null;
  return <div ref={surface} className={`transfer-pin-surface${locked ? '' : ' drag-region'}`} tabIndex={0}
    aria-label={t('桌面贴图 {0}', image.name)}
    onContextMenu={event => {
      event.preventDefault();
      void showMenu(new LogicalPosition(event.clientX, event.clientY)).catch(console.error);
    }}
    onKeyDown={event => {
      if (event.key === 'Escape') { void api.closeSurface(); return; }
      if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
        event.preventDefault();
        void showMenu(new LogicalPosition(10, 10)).catch(console.error);
      }
      if (event.key === '+' || event.key === '=' || event.key === '-') {
        event.preventDefault();
        const direction = event.key === '-' ? -1 : 1;
        void requestZoom(1.12 ** direction);
      }
    }}>
    <img src={image.url} alt={image.name} draggable={false} style={{
      transform: mirror ? 'scaleX(-1)' : undefined, filter: gray ? 'grayscale(1)' : undefined,
    }} />
  </div>;
}
