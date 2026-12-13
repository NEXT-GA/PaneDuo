import { useLayoutEffect, useRef, useState } from 'react';
import { fitDock } from '../core/dock-fit';

export function useDockFit(names:string[], apps:number, enabled:boolean) {
  const lane = useRef<HTMLDivElement>(null);
  const [fit,setFit] = useState(()=>fitDock(0,[],0));
  const key = JSON.stringify(names);
  useLayoutEffect(()=>{
    const el=lane.current;
    if(!enabled || !el) return;
    const ctx=document.createElement('canvas').getContext('2d')!;
    const labels:string[]=JSON.parse(key);
    function update(){
      if(!el?.clientWidth) return;
      const font=getComputedStyle(el.querySelector('button') ?? el);
      ctx.font=font.fontWeight+' 12px '+font.fontFamily;
      setFit(fitDock(el.clientWidth,labels.map(name=>ctx.measureText(name).width+2),apps));
    }
    update();
    const observer=new ResizeObserver(update);
    observer.observe(el);
    document.fonts.addEventListener('loadingdone',update);
    return ()=>{observer.disconnect();document.fonts.removeEventListener('loadingdone',update)};
  },[key,apps,enabled]);
  return {lane,fit};
}
