import { invoke } from '@tauri-apps/api/core';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { emitTo, listen } from '@tauri-apps/api/event';
import { api, openNear } from '../bridge';
import { useApp } from '../store';
import { Check, ChevronRight, Clock3, Headphones, Mic, Moon, Power, Speaker, Volume2, VolumeX, X } from 'lucide-react';
import { t } from '../core/i18n';
import './desktop-tools.css';

function closePanel() { void api.closeSurface().catch(console.error); }

function Flyout({children}:{children:ReactNode}) {
  useEffect(()=>{
    const escape=(e:KeyboardEvent)=>{if(e.key==='Escape')closePanel()};
    window.addEventListener('blur',closePanel);
    document.addEventListener('keydown',escape);
    return ()=>{window.removeEventListener('blur',closePanel);document.removeEventListener('keydown',escape)};
  },[]);
  return <div className="tool-flyout" role="dialog">
    <button className="icon-button tool-close" aria-label={t('关闭')} onClick={closePanel}><X size={15}/></button>{children}
  </div>;
}

function useOpenPanel(surface:'audio-panel'|'power-panel') {
  const { notify }=useApp();
  return (button:HTMLElement)=>void openNear(surface,button.closest<HTMLElement>('.desk-widget')??button)
    .catch(()=>notify(t('无法打开窗口')));
}

type Mixer={devices:{id:string;name:string;input:boolean;selected:boolean}[];apps:{id:string;name:string;device:string;volume:number;muted:boolean}[]};
export function AudioPicker({active,name}:{active:boolean;name?:string|null}){
  const open=useOpenPanel('audio-panel');
  return <button className="system-volume-device audio-trigger" title={name||t('系统音量')} aria-haspopup="dialog"
    disabled={!active} onClick={e=>open(e.currentTarget)}><span>{name?.split(' (')[0]||t('系统音量')}</span><ChevronRight size={12}/></button>;
}

export function AudioPanel(){
  const [data,update]=useState<Mixer>();
  const [error,fail]=useState(false);
  const serial=useRef(0);
  const busy=useRef(false);
  const timer=useRef<ReturnType<typeof setTimeout>>(undefined);
  async function run(action='list',target='',value=0){
    const n=++serial.current;
    busy.current=true;
    try {const result=await invoke<Mixer>('audio_mixer',{action,target,value});
      if(n===serial.current){update(result);fail(false)}
    }catch{if(n===serial.current)fail(true)}
    finally{if(n===serial.current)busy.current=false}
  }
  useEffect(()=>{
    void run();
    const interval=setInterval(()=>{if(!busy.current&&!document.hidden) void run()},4000);
    return ()=>{clearInterval(interval);clearTimeout(timer.current)};
  },[]);
  return <Flyout>
      {[false,true].map(input=><div key={String(input)}><h4>{t(input?'输入设备':'输出设备')}</h4>
        {data?.devices.filter(d=>d.input===input).map(d=>{
          const Icon=input?Mic:/head|耳/i.test(d.name)?Headphones:Speaker;
          const parts=d.name.match(/^(.+?) \((.+)\)$/);
          return <button className="device-option" key={d.id} aria-pressed={d.selected} onClick={()=>void run('device',d.id)}>
            <Icon size={17}/><span>{parts?.[1]||d.name}<small>{parts?.[2]}</small></span>{d.selected&&<Check size={17}/>}</button>
        })}
        {data&&!data.devices.some(d=>d.input===input)&&<small>{t('暂无可用设备')}</small>}
      </div>)}
      <h4>{t('应用音量')}</h4>
      {data?.apps.map(a=><div className="app-volume system-info-content" key={a.id}>
        <span title={a.name+' · '+a.device}>{t(a.name)}</span>
        <input type="range" min="0" max="100" aria-label={a.name} value={a.volume}
          style={{'--system-progress':a.volume+'%'} as CSSProperties}
          onChange={e=>{const v=Number(e.target.value);++serial.current;busy.current=true;
            update({...data,apps:data.apps.map(x=>x.id===a.id?{...x,volume:v}:x)});
            clearTimeout(timer.current);timer.current=setTimeout(()=>void run('level',a.id,v),75)}}/>
        <output>{a.volume}%</output><button className="icon-button" aria-label={t(a.muted?'取消静音':'静音')+' '+a.name}
          onClick={()=>void run('mute',a.id)}>{a.muted?<VolumeX size={16}/>:<Volume2 size={16}/>}</button></div>)}
      {data&&!data.apps.length&&<small>{t('暂无音频会话')}</small>}
      {error&&<small role="alert">{t('音频设备或应用不可用')}</small>}
    </Flyout>;
}

