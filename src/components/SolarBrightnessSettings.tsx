import { useEffect, useState } from 'react';
import { api, type MonitorStatus } from '../bridge';
import { daylightFraction, solarBrightnessTarget, solarDay } from '../core/solar-brightness';
import { t } from '../core/i18n';
import { osdScreenNumber, orderOsdMonitors } from '../core/screen-number';
import type { Settings } from '../core/types';
import { useApp } from '../store';

const cities = [
  ['厦门', 24.4798, 118.0894], ['北京', 39.9042, 116.4074], ['上海', 31.2304, 121.4737],
  ['广州', 23.1291, 113.2644], ['深圳', 22.5431, 114.0579], ['成都', 30.5728, 104.0668],
  ['香港', 22.3193, 114.1694], ['新加坡', 1.3521, 103.8198], ['东京', 35.6762, 139.6503],
  ['首尔', 37.5665, 126.978], ['大阪', 34.6937, 135.5023], ['曼谷', 13.7563, 100.5018],
  ['吉隆坡', 3.139, 101.6869], ['雅加达', -6.2088, 106.8456],
  ['伦敦', 51.5072, -.1276], ['巴黎', 48.8566, 2.3522], ['柏林', 52.52, 13.405],
  ['罗马', 41.9028, 12.4964], ['马德里', 40.4168, -3.7038],
  ['纽约', 40.7128, -74.006], ['洛杉矶', 34.0522, -118.2437], ['旧金山', 37.7749, -122.4194],
  ['多伦多', 43.6532, -79.3832],
  ['悉尼', -33.8688, 151.2093], ['奥克兰', -36.8485, 174.7633],
] as const;

type Solar = Settings['solarBrightness'];

