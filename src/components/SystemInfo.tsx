import { invoke } from '@tauri-apps/api/core';
import { Battery, Gamepad2, Headphones, Keyboard, Mouse, Pause, Play, RefreshCw, SkipBack, SkipForward, Volume2, VolumeX } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { t } from '../core/i18n';
import { useApp } from '../store';
import './system-info.css';
import { AudioPicker, PowerTimer } from './SystemTools';

export const systemTimeZones = Intl.supportedValuesOf('timeZone');
export const timeZoneCity = (zone: string) => zone.split('/').at(-1)!.replaceAll('_', ' ');

type Audio = { name: string | null; volume: number; muted: boolean };
type Media = {
  title: string; artist: string; playing: boolean; position: number; start: number; end: number; rate?: number;
  seek: boolean; toggle: boolean; next: boolean; previous: boolean;
};
type Status = { uptime: number; audio: Audio | null; media: Media | null };
import { lastBatteries, saveBatteries, type BatteryReading } from '../core/battery-cache';
const query = <Result,>(action: string, value?: number) => invoke<Result>('system_info', { action, value });
import { WidgetSnapshot } from '../core/widget-snapshot';
const devicesSnapshot = new WidgetSnapshot<BatteryReading[]>(30_000);
const statusSnapshot = new WidgetSnapshot<{ status: Status; time: number }>(800);
const readStatus = async () => ({ status: await query<Status>('status'), time: performance.now() });
const timestamp = (seconds: number) => {
  const whole = Math.max(0, Math.floor(seconds));
  return Math.floor(whole / 60) + ':' + String(whole % 60).padStart(2, '0');
};
const clock = (now: Date, timeZone?: string) =>
  new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(now);
const progress = (percent: number) => ({ '--system-progress': percent + '%' } as CSSProperties);
function batteryIcon(name: string) {
  if (/airpods|headset|headphones|耳机/i.test(name)) return Headphones;
  if (/keyboard|键盘|\bG(?:316|913|915)\b/i.test(name)) return Keyboard;
  if (/mouse|鼠标|\bG(?:502|903)\b/i.test(name)) return Mouse;
  if (/xbox|gamepad|controller|手柄/i.test(name)) return Gamepad2;
  return Battery;
}