type Timer={kind?:'sleep'|'shutdown';at?:number;failed?:boolean};
function timerCaption(timer:Timer,now:number){
  const left=Math.max(0,Math.ceil(((timer.at||now)-now)/1000));
  return timer.at?t(timer.kind==='sleep'?'睡眠':'关机')+' '+[Math.floor(left/3600),Math.floor(left/60)%60,left%60].map(n=>String(n).padStart(2,'0')).join(':'):t('电源定时');
}

export function PowerTimer({active,now}:{active:boolean;now:number}){
  const [timer,setTimer]=useState<Timer>({});
  const open=useOpenPanel('power-panel');
  const expired=!!timer.at&&now>=timer.at;
  useEffect(()=>{
    if(!active)return;
    let live=true;
    let updated=false;
    const off=listen<Timer>('power-timer-changed',({payload})=>{if(live){updated=true;setTimer(payload)}});
    void invoke<Timer>('power_timer',{action:'status',minutes:0}).then(result=>{
      if(live&&!updated)setTimer(result);
    }).catch(console.error);
    return ()=>{live=false;void off.then(stop=>stop())};
  },[active,expired]);
  return <button className="timer-trigger" aria-haspopup="dialog" disabled={!active} onClick={e=>open(e.currentTarget)}>
    <Clock3 size={13}/>{timer.failed?t('定时执行失败'):timerCaption(timer,now)}</button>;
}

export function PowerPanel(){
  const [timer,setTimer]=useState<Timer>({});
  const [now,setNow]=useState(Date.now);
  const [kind,choose]=useState<'sleep'|'shutdown'>('sleep');
  const [minutes,change]=useState('30');
  const [error,fail]=useState(false);
  const [busy,wait]=useState(true);
  async function run(action:string){
    wait(true);
    try{
      const result=await invoke<Timer>('power_timer',{action,minutes:action===kind?Number(minutes):0});
      setTimer(result);fail(false);
      if(action!=='status'){
        await emitTo('quick','power-timer-changed',result);
        closePanel();
      }
    }
    catch{fail(true)}finally{wait(false)}
  }
  const expired=!!timer.at&&now>=timer.at;
  useEffect(()=>{void run('status')},[expired]);
  useEffect(()=>{
    if(!timer.at)return;
    const interval=setInterval(()=>setNow(Date.now()),1000);
    return ()=>clearInterval(interval);
  },[timer.at]);
  const caption=timerCaption(timer,now);
  return <Flyout>
      <h4>{t('电源定时')}</h4>
      {timer.at?<><p>{caption} · {new Date(timer.at).toLocaleTimeString()}</p>
        <button className="button" disabled={busy||expired} onClick={()=>void run('cancel')}>{t('取消定时')}</button></>:<>
        <div className="timer-actions"><button aria-pressed={kind==='sleep'} onClick={()=>choose('sleep')}><Moon size={15}/>{t('睡眠')}</button>
        <button aria-pressed={kind==='shutdown'} onClick={()=>choose('shutdown')}><Power size={15}/>{t('关机')}</button></div>
        <form onSubmit={e=>{e.preventDefault();if(!busy)void run(kind)}}>
          <label>{t('延时（分钟）')}<input type="number" min="1" max="1440" required value={minutes} onChange={e=>change(e.target.value)}/></label>
          <button className="button primary" disabled={busy}>{t(kind==='sleep'?'确认定时睡眠':'确认定时关机')}</button></form>
        <small>{kind==='shutdown'&&t('请先保存工作。')}{t('退出 PaneDuo 将取消定时。')}</small></>}
      {error&&<p role="alert">{t('请重新打开面板检查定时状态')}</p>}
    </Flyout>;
}
