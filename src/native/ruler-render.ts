// @ts-nocheck
import { emitTo } from '@tauri-apps/api/event';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import './ruler.css';
const params=new URLSearchParams(location.search);
let origin=Number(params.get('origin'));
window.ruler={move:(delta,startOrigin)=>emitTo('controller','ruler-move',{id:params.get('id'),axis:params.get('axis'),value:startOrigin-delta})};

let current, drag;
window.draw = (side, offset, size) => {
  current = { side, offset, size };
  if (!drag) drawTicks(side, offset, size);
};
function drawTicks(side, offset, size) {
  document.body.className = side;
  const vertical = side === 'left' || side === 'right';
  const ticks = document.createDocumentFragment();
  for(let mm=Math.ceil(offset/10)*10;mm<offset+size;mm+=10){
    const tick=document.createElement('div');
    const major=mm%50===0;
    tick.className='tick'+(major?' major':'');
    tick.style[vertical?'top':'left']=(mm-offset)/size*100+'%';
    if(major){const label=document.createElement('b');label.textContent=mm;tick.append(label);}
    ticks.append(tick);
  }
  document.body.replaceChildren(ticks);
}
const coordinate = (event, vertical) => vertical ? event.clientY : event.clientX;
document.body.addEventListener('pointerdown', event => {
  if (!current || drag || event.button !== 0) return;
  const { side, offset, size } = current;
  const vertical = side === 'left' || side === 'right';
  drag = { side, offset, size, vertical, start: coordinate(event, vertical), id: event.pointerId,
    span: vertical ? innerHeight : innerWidth, origin };
  document.body.setPointerCapture(event.pointerId);
});
function delta(event) {
  return (coordinate(event, drag.vertical) - drag.start) * drag.size / drag.span;
}
document.body.addEventListener('pointermove', event => {
  if (drag?.id === event.pointerId) drawTicks(drag.side, drag.offset - delta(event), drag.size);
});
document.body.addEventListener('pointerup', event => {
  if (drag?.id !== event.pointerId) return;
  const distance = delta(event);
  const startOrigin = drag.origin;
  drag = undefined;
  if (Math.abs(distance) >= 0.05) void window.ruler.move(distance, startOrigin).catch(console.error);
  else drawTicks(current.side, current.offset, current.size);
});
document.body.addEventListener('lostpointercapture', () => {
  if (!drag) return;
  drag = undefined;
  drawTicks(current.side, current.offset, current.size);
});

window.draw(params.get('side'),Number(params.get('offset')),Number(params.get('size')));
const rulerWindow = getCurrentWindow();
void rulerWindow.listen('ruler-ticks', ({payload})=>{
  origin=payload.origin;
  window.draw(current.side,payload.offset,payload.size);
}).then(()=>invoke('window_action',{label:rulerWindow.label,action:'show',payload:false}));