export function SystemInfo({ active, moving }: { active: boolean; moving?: 'source' | 'target' }) {
  const { state, isNative } = useApp();
  const zone = state.settings.systemTimeZone;
  const [now, setNow] = useState(() => new Date());
  const [sample, setSample] = useState<{ status: Status; time: number }>();
  const [frame, setFrame] = useState(0);
  const [devices, setDevices] = useState<BatteryReading[] | undefined>(() => isNative ? lastBatteries() : undefined);
  const [scanningDevices, setScanningDevices] = useState(false);
  const [volumeDraft, setVolumeDraft] = useState<number>();
  const [seekDraft, setSeekDraft] = useState<number>();
  const [message, setMessage] = useState('');
  const volumeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const version = useRef(0);
  const refreshDevices = useRef<() => void>(() => {});

  useEffect(() => {
    if (!active) return;
    let cancelled = false, polling = false;
    let scanning = false, retryAt = 0;
    function scan(force = false) {
      if (!isNative || scanning || (!force && Date.now() < retryAt)) return;
      const task = devicesSnapshot.read(async () => {
        const items = await query<BatteryReading[]>('batteries');
        saveBatteries(items);
        return items;
      }, force);
      if (!task) return;
      scanning = true;
      setScanningDevices(true);
      void task.then(items => {
        if (!cancelled) setDevices(items);
      }).catch(() => {
        retryAt = Date.now() + 30_000;
        if (!cancelled) setDevices(lastBatteries());
      }).finally(() => {
        scanning = false;
        if (!cancelled) setScanningDevices(false);
      });
    }
    refreshDevices.current = () => scan(true);
    async function refresh() {
      if (document.hidden) return;
      setNow(new Date());
      if (!isNative) return;
      scan();
      if (polling) return;
      const task = statusSnapshot.read(readStatus);
      if (!task) return;
      polling = true;
      const request = version.current;
      try {
        const result = await task;
        if (!cancelled && request === version.current) setSample(result);
      } catch { /* Retry on the next tick. */ }
      finally { polling = false; }
    }
    if (isNative && devicesSnapshot.current) setDevices(devicesSnapshot.current.value);
    if (isNative && statusSnapshot.current) setSample(statusSnapshot.current.value);
    void refresh();
    const timer = setInterval(refresh, 1000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      cancelled = true;
      refreshDevices.current = () => {};
      setScanningDevices(false);
      clearInterval(timer);
      clearTimeout(volumeTimer.current);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [active, isNative]);

  useEffect(() => { if (!active) { setVolumeDraft(undefined); setSeekDraft(undefined); } }, [active]);

  async function operate(action: string, value?: number) {
    const request = ++version.current;
    setMessage('');
    try {
      const result = await query<Audio | boolean>(action, value);
      if (result === false) throw new Error();
      if (request !== version.current) return;
      statusSnapshot.invalidate();
      const refreshed = await statusSnapshot.read(readStatus);
      if (version.current === request) setSample(refreshed);
    } catch {
      if (version.current === request) setMessage(t('设备或播放器未接受操作'));
    } finally {
      if (version.current === request) {
        setVolumeDraft(undefined);
        setSeekDraft(undefined);
      }
    }
  }

  const status = sample?.status;
  const media = status?.media;
  const playing = media?.playing === true;
  useEffect(() => {
    if (!active || !playing) return;
    const timer = setInterval(() => { if (!document.hidden) setFrame(performance.now()); }, 125);
    return () => clearInterval(timer);
  }, [active, playing]);
  const audio = status?.audio;
  const volume = volumeDraft ?? audio?.volume ?? 0;
  const duration = media ? media.end - media.start : 0;
  const elapsed = active && playing && sample ? Math.max(0, frame - sample.time) / 1000 : 0;
  const position = seekDraft ?? (media ? Math.min(media.end, media.position + elapsed * (media.rate ?? 1)) : 0);
  const uptime = status?.uptime;
  const minutes = uptime === undefined ? 0 : Math.floor(uptime / 60);
  const finishSeek = () => { if (seekDraft !== undefined) { setSeekDraft(undefined); void operate('seek', seekDraft); } };
  return <section className="desk-widget" data-widget="system" data-widget-moving={moving}>
    <header className="desk-widget-bar system-clock" aria-label={t('系统信息')}> 
      <div><time>{clock(now)}</time><small>{new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', weekday: 'short' }).format(now)}</small></div>
      {zone && <div className="system-clock-secondary"><time>{clock(now, zone)}</time><small title={zone}>{timeZoneCity(zone)}</small></div>}
    </header>
    <div className="desk-widget-body system-info-content">
    <div className="system-volume">
      <AudioPicker name={audio?.name} active={active && isNative}/>
      <input type="range" min={0} max={100} value={volume} disabled={!audio} aria-label={t('系统音量')}
        style={progress(volume)} onChange={event => {
          const value = Number(event.target.value);
          setVolumeDraft(value);
          clearTimeout(volumeTimer.current);
          volumeTimer.current = setTimeout(() => void operate('volume', value), 150);
        }} />
      <output>{audio ? volume + '%' : '—'}</output>
      <button className="icon-button" type="button" disabled={!audio} aria-label={t(audio?.muted ? '取消静音' : '静音')}
        onClick={() => void operate('mute')}>{audio?.muted ? <VolumeX size={16} /> : <Volume2 size={16} />}</button>
    </div>
    <div className="system-media">
      {media ? <>
        <div className="system-media-top">
          <div className="system-media-text"><strong title={[media.title, media.artist].filter(Boolean).join(' · ')}>{media.title || t('正在播放的媒体')}</strong></div>
          <button type="button" className="icon-button" disabled={!media.previous} aria-label={t('上一首')} onClick={() => void operate('previous')}><SkipBack size={15} /></button>
          <button type="button" className="icon-button" disabled={!media.toggle} aria-label={t(media.playing ? '暂停' : '播放')} onClick={() => void operate('toggle')}>{media.playing ? <Pause size={16} /> : <Play size={16} />}</button>
          <button type="button" className="icon-button" disabled={!media.next} aria-label={t('下一首')} onClick={() => void operate('next')}><SkipForward size={15} /></button>
        </div>
        {duration > 0 && <div className="system-media-timeline">
          <span>{timestamp(position - media.start)}</span>
          <input type="range" min={media.start} max={media.end} step={0.1} value={position}
            aria-label={t('媒体播放进度')} disabled={!media.seek}
            style={progress(100 * (position - media.start) / duration)}
            onChange={event => setSeekDraft(Number(event.target.value))}
            onPointerUp={finishSeek} onPointerCancel={() => setSeekDraft(undefined)} onKeyUp={finishSeek} onBlur={finishSeek} />
          <span>{timestamp(duration)}</span>
        </div>}
      </> : <small>{t('暂无媒体播放')}</small>}
    </div>
    <div className="system-devices">
      <div className="system-device-title"><span>{t('设备电量')}</span>
        <button type="button" className="icon-button" aria-label={t('刷新设备电量')} title={t('刷新设备电量')}
          disabled={!isNative || scanningDevices} onClick={() => refreshDevices.current()}><RefreshCw size={12} /></button>
      </div>
      {devices?.length ? <ul>{devices.map(device => {
        const parts = device.parts;
        const pods = parts ? [parts.left, parts.right].filter(value => value !== null) : [];
        const level = pods.length ? Math.min(...pods) : parts?.case ?? device.percent;
        const name = device.nearby ? t('附近的 {0}', device.name) : device.name;
        const Icon = batteryIcon(device.name);
        const details = parts ? ([['左耳', parts.left], ['右耳', parts.right], ['充电盒', parts.case]] as const)
          .flatMap(([label, value]) => value === null ? [] : [t(label) + ' ' + value + '%']).join(' · ')
          : device.wired ? t('USB 有线供电')
          : level === null ? t('设备未报告电量') : device.estimated ? t('约 {0}%', level) : level + '%';
        const title = name + '\n' + (parts?.unconfirmed ? t('附近广播，未确认归属') + '\n' : '')
          + (device.stale ? t('上次读数') + ' · ' : '') + details;
        return <li key={device.id}>
          <span className="system-battery-ring" title={title} role="img" aria-label={title} style={progress(level ?? 0)}
            data-stale={device.stale} data-low={level !== null && level <= 20} data-unknown={level === null}><Icon size={15} /></span>
        </li>;
      })}</ul> : <small>{t(scanningDevices ? '正在读取设备电量…' : devices ? '暂无设备报告电量' : '设备电量暂不可用')}</small>}
    </div>
    <div className="system-uptime">{isNative && <PowerTimer active={active} now={now.getTime()}/>}<span>{t('系统已运行')}</span>
      <output>{uptime === undefined ? '—' : t('{0} 天 {1} 小时 {2} 分', Math.floor(minutes / 1440), Math.floor(minutes / 60) % 24, minutes % 60)}</output>
    </div>
    {message && <small role="status">{message}</small>}
    </div>
  </section>;
}
