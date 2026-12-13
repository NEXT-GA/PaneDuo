import { useEffect, useState } from 'react';
import { getCurrentWindow, PhysicalPosition } from '@tauri-apps/api/window';
import { api } from '../bridge';
import { t } from '../core/i18n';
import type { Reminder } from '../core/types';
import { useApp } from '../store';
import { ReminderCatDrawing } from './ReminderCatDrawing';
import { CAT_CHASE_SECONDS, CAT_WALK_MAX_SECONDS, CAT_WALK_MIN_SECONDS, type CatPose } from './reminderCatScene';
import './cat-reminder.css';

async function enterAlongTaskbar(signal: AbortSignal, begin?: () => void) {
  const params = new URLSearchParams(location.search);
  const [startX, startY, endX, endY] = ['startX', 'startY', 'endX', 'endY'].map(key => Number(params.get(key)));
  const window = getCurrentWindow();
  const position = (x: number, y: number) => window.setPosition(new PhysicalPosition(Math.round(x), Math.round(y)));
  if (!begin) {
    await position(endX,endY);
    return;
  }
  await position(startX, startY);
  if (signal.aborted) return;
  begin();
  const start = performance.now();
  const distance = Math.abs(endX - startX) / (globalThis.devicePixelRatio || 1);
  const duration = Math.max(CAT_WALK_MIN_SECONDS, Math.min(CAT_WALK_MAX_SECONDS, distance / 124)) * 1000;
  while (!signal.aborted) {
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    if (signal.aborted) return;
    const progress = Math.min(1, (performance.now() - start) / duration);
    // Ease the first and last steps with an almost constant pace in between.
    const ease = progress - .085 * Math.sin(2 * Math.PI * progress);
    await position(startX + (endX - startX) * ease, startY + (endY - startY) * ease);
    if (progress === 1) break;
  }
}

function CatSpeechBubble({ side, title }: {side: boolean; title: string}) {
  const outline = side
    ? 'M 87,75 C 73,95 43,99 21,91 C -2,83 -3,51 7,31 C 21,2 55,0 74,12 C 89,22 94,43 91,59 C 94,66 97,69 100,70 C 96,75 91,77 87,75 Z'
    : 'M 44,91 C 20,93 5,82 3,60 C -1,32 12,12 32,7 C 54,0 81,7 93,26 C 103,45 97,68 85,79 C 77,87 68,90 60,91 C 57,95 55,98 50,100 C 50,97 47,94 44,91 Z';
  return <div className="cat-reminder-bubble" role="status">
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <path d={outline} vectorEffect="non-scaling-stroke" />
    </svg>
    <div>{title}</div>
  </div>;
}

export function CatReminder({ peek }: { peek: boolean }) {
  const { state, dispatch, notify } = useApp();
  const [reminder, setReminder] = useState<Reminder | null>(null);
  const [pose, setPose] = useState<CatPose | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [systemQuiet,setSystemQuiet] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  const reduced = state.settings.reduceMotion || systemQuiet;
  const reminderId = reminder?.id;

  useEffect(() => {
    const preference = matchMedia('(prefers-reduced-motion: reduce)');
    const changed = () => setSystemQuiet(preference.matches);
    preference.addEventListener('change',changed);
    return () => preference.removeEventListener('change',changed);
  }, []);

  useEffect(() => {
    let active = true;
    void api.getReminder().then(value => { if (active) setReminder(value); }).catch(console.error);
    const unsubscribe = api.onReminder(setReminder);
    return () => { active = false; unsubscribe(); };
  }, []);

  useEffect(() => {
    if (!reminderId) return;
    const motion = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const repeat = (animated: CatPose, speaking: CatPose, interval: number) => {
      if (motion.signal.aborted) return;
      setPose(animated);
      timer = setTimeout(() => {
        setPose(speaking);
        timer = setTimeout(() => repeat(peek ? 'hide' : 'reprise', speaking, interval), 4700);
      }, interval);
    };
    if (reduced) {
      setPose(peek ? 'peek' : 'speak');
      if (!peek) void enterAlongTaskbar(motion.signal).catch(console.error);
    }
    else if (peek) {
      setPose('peek');
      timer = setTimeout(() => repeat('hide', 'peek', 340), 4700);
    }
    else {
      setPose(null);
      void enterAlongTaskbar(motion.signal, () => setPose('run'))
        .catch(console.error)
        .then(() => repeat('spin', 'speak', CAT_CHASE_SECONDS * 1000));
    }
    return () => { motion.abort(); clearTimeout(timer); };
  }, [peek, reduced, reminderId]);

  if (reminder?.kind !== 'task' || !pose) return null;
  const speaking = pose === 'speak' || pose === 'peek';
  async function confirm() {
    if (!reminder || confirming) return;
    setConfirming(true);
    try {
      await dispatch({ type: 'reminder.dismiss', reminder });
      setReminder(current => current?.id === reminder.id ? null : current);
    } catch (error) {
      console.error(error);
      notify(t('操作失败'));
    } finally { setConfirming(false); }
  }
  return <section className="cat-reminder" data-pose={pose} data-peek={peek} data-quiet={reduced}>
    {speaking && <CatSpeechBubble side={peek} title={reminder.title} />}
    <button type="button" className="cat-reminder-character" aria-label={t('确认提醒')}
      title={t('确认提醒')} disabled={confirming} onClick={() => void confirm()}>
      <ReminderCatDrawing pose={pose} quiet={reduced} />
    </button>
  </section>;
}
