import { screenNumber } from '../core/screen-number';
import { errorText, t } from '../core/i18n';
import { useEffect, useRef, useState } from 'react';
import { api } from '../bridge';
import type { Bounds, MouseDisplay } from '../core/types';
import { useApp } from '../store';
import { MonitorFace } from './MonitorFace';

const fields = [['width', '屏幕宽度'], ['height', '屏幕高度']] as const;
type Position = { id: string; x: number; y: number };

export function MouseSettings() {
  const { state, dispatch, displays, isNative } = useApp();
  const { mouseAcrossDisplays: enabled, mouseCalibration: calibration } = state.settings;
  const [data, setData] = useState<Awaited<ReturnType<typeof api.mouseLayout>>>();
  const [selection, select] = useState('');
  const [failed, setFailed] = useState(false);
  const [rulers, setRulers] = useState(false);
  const [preview, setPreview] = useState<Position>();
  const [syncing, setSyncing] = useState(false);
  const [syncStatus, setSyncStatus] = useState('');

  useEffect(() => {
    let live = true;
    const refresh = () => api.mouseLayout().then(result => {
      if (live) { setData(result); setFailed(false); }
    }).catch(() => { if (live) setFailed(true); });
    void refresh();
    const timer = enabled ? setInterval(refresh, 800) : undefined;
    return () => { live = false; clearInterval(timer); };
  }, [enabled, calibration, displays]);
  const monitors = data?.monitors ?? [];
  const selected = monitors.find(item => item.id === selection) ?? monitors[0];
  const update = (changes: Partial<typeof state.settings>) => void dispatch({ type: 'settings.update', changes }).catch(() => {});
  useEffect(() => {
    if (!rulers) return;
    const timer = setTimeout(() => void api.mouseRulers(true, preview).catch(() => setRulers(false)), preview ? 35 : 0);
    return () => clearTimeout(timer);
  }, [rulers, preview, calibration, displays]);
  useEffect(() => {
    if (!rulers) return;
    const stopped = () => { if (document.hidden) setRulers(false); };
    document.addEventListener('visibilitychange', stopped);
    return () => {
      document.removeEventListener('visibilitychange', stopped);
      void api.mouseRulers(false).catch(() => {});
    };
  }, [rulers]);

  function moveScreen(position: Position) {
    const original = monitors.find(item => item.id === position.id)?.physical;
    if (!original || (original.x === position.x && original.y === position.y)) return;
    setSyncStatus('');
    update({ mouseCalibration: { ...calibration,
      [position.id]: { ...calibration[position.id], x: position.x, y: position.y } } });
  }

  async function syncPositions() {
    setSyncing(true);
    setRulers(false);
    setSyncStatus('');
    try {
      const changed = await api.syncDisplayPositions();
      setSyncStatus(changed ? t('已同步到 Windows') : t("Windows 已使用此排列"));
      setData(await api.mouseLayout());
    } catch (error) {
      setSyncStatus(errorText(error, '同步失败，请重试'));
    } finally {
      setSyncing(false);
    }
  }

  function calibrate(field: keyof Bounds, value: number) {
    if (!selected || value === selected.physical[field]) return;
    update({ mouseCalibration: { ...calibration, [selected.id]: { ...calibration[selected.id], [field]: value } } });
  }

  return <section className="prefs-rows mouse-settings">
    <div className="preferences-row">
      <div><strong>{t('跨屏连续移动')}</strong><small>{!isNative ? t('仅在 Windows 桌面版可用') :
        monitors.length < 2 ? t('需要两台或更多显示器') : enabled ? (data?.active ? t('已启用') :
          data?.failed ? t('鼠标服务未能启动') : t('等待鼠标服务')) : t('已关闭')}</small>
        <small>{t('开启后直接应用 PaneDuo 的校准，无需同步到 Windows。')}</small></div>
      <button type="button" className={'toggle' + (enabled ? ' on' : '')} role="switch" aria-label={t('跨屏连续移动')}
        aria-checked={enabled} disabled={!isNative || (!enabled && monitors.length < 2)}
        onClick={() => update({ mouseAcrossDisplays: !enabled })}><span /></button>
    </div>
    <div className="mouse-calibration-heading">
      <h2>{t('屏幕对齐')}</h2>
      <div className="mouse-calibration-actions">
        <button type="button" className="button prefs-action" aria-pressed={rulers} disabled={!isNative || monitors.length < 2 || syncing}
          onClick={() => setRulers(value => !value)}>{rulers ? t('隐藏屏幕标尺') : t('显示屏幕标尺')}</button>
        <button type="button" className="button prefs-action" disabled={!isNative || monitors.length < 2 || !!preview || syncing}
          onClick={() => void syncPositions()}>{syncing ? t('正在同步…') : t('同步到 Windows')}</button>
      </div>
    </div>
    {syncStatus && <p className="mouse-calibration-hint" role="status">{syncStatus}</p>}
    {selected ? <>
      <div className="mouse-preview"><MouseDiagram monitors={monitors} selected={selected.id} select={select}
        preview={preview} setPreview={setPreview} move={moveScreen} /></div>
      <p className="mouse-calibration-hint">{t('拖动屏幕或屏幕边缘的标尺，让相同数字的刻度对齐。')}</p>
      <div className="preferences-row">
        <div><strong>{selected.label}</strong><small>{calibration[selected.id] ? t('手动校准') : selected.measured ? t('显示器报告尺寸') : t('按 Windows 缩放估算')}</small></div>
        <button type="button" className="button prefs-action" disabled={!calibration[selected.id]} onClick={() => {
          const next = { ...calibration };
          delete next[selected.id];
          update({ mouseCalibration: next });
        }}>{t('恢复自动')}</button>
      </div>
      <details className="mouse-dimensions"><summary>{t('屏幕尺寸')}</summary>
      <div className="mouse-calibration-fields" key={selected.id}>
        {fields.map(([field, label]) => <label key={field}>{t(label)}<div>
          <input key={selected.physical[field]} type="number" step="0.1" defaultValue={selected.physical[field]}
            min={30} max={3000}
            onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}
            onBlur={event => {
              const input = event.currentTarget;
              if (input.validity.valid && Number.isFinite(input.valueAsNumber)) calibrate(field, input.valueAsNumber);
              else input.value = String(selected.physical[field]);
            }} /><span>mm</span>
        </div></label>)}
      </div>
      </details>
    </> : <p className="manager-empty">{failed ? t('无法读取显示器') : data ? t('未检测到屏幕') : t('读取中…')}</p>}
  </section>;
}

