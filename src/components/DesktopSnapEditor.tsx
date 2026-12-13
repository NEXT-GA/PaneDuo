import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import { Columns2, GripHorizontal, Merge, Plus, Rows2, Trash2 } from 'lucide-react';
import { api } from '../bridge';
import { t } from '../core/i18n';
import type { SnapEditorData, SnapLayout, SnapRect } from '../core/snap';
import './desktop-snap-editor.css';

type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
type Point = [number, number];
type Drag = { index: number; pointer: number; handle?: Handle; start: Point; size: DOMRect; zones: SnapRect[] };
const handles: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const minSize = 2;
const rounded = (value: number) => Math.round(value * 10) / 10;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, rounded(value)));
const near = (a: number, b: number) => Math.abs(a - b) < 0.01;

function adjacent(left: SnapRect, right: SnapRect, side: Handle) {
  if (side === 'e' || side === 'w') {
    return near(left[1], right[1]) && near(left[3], right[3])
      && (side === 'e' ? near(left[2], right[0]) : near(left[0], right[2]));
  }
  if (side === 's' || side === 'n') {
    return near(left[0], right[0]) && near(left[2], right[2])
      && (side === 's' ? near(left[3], right[1]) : near(left[1], right[3]));
  }
  return false;
}

function adjacentIndex(zones: SnapRect[], index: number, side: Handle) {
  return zones.findIndex((other, i) => i !== index && adjacent(zones[index], other, side));
}

function dragZones(drag: Drag, x: number, y: number): SnapRect[] {
  const { index, handle, zones } = drag;
  const [l, t, r, b] = zones[index];
  const replace = (zone: SnapRect) => zones.map((item, i) => i === index ? zone : item);
  if (!handle) {
    const dx = clamp(x, -l, 100 - r);
    const dy = clamp(y, -t, 100 - b);
    return replace([l + dx, t + dy, r + dx, b + dy]);
  }
  const neighbor = adjacentIndex(zones, index, handle);
  if (neighbor >= 0) {
    // A shared splitter keeps the two adjoining rectangles flush as it moves.
    const other = zones[neighbor];
    const horizontal = handle === 'w' || handle === 'e';
    const before = handle === 'w' || handle === 'n';
    const first = before ? other : zones[index];
    const second = before ? zones[index] : other;
    const axis = horizontal ? 0 : 1;
    const seam = clamp(first[axis + 2] + (horizontal ? x : y),
      first[axis] + Math.min(minSize, first[axis + 2] - first[axis]),
      second[axis + 2] - Math.min(minSize, second[axis + 2] - second[axis]));
    const firstRect: SnapRect = [...first];
    const secondRect: SnapRect = [...second];
    firstRect[axis + 2] = seam;
    secondRect[axis] = seam;
    return zones.map((item, i) => i === index ? (before ? secondRect : firstRect)
      : i === neighbor ? (before ? firstRect : secondRect) : item);
  }
  const width = Math.min(minSize, r - l);
  const height = Math.min(minSize, b - t);
  return replace([
    handle.includes('w') ? clamp(l + x, 0, r - width) : l,
    handle.includes('n') ? clamp(t + y, 0, b - height) : t,
    handle.includes('e') ? clamp(r + x, l + width, 100) : r,
    handle.includes('s') ? clamp(b + y, t + height, 100) : b,
  ]);
}

export function DesktopSnapEditor() {
  const [data, setData] = useState<SnapEditorData | null>(null);
  useEffect(() => {
    let active = true;
    void api.getSnapEditor().then(value => {
      if (active) {
        if (value) setData(value);
        else void api.closeSurface().catch(console.error);
      }
    }).catch(error => {
      console.error(error);
      if (active) void api.closeSurface().catch(console.error);
    });
    return () => { active = false; };
  }, []);
  return data && <EditorCanvas data={data} />;
}

