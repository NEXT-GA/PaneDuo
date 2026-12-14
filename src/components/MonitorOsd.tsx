import { orderOsdMonitors, osdScreenNumber } from '../core/screen-number';
import { t } from '../core/i18n';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { ChevronDown, RefreshCw, Sun } from 'lucide-react';
import { api, type DisplayAdjustment, type DisplayAdvanced, type DisplayMode, type MonitorChange, type MonitorStatus } from '../bridge';
import { useApp } from '../store';

function Level({ label, value, disabled, onCommit }: {
  label: string;
  value: number | null;
  disabled: boolean;
  onCommit: (next: number) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<number | null>(null);
  const commit = useRef(onCommit);
  commit.current = onCommit;

  // Native change fires on release or keyboard adjustment, after input updates the preview.
  useEffect(() => {
    const control = input.current;
    if (!control) return;
    const change = () => {
      setDraft(null);
      commit.current(Number(control.value));
    };
    control.addEventListener('change', change);
    return () => control.removeEventListener('change', change);
  }, []);

  const shown = draft ?? value;
  return <label className="osd-level" style={{ '--level': (shown ?? 0) + '%' } as CSSProperties}>
    <input ref={input} type="range" min="0" max="100" aria-label={label} value={shown ?? 0}
      disabled={disabled} onChange={event => setDraft(Number(event.target.value))} />
    <span className="osd-level-label"><Sun size={17} /><span>{label}</span></span>
    <span className="osd-level-value">{shown === null ? '—' : shown + '%'}</span>
  </label>;
}

export function MonitorOsd({ enabled = true }: { enabled?: boolean }) {
  const { displays, notify, isNative } = useApp();
  const [grayscale, setGrayscale] = useState(false);
  const [grayscaleBusy, setGrayscaleBusy] = useState(false);
  const lastScan = useRef<{ displays: typeof displays; time: number } | null>(null);

  async function toggleGrayscale() {
    setGrayscaleBusy(true);
    try {
      setGrayscale(await api.grayscale(!grayscale));
    } catch {
      notify(t('无法切换屏幕灰阶'));
    } finally {
      setGrayscaleBusy(false);
    }
  }
  const [confirmed, setConfirmed] = useState<MonitorStatus[]>([]);
  const [edits, setEdits] = useState<{ sequence: number; change: MonitorChange }[]>([]);
  const sequence = useRef(0);
  const monitors = confirmed.map(item => {
    let visible = item;
    for (const { change } of edits) {
      if (change.id !== item.id && change.id !== '*') continue;
      if (change.field === 'hdr') visible = { ...visible, hdr: change.enabled };
      else if (change.field === 'temperature') visible = { ...visible, temperature: change.preset };
      else if (visible[change.field] !== null) visible = { ...visible, [change.field]: change.percent };
    }
    return visible;
  });
  const [selectedId, setSelectedId] = useState('');
  const [advanced, setAdvanced] = useState(false);
  const [colors, setColors] = useState(false);
  const [advancedData, setAdvancedData] = useState<{ id: string; data: DisplayAdvanced } | null>(null);
  const [advancedError, setAdvancedError] = useState(false);
  const [adjusting, setAdjusting] = useState(false);
  const [advancedRevision, setAdvancedRevision] = useState(0);
  const [busy, setBusy] = useState(true);
  const refreshing = useRef(false);
  const scanDisplays = useRef<typeof displays | null>(null);
  const refreshAgain = useRef<(() => void) | null>(null);
  const [night, setNight] = useState<boolean | null>(null);
  const [nightBusy, setNightBusy] = useState(false);
  const nightSequence = useRef(0);
  const nightValue = useRef<boolean | null>(null);
  const lastConfirmedNight = useRef<boolean | null>(null);
  const nightWrites = useRef(0);

  async function update(request?: MonitorChange) {
    if (!request && refreshing.current) {
      if (scanDisplays.current !== displays) refreshAgain.current = () => void update();
      return;
    }
    const id = ++sequence.current;
    if (request) setEdits(current => [...current, { sequence: id, change: request }]);
    else { refreshing.current = true; scanDisplays.current = displays; setBusy(true); }
    try {
      const next = await api.monitors(request);
      if (request) {
        const byId = new Map(next.map(item => [item.id, item]));
        setConfirmed(current => current.map(item => byId.get(item.id) ?? item));
        if (next.some(item => item.failed)) notify(t('部分设置未生效，请检查显示器支持情况'));
      } else {
        lastScan.current = { displays, time: performance.now() };
        setConfirmed(next);
      }
    } catch {
      notify(request ? t('显示器设置未能更新') : t('无法读取显示器'));
    } finally {
      if (request) setEdits(current => current.filter(item => item.sequence !== id));
      else {
        refreshing.current = false;
        setBusy(false);
        const queued = refreshAgain.current;
        refreshAgain.current = null;
        queued?.();
      }
    }
  }

  async function nightLight(enabled?: boolean) {
    if (enabled === undefined && nightWrites.current) return;
    const id = ++nightSequence.current;
    const change = enabled !== undefined;
    if (change) {
      nightWrites.current++;
      nightValue.current = enabled;
      setNight(enabled);
    } else setNightBusy(true);
    try {
      const actual = (await api.nightLight(enabled)).enabled;
      lastConfirmedNight.current = actual;
      if (id === nightSequence.current) { nightValue.current = actual; setNight(actual); }
    } catch {
      if (change) notify(t('护眼模式未能更新'));
      if (id === nightSequence.current) {
        nightValue.current = lastConfirmedNight.current;
        setNight(lastConfirmedNight.current);
      }
    } finally {
      if (change) nightWrites.current--;
      else setNightBusy(false);
    }
  }

  useEffect(() => {
    if (!enabled) return;
    const sample = () => {
      if (document.hidden) return;
      const last = lastScan.current;
      if (last?.displays === displays && performance.now() - last.time < 30_000) return;
      if (refreshing.current && scanDisplays.current === displays) return;
      void update();
      void nightLight();
      void api.grayscale().then(setGrayscale).catch(console.error);
    };
    sample();
    const timer = setInterval(sample, 30_000);
    document.addEventListener('visibilitychange', sample);
    return () => {
      clearInterval(timer);
      refreshAgain.current = null;
      document.removeEventListener('visibilitychange', sample);
    };
  }, [displays, enabled]);
  useEffect(() => api.onSolarBrightness(changes => {
    const byId = new Map(changes.map(item => [item.id, item.brightness]));
    setConfirmed(current => current.map(item => byId.has(item.id) ? { ...item, brightness: byId.get(item.id)! } : item));
  }), []);

  const orderedMonitors = orderOsdMonitors(monitors, displays);
  const names = new Map(orderedMonitors.map(monitor => {
    const number = osdScreenNumber(monitor.id, displays);
    const orientation = t(monitor.width >= monitor.height ? '横屏' : '竖屏');
    const label = number === undefined ? [orientation, monitor.name] : [t('屏幕 {0}', number), orientation, monitor.name];
    return [monitor.id, label.join(' · ')];
  }));
  const selected = monitors.find(item => item.id === selectedId) ?? orderedMonitors[0];
  const activeId = selected?.id;
  const lastAdvanced = useRef<{ id:string; revision:number; time:number; displays:typeof displays } | null>(null);
  useEffect(() => {
    if (!enabled || !advanced || !activeId) return;
    const last = lastAdvanced.current;
    if (last?.id === activeId && last.revision === advancedRevision &&
        last.displays === displays && performance.now() - last.time < 30_000) return;
    let active = true;
    lastAdvanced.current = null;
    setAdvancedError(false);
    void api.displayAdvanced(activeId).then(data => {
      if (active) {
        lastAdvanced.current = {id:activeId, revision:advancedRevision, time:performance.now(), displays};
        setAdvancedData({ id: activeId, data });
      }
    }).catch(() => { if (active) setAdvancedError(true); });
    return () => { active = false; };
  }, [advanced, activeId, advancedRevision, enabled, displays]);
  const details = advancedData?.id === activeId ? advancedData?.data : undefined;
  async function adjust(change: DisplayAdjustment) {
    if (!activeId || adjusting) return;
    setAdjusting(true);
    try {
      const applied = await api.adjustDisplay(activeId, change, change.action === 'input' ? inputName(change.source) : undefined);
      if (applied && change.action === 'input') {
        setAdvancedData(current => current?.id === activeId ? { ...current, data: { ...current.data, input: change.source } } : current);
      } else if (change.action !== 'input') {
        setAdvancedRevision(value => value + 1);
        void update();
      }
    } catch {
      notify(t('显示器设置未能更新'));
      setAdvancedRevision(value => value + 1);
    } finally { setAdjusting(false); }
  }
  const levels = monitors.flatMap(item => item.brightness === null ? [] : [item.brightness]);
  const commonLevel = levels.length && levels.every(value => value === levels[0]) ? levels[0] : null;

  function brightness(id: string, percent: number) {
    void update({ id, field: 'brightness', percent: Math.max(5, percent) });
  }

  return <div className="monitor-osd">
    <div className="osd-toolbar">
      <select aria-label={t('选择显示器')} value={selected?.id ?? ''} disabled={adjusting} onChange={event => setSelectedId(event.target.value)}>
        {monitors.length ? orderedMonitors.map(item => <option key={item.id} value={item.id}>{names.get(item.id)}</option>)
          : <option value="">{busy ? t('读取中…') : t('无可控显示器')}</option>}
      </select>
      <button className="button" aria-label={t('刷新')} title={t('刷新')} disabled={busy || adjusting} onClick={() => { void update(); void nightLight(); setAdvancedRevision(value => value + 1); }}><RefreshCw size={15} /></button>
    </div>

    <div className="osd-levels">
      {orderedMonitors.map(item => <Level key={item.id} label={names.get(item.id)!} value={item.brightness}
        disabled={item.brightness === null} onCommit={value => brightness(item.id, value)} />)}
      {monitors.length > 0 && <Level label={t('全部显示器')} value={commonLevel} disabled={!levels.length}
        onCommit={value => brightness('*', value)} />}
    </div>

    {monitors.length > 0 && <div className="osd-presets" aria-label={t('全部显示器亮度预设')}>
      {[50, 75, 100].map(value => <button key={value} className="button" disabled={!levels.length}
        aria-pressed={commonLevel === value} onClick={() => brightness('*', value)}>{value}%</button>)}
    </div>}

    <div className="osd-quick-switches">
        <div className="osd-mode">
          <span>HDR</span>
          {!selected || selected.hdr === null ? <small>{t('不支持')}</small> : <button className={'toggle ' + (selected.hdr ? 'on' : '')}
            type="button" role="switch" aria-label="HDR" aria-checked={selected.hdr}
            onClick={() => void update({ id: selected.id, field: 'hdr', enabled: !selected.hdr })}><span /></button>}
        </div>
      <div className="osd-mode"><span>{t('夜间护眼')}</span>
        {night === null ? <small>{nightBusy ? t('读取中…') : t('不支持')}</small> :
          <button className={'toggle ' + (night ? 'on' : '')} type="button" role="switch" aria-label={t('夜间护眼')}
            aria-checked={night} onClick={() => void nightLight(!nightValue.current)}><span /></button>}
      </div>
      <div className="osd-mode"><span>{t('灰阶')}</span>
        <button className={'toggle ' + (grayscale ? 'on' : '')} type="button" role="switch"
          aria-label={t('灰阶')} aria-checked={grayscale} disabled={!isNative || grayscaleBusy}
          onClick={() => void toggleGrayscale()}><span /></button>
      </div>
    </div>

    {selected && <>
      <button className="osd-advanced-toggle" aria-expanded={advanced} aria-controls="osd-advanced"
        onClick={() => { setAdvanced(!advanced); if (!advanced) setColors(false); }}>{t('高级设置')}<ChevronDown size={15} /></button>
      {advanced && <section className="osd-advanced" id="osd-advanced">
        {details ? <DisplayOptions data={details} disabled={adjusting} adjust={adjust} /> :
          <div className="osd-mode" role="status">{advancedError ? t('无法读取高级设置') : t('读取中…')}</div>}
      </section>}
      <button className="osd-advanced-toggle" aria-expanded={colors} aria-controls="osd-colors"
        onClick={() => { setColors(!colors); if (!colors) setAdvanced(false); }}>{t('色彩调整')}<ChevronDown size={15} /></button>
      {colors && <section className="osd-advanced" id="osd-colors">
        <Level key={selected.id} label={t('对比度')} value={selected.contrast} disabled={selected.contrast === null}
          onCommit={percent => void update({ id: selected.id, field: 'contrast', percent })} />
        {selected.temperature !== null && <label className="osd-mode"><span>{t('色温')}</span><select aria-label={t('色温')} value={selected.temperature}
          onChange={event => void update({ id: selected.id, field: 'temperature', preset: Number(event.target.value) })}>
          {![4, 5, 8, 11].includes(selected.temperature) && <option value={selected.temperature}>{t('当前设置')}</option>}
          <option value={4}>5000 K</option><option value={5}>6500 K</option><option value={8}>9300 K</option><option value={11}>{t('自定义')}</option>
        </select></label>}
        {(['red', 'green', 'blue'] as const).map((channel, index) => selected[channel] !== null &&
          <Level key={selected.id + channel} label={[t('红色 R'), t('绿色 G'), t('蓝色 B')][index]} value={selected[channel]} disabled={false}
            onCommit={percent => void update({ id: selected.id, field: channel, percent })} />)}
      </section>}
    </>}
  </div>;
}

function inputName(source: number) {
  const names: Record<number, string> = { 15: 'DisplayPort', 16: 'DisplayPort 2 / USB-C', 17: 'HDMI 1', 18: 'HDMI 2', 27: 'USB-C' };
  return names[source] ?? t('输入源') + " " + source;
}

function DisplayOptions({ data, disabled, adjust }: {
  data: DisplayAdvanced; disabled: boolean; adjust: (change: DisplayAdjustment) => Promise<void>;
}) {
  const { current, modes, input, sources } = data;
  const size = ({ width, height }: DisplayMode) => width + ' × ' + height;
  const resolutions = [...new Set([current, ...modes].map(size))];
  const rates = [...new Set([current, ...modes].filter(mode => size(mode) === size(current)).map(mode => mode.hz))].sort((a, b) => b - a);
  const inputs = [...new Set(input === null ? sources : [input, ...sources])];
  return <>
    <label className="osd-mode"><span>{t('分辨率')}</span><select aria-label={t('分辨率')} disabled={disabled || resolutions.length < 2} value={size(current)} onChange={event => {
      const chosen = event.target.value;
      const mode = modes.filter(item => size(item) === chosen).sort((a, b) => Math.abs(a.hz - current.hz) - Math.abs(b.hz - current.hz))[0];
      if (mode) void adjust({ ...mode, action: 'mode' });
    }}>{resolutions.map(value => <option key={value}>{value}</option>)}</select></label>
    <label className="osd-mode"><span>{t('刷新率')}</span><select aria-label={t('刷新率')} disabled={disabled || rates.length < 2} value={current.hz}
      onChange={event => void adjust({ action: 'mode', width: current.width, height: current.height, hz: Number(event.target.value) })}>
      {rates.map(value => <option key={value} value={value}>{value} Hz</option>)}</select></label>
    <label className="osd-mode"><span>{t('显示方向')}</span><select aria-label={t('显示方向')} disabled={disabled} value={current.rotation}
      onChange={event => void adjust({ action: 'rotation', rotation: Number(event.target.value) })}>
      {[t('横向'), t('纵向'), t('横向（翻转）'), t('纵向（翻转）')].map((label, value) => <option key={value} value={value}>{label}</option>)}</select></label>
    <label className="osd-mode"><span>{t('输入源')}</span><select aria-label={t('输入源')} disabled={disabled || input === null || inputs.length < 2} value={input ?? ''}
      onChange={event => void adjust({ action: 'input', source: Number(event.target.value) })}>
      {input === null && <option value="">{t('不支持')}</option>}
      {inputs.map(value => <option key={value} value={value}>{inputName(value)}</option>)}</select></label>
  </>;
}