function MouseDiagram({ monitors, selected, select, preview, setPreview, move }: {
  monitors: MouseDisplay[]; selected: string; select: (id: string) => void;
  preview?: Position; setPreview: (position?: Position) => void; move: (position: Position) => void;
}) {
  const { displays } = useApp();
  const canvas = useRef<HTMLDivElement>(null);
  const drag = useRef<{ start: Position; clientX: number; clientY: number; mmPerPixel: number; latest?: Position } | null>(null);
  const x = Math.min(...monitors.map(item => item.physical.x));
  const y = Math.min(...monitors.map(item => item.physical.y));
  const width = Math.max(...monitors.map(({ physical: p }) => p.x + p.width)) - x;
  const height = Math.max(...monitors.map(({ physical: p }) => p.y + p.height)) - y;
  return <div ref={canvas} className="mouse-diagram" style={{ width: Math.min(520, 220 * width / height), aspectRatio: width / height }}>
    {monitors.map(({ id, label, physical: p }, index) => <button key={id} type="button" className="prefs-screen"
      aria-pressed={selected === id} aria-label={label} title={label} onClick={() => select(id)}
      onPointerDown={event => {
        if (event.button !== 0 || !canvas.current) return;
        select(id);
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { start: { id, x: p.x, y: p.y }, clientX: event.clientX, clientY: event.clientY,
          mmPerPixel: width / canvas.current.getBoundingClientRect().width };
      }}
      onPointerMove={event => {
        const active = drag.current;
        if (!active || active.start.id !== id) return;
        const dx = event.clientX - active.clientX;
        const dy = event.clientY - active.clientY;
        if (!active.latest && Math.hypot(dx, dy) < 3) return;
        const candidate = { id, x: Math.round(active.start.x + dx * active.mmPerPixel),
          y: Math.round(active.start.y + dy * active.mmPerPixel) };
        const threshold = active.mmPerPixel * 6;
        for (const { id: otherId, physical: other } of monitors) {
          if (otherId === id) continue;
          for (const axis of ['x', 'y'] as const) {
            const size = axis === 'x' ? 'width' : 'height';
            const targets = [other[axis], other[axis] + (other[size] - p[size]) / 2, other[axis] + other[size] - p[size],
              other[axis] - p[size], other[axis] + other[size]];
            const nearest = targets.sort((a, b) => Math.abs(a - candidate[axis]) - Math.abs(b - candidate[axis]))[0];
            if (Math.abs(candidate[axis] - nearest) <= threshold) candidate[axis] = nearest;
          }
        }
        active.latest = candidate;
        setPreview(candidate);
      }}
      onPointerUp={() => {
        if (drag.current?.latest) move(drag.current.latest);
        drag.current = null;
        setPreview(undefined);
      }}
      onLostPointerCapture={() => { drag.current = null; setPreview(undefined); }}
      onKeyDown={event => {
        const step = event.shiftKey ? 10 : 1;
        const delta = ({ ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] } as Record<string, number[]>)[event.key];
        if (!delta) return;
        event.preventDefault();
        move({ id, x: p.x + delta[0], y: p.y + delta[1] });
      }}
      style={{ left: ((preview?.id === id ? preview.x : p.x) - x) / width * 100 + '%',
        top: ((preview?.id === id ? preview.y : p.y) - y) / height * 100 + '%',
        width: p.width / width * 100 + '%', height: p.height / height * 100 + '%' }}>
      <MonitorFace number={screenNumber(id, index, displays.find(display => display.id === id)?.displayNumber)} />
    </button>)}
  </div>;
}
