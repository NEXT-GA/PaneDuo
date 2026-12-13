import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { currentLanguage } from '../core/i18n';

function dateKey(date: Date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0')].join('-');
}

export function TaskCalendar({ anchor, value, onSave, onClose }: {
  anchor?: HTMLElement;
  value: string;
  onSave: (value: string) => void | Promise<void>;
  onClose: () => void;
}) {
  const today = new Date();
  const initial = value ? new Date(value) : today;
  const [day, setDay] = useState(value.slice(0, 10));
  const [time, setTime] = useState(value.slice(11, 16) === '00:00' ? '' : value.slice(11, 16));
  const [month, setMonth] = useState(() => new Date(initial.getFullYear(), initial.getMonth(), 1));
  const panel = useRef<HTMLDivElement>(null);
  const locale = currentLanguage();
  const english = locale === 'en';
  const text = (zh: string, en: string) => english ? en : zh;

  useLayoutEffect(() => {
    const popup = panel.current;
    if (!popup || !anchor) return;
    const target = anchor;
    function position() {
      if (!popup) return;
      const bounds = target.getBoundingClientRect();
      const width = popup.offsetWidth;
      const height = popup.offsetHeight;
      const below = bounds.bottom + 6;
      const above = bounds.top - height - 6;
      popup.style.left = Math.max(8, Math.min(innerWidth - width - 8, bounds.right - width)) + 'px';
      popup.style.top = Math.max(8, Math.min(innerHeight - height - 8,
        below + height <= innerHeight - 8 || above < 8 ? below : above)) + 'px';
    }
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !popup?.contains(event.target) && !target.contains(event.target)) onClose();
    }
    function keyboard(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        target.focus();
      }
    }
    position();
    popup.querySelector('button')?.focus({ preventScroll: true });
    const resize = new ResizeObserver(position);
    resize.observe(popup);
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', keyboard, true);
    return () => {
      resize.disconnect();
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('keydown', keyboard, true);
    };
  }, [anchor, onClose]);

  function choose(date: Date) {
    setDay(dateKey(date));
    setMonth(new Date(date.getFullYear(), date.getMonth(), 1));
  }

  function quick(offset: number) {
    choose(new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset));
  }

  async function save() {
    await onSave(day ? day + 'T' + (time || '00:00') : '');
    onClose();
    anchor?.focus();
  }

  const padding = (month.getDay() + 6) % 7;
  const year = month.getFullYear();
  const monthIndex = month.getMonth();
  const days = new Date(year, monthIndex + 1, 0).getDate();
  const weekdays = english ? ['M','T','W','T','F','S','S'] : ['一','二','三','四','五','六','日'];

  return createPortal(<div ref={panel} className={anchor ? "task-calendar" : "task-calendar standalone-calendar"} onKeyDown={event => { if (!anchor && event.key === "Escape") onClose(); }} role="dialog" aria-label={text('提醒时间', 'Reminder date')}>
    <div className="calendar-actions">
      <button onClick={() => quick(0)}>{text('今天', 'Today')}</button>
      <button onClick={() => quick(1)}>{text('明天', 'Tomorrow')}</button>
      <button onClick={() => quick(7 - paddingFor(today))}>{text('下周一', 'Next Mon')}</button>
      <button aria-pressed={!day} onClick={() => { setDay(''); setTime(''); }}>{text('不设日期', 'No date')}</button>
    </div>
    <div className="calendar-month"><strong>{month.toLocaleDateString(locale, { year: 'numeric', month: 'long' })}</strong>
      <button className="icon-button" aria-label={text('上个月', 'Previous month')} onClick={() => setMonth(new Date(year, monthIndex - 1, 1))}><ChevronLeft size={16} /></button>
      <button className="icon-button" aria-label={text('下个月', 'Next month')} onClick={() => setMonth(new Date(year, monthIndex + 1, 1))}><ChevronRight size={16} /></button>
    </div>
    <div className="calendar-days">
      {weekdays.map((title, index) => <span key={index}>{title}</span>)}
      {Array.from({ length: padding }, (_, index) => <i key={'blank-' + index} />)}
      {Array.from({ length: days }, (_, index) => {
        const date = new Date(year, monthIndex, index + 1);
        const key = dateKey(date);
        return <button key={key} aria-label={date.toLocaleDateString(locale)} aria-pressed={day === key}
          aria-current={key === dateKey(today) ? 'date' : undefined} onClick={() => choose(date)}>{index + 1}</button>;
      })}
    </div>
    <div className="calendar-actions calendar-time">
      <button aria-pressed={!time} onClick={() => { if (!day) choose(today); setTime(''); }}>{text('全天', 'All day')}</button>
      {['09:00', '18:00'].map(hour => <button key={hour} aria-pressed={time === hour}
        onClick={() => { if (!day) choose(today); setTime(hour); }}>{hour}</button>)}
      <input aria-label={text('自定义时间', 'Custom time')} type="time" value={time}
        onChange={event => { if (!day) choose(today); setTime(event.target.value); }} />
    </div>
    <div className="calendar-footer">
      <button onClick={() => setTime('')} disabled={!time}>{text('清除时间', 'Clear time')}</button>
      {!anchor && <button onClick={onClose}>{text('取消', 'Cancel')}</button>}
      <button className="button primary" onClick={() => void save().catch(console.error)}>{text('完成', 'Done')}</button>
    </div>
  </div>, document.body);
}

function paddingFor(date: Date) {
  return (date.getDay() + 6) % 7;
}