function EditorCanvas({ data }: { data: SnapEditorData }) {
  const [layout, setLayout] = useState(data.layout);
  const latest = useRef(layout);
  const [selected, select] = useState(0);
  const [pending, setPending] = useState(false);
  const closing = useRef(false);
  const [message, setMessage] = useState('');
  const [panelPosition, setPanelPosition] = useState<Point | null>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLFormElement>(null);
  const panelDrag = useRef<{ pointer: number; start: Point; offset: Point; limit: Point } | null>(null);
  const drag = useRef<Drag | null>(null);
  const outstanding = useRef<Promise<void>>(Promise.resolve());
  const { bounds, workArea, scaleFactor } = data;
  const { zones } = layout;
  const zone = zones[selected];
  const neighbor = ['e', 's', 'w', 'n'].map(side => adjacentIndex(zones, selected, side as Handle)).find(index => index >= 0);
  const position = {
    left: `${(workArea.x - bounds.x) * 100 / bounds.width}%`,
    top: `${(workArea.y - bounds.y) * 100 / bounds.height}%`,
    width: `${workArea.width * 100 / bounds.width}%`,
    height: `${workArea.height * 100 / bounds.height}%`,
  };

  function update(next: SnapLayout) {
    latest.current = next;
    setLayout(next);
  }

  function publish(next: SnapLayout) {
    setMessage('');
    const value = { ...next, name: next.name.trim() };
    outstanding.current = outstanding.current.then(() => api.updateSnapEditor(value))
      .catch(() => setMessage(t('无法更新布局草稿')));
  }

  function editZones(next: SnapRect[], selection = selected) {
    const value = { ...latest.current, zones: next };
    update(value);
    select(selection);
    publish(value);
  }

  const finish = useCallback((save: boolean) => {
    if (closing.current) return;
    const value = { ...latest.current, name: latest.current.name.trim() };
    if (save && !value.name) return;
    closing.current = true;
    setPending(true);
    setMessage('');
    void outstanding.current.then(() => api.finishSnapEditor(save, save ? value : undefined)).catch(error => {
      closing.current = false;
      setPending(false);
      setMessage(error instanceof Error ? error.message : t('无法保存布局'));
    });
  }, []);

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); finish(false); }
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [finish]);

  function startDrag(event: PointerEvent<HTMLElement>, index: number, handle?: Handle) {
    if (event.button !== 0 || pending || !canvas.current) return;
    event.stopPropagation();
    select(index);
    drag.current = {
      index, handle, pointer: event.pointerId, start: [event.clientX, event.clientY],
      zones, size: canvas.current.getBoundingClientRect(),
    };
    canvas.current.setPointerCapture(event.pointerId);
  }

  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    const active = drag.current;
    if (!active || event.pointerId !== active.pointer) return;
    const x = (event.clientX - active.start[0]) * 100 / active.size.width;
    const y = (event.clientY - active.start[1]) * 100 / active.size.height;
    update({ ...latest.current, zones: dragZones(active, x, y) });
  }

  function endDrag(event: PointerEvent<HTMLDivElement>) {
    const active = drag.current;
    if (!active || event.pointerId !== active.pointer) return;
    drag.current = null;
    if (latest.current.zones !== active.zones) publish(latest.current);
  }

  function split(sideBySide: boolean) {
    const [l, t, r, b] = zone;
    const mid = sideBySide ? (l + r) / 2 : (t + b) / 2;
    const first: SnapRect = sideBySide ? [l, t, mid, b] : [l, t, r, mid];
    const second: SnapRect = sideBySide ? [mid, t, r, b] : [l, mid, r, b];
    editZones(zones.flatMap((item, index) => index === selected ? [first, second] : [item]));
  }

  function merge() {
    if (neighbor === undefined) return;
    const [l, t, r, b] = zones[neighbor];
    const joined: SnapRect = [Math.min(l, zone[0]), Math.min(t, zone[1]), Math.max(r, zone[2]), Math.max(b, zone[3])];
    const first = Math.min(selected, neighbor);
    const second = Math.max(selected, neighbor);
    editZones(zones.flatMap((item, index) => index === second ? [] : [index === first ? joined : item]), first);
  }

  function editDimension(index: number, value: number) {
    if (!Number.isFinite(value)) return;
    const [l, t, r, b] = latest.current.zones[selected];
    const x = clamp(value, 0, 100 - (r - l));
    const y = clamp(value, 0, 100 - (b - t));
    const next: SnapRect = index === 0 ? [x, t, x + r - l, b] : index === 1 ? [l, y, r, y + b - t]
      : index === 2 ? [l, t, l + clamp(value, Math.min(minSize, 100 - l), 100 - l), b]
      : [l, t, r, t + clamp(value, Math.min(minSize, 100 - t), 100 - t)];
    editZones(latest.current.zones.map((item, i) => i === selected ? next : item));
  }

  return <div className="desktop-snap-editor" data-active={data.active}>
    <div className="desktop-snap-workarea" ref={canvas} style={position} onPointerMove={moveDrag}
      onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={endDrag}>
      {zones.map(([l, top, r, b], index) => {
        const width = Math.round(r * workArea.width * scaleFactor / 100) - Math.round(l * workArea.width * scaleFactor / 100);
        const height = Math.round(b * workArea.height * scaleFactor / 100) - Math.round(top * workArea.height * scaleFactor / 100);
        return <div className="desktop-snap-zone" data-selected={index === selected} key={index}
          style={{ left: l + '%', top: top + '%', width: (r - l) + '%', height: (b - top) + '%' }}
          onPointerDown={event => startDrag(event, index)}>
          <button type="button" className="desktop-snap-zone-label" aria-pressed={index === selected}
            aria-label={t('区域 {0}', index + 1)} onClick={() => select(index)}>
            <strong>{index + 1}</strong><span>{width} × {height}</span>
          </button>
          {index === selected && handles.map(handle =>
            <i key={handle} data-handle={handle} data-linked={adjacentIndex(zones, index, handle) >= 0}
              aria-hidden="true" onPointerDown={event => startDrag(event, index, handle)} />)}
        </div>;
      })}
      <form className="desktop-snap-panel" ref={panel}
        style={panelPosition ? { left: panelPosition[0], top: panelPosition[1], translate: 'none' } : undefined}
        onSubmit={event => { event.preventDefault(); finish(true); }}>
        <div className="desktop-snap-panel-title" onPointerDown={event => {
          if (event.button !== 0 || !canvas.current || !panel.current) return;
          const frame = canvas.current.getBoundingClientRect();
          const box = panel.current.getBoundingClientRect();
          panelDrag.current = { pointer: event.pointerId, start: [event.clientX, event.clientY],
            offset: [box.x - frame.x, box.y - frame.y], limit: [frame.width - box.width, frame.height - box.height] };
          event.currentTarget.setPointerCapture(event.pointerId);
        }} onPointerMove={event => {
          const active = panelDrag.current;
          if (!active || event.pointerId !== active.pointer) return;
          setPanelPosition([clamp(active.offset[0] + event.clientX - active.start[0], 0, active.limit[0]),
            clamp(active.offset[1] + event.clientY - active.start[1], 0, active.limit[1])]);
        }} onLostPointerCapture={() => { panelDrag.current = null; }}>
          <GripHorizontal size={16} aria-hidden="true" />
          <strong>{t('桌面布局编辑器')}</strong><span>{t('屏幕 {0}', data.screenNumber)}</span>
        </div>
        <div className="desktop-snap-panel-body">
          <fieldset disabled={pending}>
            <div className="desktop-snap-fields">
              <label>{t('布局名称')}<input required readOnly={!data.active} value={layout.name} maxLength={80}
                onChange={event => update({ ...latest.current, name: event.target.value })}
                onBlur={() => { if (latest.current.name !== data.layout.name) publish(latest.current); }} /></label>
              <label>{t('区域')}<select value={selected} onChange={event => select(Number(event.target.value))}>
                {zones.map((_, index) => <option key={index} value={index}>{t('区域 {0}', index + 1)}</option>)}
              </select></label>
            </div>
            <div className="desktop-snap-tools">
              <button className="button" type="button" disabled={zones.length >= 24 || zone[2] - zone[0] < 2 * minSize}
                onClick={() => split(true)}><Columns2 size={15} />{t('左右拆分')}</button>
              <button className="button" type="button" disabled={zones.length >= 24 || zone[3] - zone[1] < 2 * minSize}
                onClick={() => split(false)}><Rows2 size={15} />{t('上下拆分')}</button>
              <button className="button" type="button" disabled={zones.length >= 24} title={t('添加区域')} aria-label={t('添加区域')} onClick={() => {
                const offset = Math.min(zones.length, 10) * 3;
                editZones([...zones, [15 + offset, 15 + offset, 55 + offset, 55 + offset]], zones.length);
              }}><Plus size={17} /></button>
              <button className="button" type="button" disabled={neighbor === undefined} title={t('合并相邻区域')}
                aria-label={t('合并相邻区域')} onClick={merge}><Merge size={16} /></button>
              <button className="button" type="button" disabled={zones.length <= 1} title={t('删除区域')}
                aria-label={t('删除区域')} onClick={() => editZones(zones.filter((_, index) => index !== selected),
                  Math.min(selected, zones.length - 2))}><Trash2 size={15} /></button>
            </div>
            <div className="desktop-snap-dimensions" key={selected}>
              {['X', 'Y', t('宽度'), t('高度')].map((label, index) => {
                const numeric = rounded([zone[0], zone[1], zone[2] - zone[0], zone[3] - zone[1]][index]);
                return <label key={label}>{label} (%)<input key={numeric} type="number" step=".1" min="0" max="100"
                  defaultValue={numeric} onBlur={event => {
                    const value = event.target.valueAsNumber;
                    if (value !== numeric) editDimension(index, value);
                  }} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } }} /></label>;
              })}
            </div>
          </fieldset>
          <p className="desktop-snap-status" role="status" data-error={!!message}>
            {message || t('拖动分区移动，拖动边缘改变尺寸。')}
          </p>
          <div className="desktop-snap-actions">
            <button className="button" type="button" disabled={pending} onClick={() => finish(false)}>{t('取消')}</button>
            <button className="button primary" type="submit" disabled={pending || !layout.name.trim()}>{t('保存并应用')}</button>
          </div>
        </div>
      </form>
    </div>
  </div>;
}