export function SolarBrightnessSettings({ config, update }: { config: Solar; update: (config: Solar) => void }) {
  const { displays, isNative } = useApp();
  const [lat, setLat] = useState(String(config.latitude ?? ''));
  const [lon, setLon] = useState(String(config.longitude ?? ''));
  const [monitors, setMonitors] = useState<MonitorStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let active = true;
    setLoading(true);
    void api.monitors().then(items => {
      if (active) { setMonitors(items); setFailed(false); }
    }).catch(() => { if (active) setFailed(true); }).finally(() => { if (active) setLoading(false); });
    const off = api.onSolarBrightness(changes => {
      if (!active) return;
      setMonitors(previous => previous.map(monitor => changes.find(change => change.id === monitor.id) ?? monitor));
    });
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => { active=false; off(); clearInterval(timer); };
  }, [displays]);

  const valid = !!lat.trim() && !!lon.trim() && Math.abs(Number(lat))<=90 && Math.abs(Number(lon))<=180;
  const changed = config.latitude!==Number(lat) || config.longitude!==Number(lon);
  const date = new Date(now);
  const event = config.latitude===null || config.longitude===null ? null : solarDay(date,config.latitude,config.longitude);
  const daylight = config.enabled && config.latitude!==null && config.longitude!==null
    ? daylightFraction(date,config.latitude,config.longitude,config.transition) : null;
  const time = (value:number) => new Date(value).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
  const changeProfile=(id:string, field:'day'|'night', value:number) => {
    const profile=config.monitors[id] ?? {day:75,night:35};
    update({...config,monitors:{...config.monitors,[id]:{...profile,[field]:value}}});
  };
  const ordered = orderOsdMonitors(monitors, displays);
  return <section className="prefs-rows solar-settings">
    <div className="preferences-row"><span>{t('日出日落自动亮度')}</span>
      <button className={'toggle'+(config.enabled?' on':'')} type="button" role="switch" aria-label={t('日出日落自动亮度')}
        aria-checked={config.enabled} disabled={!isNative || (!config.enabled && (config.latitude===null || config.longitude===null))}
        onClick={()=>update({...config,enabled:!config.enabled})}><span /></button>
    </div>
    <p className="muted">{t('使用保存的经纬度离线计算。手动调节亮度后，该屏暂停自动调节两小时。')}</p>
    <form className="preferences-row solar-location" onSubmit={event=>{
      event.preventDefault();
      if (valid) update({...config,latitude:Number(lat),longitude:Number(lon)});
    }}>
      <label>{t('预设城市')}<select value="" onChange={event=>{
        const city=cities.find(([name])=>name===event.target.value);
        if(city){setLat(String(city[1]));setLon(String(city[2]));}
      }}><option value="">{t('选择城市')}</option>{cities.map(([name])=><option key={name} value={name}>{t(name)}</option>)}</select></label>
      <label>{t('纬度')}<input type="number" min="-90" max="90" step="any" value={lat} onChange={event=>setLat(event.target.value)} /></label>
      <label>{t('经度')}<input type="number" min="-180" max="180" step="any" value={lon} onChange={event=>setLon(event.target.value)} /></label>
      <button type="submit" className="button solar-save" disabled={!valid || !changed}>
        {t(valid && !changed ? '已保存' : '保存位置')}
      </button>
    </form>
    {event && <div className="preferences-row"><span>{t('今天的日出与日落')}</span><span>
      {'daylight' in event ? t(event.daylight?'全天日照':'全天无日出') : t('日出 {0} · 日落 {1}',time(event.sunrise),time(event.sunset))}
    </span></div>}
    <label className="preferences-row"><span>{t('日出和日落的过渡时长')}</span>
      <select value={config.transition} onChange={event=>update({...config,transition:Number(event.target.value)})}>
        {[30,60,90,120].map(value=><option key={value} value={value}>{t('{0} 分钟',value)}</option>)}
      </select>
    </label>
    <h2>{t('逐屏亮度目标')}</h2>
    {loading && !ordered.length && <p role="status">{t('读取中…')}</p>}
    {failed && <p role="status">{t('无法读取显示器')}</p>}
    {!loading && !failed && !ordered.length && <p>{t('无可控显示器')}</p>}
    {ordered.map(monitor=>{
      const number=osdScreenNumber(monitor.id, displays);
      const profile=config.monitors[monitor.id];
      const paused=Math.max(config.pausedUntil['*']??0,config.pausedUntil[monitor.id]??0);
      const target = profile && daylight!==null ? solarBrightnessTarget(profile,daylight) : null;
      return <div className="preferences-row solar-monitor" key={monitor.id}>
        <span>{number===undefined?monitor.name:t('屏幕 {0}',number)+' · '+monitor.name}
          {monitor.brightness===null && <small>{t('亮度不可调')}</small>}
          {monitor.hdr && <small>{t('HDR 开启时跳过')}</small>}
          {paused>now && <small>{t('自动调节暂停至 {0}',time(paused))}</small>}
          {target!==null && monitor.brightness!==null && !monitor.hdr && paused<=now &&
            <small>{t('当前 {0}% · 自动目标 {1}%',monitor.brightness,target)}</small>}
        </span>
        <label>{t('加入自动调节')}<input type="checkbox" checked={!!profile} disabled={monitor.brightness===null}
          onChange={event=>{
            const monitors={...config.monitors};
            if(event.target.checked)monitors[monitor.id]={day:75,night:35};else delete monitors[monitor.id];
            update({...config,monitors});
          }} /></label>
        {(['day','night'] as const).map(field=><label key={field}>{t(field==='day'?'白天亮度':'夜间亮度')}
          <input key={monitor.id+field+(profile?.[field]??'')} type="number" min={5} max={100} defaultValue={profile?.[field]??(field==='day'?75:35)}
            disabled={!profile} onBlur={event=>{
              const input=event.currentTarget;
              if(input.value && Number.isFinite(input.valueAsNumber) && profile){
                const value=Math.max(5,Math.min(100,Math.round(input.valueAsNumber)));
                if(value!==profile[field])changeProfile(monitor.id,field,value);
                input.value=String(value);
              }else if(profile) input.value=String(profile[field]);
            }} onKeyDown={event=>{if(event.key==='Enter')event.currentTarget.blur();}} />%</label>)}
      </div>;
    })}
  </section>;
}
