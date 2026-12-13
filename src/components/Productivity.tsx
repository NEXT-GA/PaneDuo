import { useFrostedPanes } from '../native/use-frosted-panes';
import { WindowResizeGrips } from './WindowResizeGrips';
import { currentLanguage, t } from '../core/i18n';
import { TaskCalendar } from './TaskCalendar';
import { CalendarDays } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Bell, BellRing, Check, ChevronRight, CircleCheck, Coffee, Expand, Flag, Globe2, Leaf, ListTodo, Maximize2, Pause, Pin, PinOff, Play, Plus, RotateCcw, Settings2, Square, StickyNote, Timer, Trash2, X } from 'lucide-react';
import { useApp } from '../store';
import { api, openNear } from '../bridge';
import type { Note, NoteColor, Reminder, Task } from '../core/types';
import { noteColors } from '../core/types';
import { isFocusActive } from '../core/model';
import '../productivity.css';

const noteColorNames: Record<NoteColor, string> = {
  cream: '黄色', sage: '绿色', blue: '雾蓝', rose: '淡玫瑰', lavender: '薰衣草紫', peach: '蜜桃橙',
  black: '黑色', white: '白色',
};
const noteViews = { edit: '编辑', plain: '常规预览', markdown: 'Markdown 预览' } as const;
const NoteMarkdown = lazy(() => import('./NoteMarkdown'));
const uid = () => crypto.randomUUID();

export function formatTimer(seconds: number) {
  return `${Math.floor(Math.max(0, seconds) / 60).toString().padStart(2, '0')}:${Math.floor(Math.max(0, seconds) % 60).toString().padStart(2, '0')}`;
}

function dueLabel(timestamp: number | null) {
  if (!timestamp) return t('未设提醒');
  const date = new Date(timestamp);
  const today = new Date();
  const time = date.getHours() || date.getMinutes() ? date.toLocaleTimeString(currentLanguage(), { hour: '2-digit', minute: '2-digit', hour12: false }) : '';
  if (date.toDateString() === today.toDateString()) return t("今天 {0}", time);
  const tomorrow = new Date(today); tomorrow.setDate(today.getDate() + 1);
  if (date.toDateString() === tomorrow.toDateString()) return t("明天 {0}", time);
  return t("{0}月{1}日 {2}", date.getMonth() + 1, date.getDate(), time);
}

function toLocalInput(timestamp: number | null) {
  if (!timestamp) return '';
  const date = new Date(timestamp);
  const localDate = new Date(timestamp - date.getTimezoneOffset() * 60_000);
  return localDate.toISOString().slice(0, 16);
}

function useNoteDraft(note: Note) {
  const { dispatch } = useApp();
  const [draft, setDraft] = useState({ title: note.title, body: note.body });
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const pending = useRef<typeof draft | null>(null);
  const revision = useRef(0);
  const lastSave = useRef<Promise<boolean>>(Promise.resolve(true));
  const dispatchRef = useRef(dispatch);
  dispatchRef.current = dispatch;

  useEffect(() => {
    if (!pending.current) setDraft({ title: note.title, body: note.body });
  }, [note.title, note.body]);

  function update(changes: Partial<typeof draft>) {
    const next = { ...draft, ...changes };
    setDraft(next); pending.current = next; setSaving(true); setSaveFailed(false);
    const currentRevision = ++revision.current;
    // Submit each edit before a native window can be closed; saving is owned by the main process.
    lastSave.current = dispatchRef.current({ type: 'note.update', id: note.id, changes }).then(() => {
      if (currentRevision === revision.current) { pending.current = null; setSaving(false); }
      return true;
    }).catch(() => { if (currentRevision === revision.current) { setSaving(false); setSaveFailed(true); } return false; });
  }
  return { draft, update, saving, saveFailed, flush: () => lastSave.current };
}

function NoteCard({ note, editing, onEdit, onOpen }: {
  note: Note; editing: boolean; onEdit: () => void; onOpen: (anchor: HTMLElement) => void;
}) {
  const { dispatch } = useApp();
  const { draft, update, saving, saveFailed, flush } = useNoteDraft(note);
  const [confirmDelete, setConfirmDelete] = useState(false);
  return <article data-context-row className={`p-note-card p-paper-${note.color}`}>
    <span aria-hidden="true" className={`note-material p-paper-${note.color}`} />
    <div className="p-note-topline"><div className="p-note-tools" data-context-actions>
      <button className="icon-button" title={t('打开独立便签')} aria-label={t("打开独立便签 {0}", note.title)} onClick={async event => {
        const anchor = event.currentTarget;
        if (await flush() && anchor.isConnected) onOpen(anchor);
      }}><Maximize2 size={14} /></button>
      <button className={`icon-button ${note.stackPinned ? 'p-is-pinned' : ''}`}
        title={t(note.stackPinned ? '取消组件内置顶' : '组件内置顶')} aria-label={t(note.stackPinned ? '取消组件内置顶' : '组件内置顶')} aria-pressed={!!note.stackPinned}
        onClick={() => void dispatch({ type: 'note.update', id: note.id, changes: { stackPinned: !note.stackPinned } })}>
        <Pin size={14} fill={note.stackPinned ? 'currentColor' : 'none'} />
      </button>
    </div></div>
    {editing ? <>
      <input className="p-note-title" aria-label={t('便签标题')} placeholder={t('标题')} maxLength={100}
        value={draft.title} onChange={event => update({ title: event.target.value })} />
      <textarea autoFocus className="p-note-body" aria-label={t('便签内容')} placeholder={t('便签内容')}
        value={draft.body} onChange={event => update({ body: event.target.value })} />
    </> : <button type="button" className="p-note-preview" onClick={onEdit}>
      <strong>{note.title || t('无标题')}</strong>
      <span>{note.body || t('便签内容')}</span>
    </button>}
    <div className="p-note-footer">
      {editing && <span className="p-save-status" role="status">{saveFailed ? t('未保存') : saving ? t('保存中…') : t('自动保存')}</span>}
      <button data-context-action={t('删除便签')} className="icon-button" aria-label={t('删除便签')} onClick={() => setConfirmDelete(true)}><Trash2 size={14} /></button>
    </div>
    {confirmDelete && <div className="p-delete-confirm"><span>{t('删除这张便签？')}</span><button className="button subtle" onClick={() => setConfirmDelete(false)}>{t('保留')}</button><button className="button p-danger" onClick={() => void dispatch({ type: 'note.delete', id: note.id })}>{t('删除')}</button></div>}
  </article>;
}

function TaskEditor({ task, onClose, external = false }: { task?: Task; onClose: () => void; external?: boolean }) {
  const { state, dispatch } = useApp();
  const [title, setTitle] = useState(task?.title || '');
  const [due, setDue] = useState(toLocalInput(task?.dueAt ?? null));
  const [dateAnchor, setDateAnchor] = useState<HTMLElement | null>(null);
  const closeDate = useCallback(() => setDateAnchor(null), []);
  useEffect(() => external ? api.onTaskDate(setDue) : undefined, [external]);
  const workspaceId = task?.workspaceId ?? null;
  const [important, setImportant] = useState(task?.important || false);
  const [error, setError] = useState('');
  const dialogRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      if (event.key === 'Tab') {
        const elements = dialogRef.current?.querySelectorAll<HTMLElement>('button, input, select, textarea, [tabindex="0"]');
        if (!elements?.length) return;
        const first = elements[0], last = elements[elements.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    };
    window.addEventListener('keydown', handleKey); return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);
  return <div className={external ? "p-task-window" : "p-modal-backdrop"} onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}><section ref={dialogRef} className="p-task-modal" role="dialog" aria-modal="true" aria-labelledby="p-task-dialog-title">
    <div className="p-modal-header"><div><h2 id="p-task-dialog-title">{task ? t('编辑待办') : t('添加待办')}</h2></div><button className="icon-button" aria-label={t('关闭')} onClick={onClose}><X size={20} /></button></div>
    <form onSubmit={async event => { event.preventDefault(); if (!title.trim()) { setError(t('请输入待办内容')); return; } const dueAt = due ? new Date(due).getTime() : null; if (dueAt !== null && !Number.isFinite(dueAt)) { setError(t('请选择有效的提醒时间')); return; } const values = { title: title.trim(), dueAt, workspaceId: workspaceId || null, important, remindedAt: null }; await dispatch(task ? { type: 'task.update', id: task.id, changes: values } : { type: 'task.add', task: { id: uid(), ...values, completed: false } }); onClose(); }}>
      <label>{t('待办内容')}<input autoFocus value={title} onChange={e => { setTitle(e.target.value); setError(''); }} maxLength={200} placeholder={t('待办内容')} /></label>
      <button type="button" className="button task-edit-date" aria-expanded={!!dateAnchor}
        onClick={event => external ? void openNear("task-date", event.currentTarget, due || "none").catch(console.error) : setDateAnchor(dateAnchor ? null : event.currentTarget)}><CalendarDays size={15} />
        {due ? dueLabel(new Date(due).getTime()) : t('提醒时间')}</button>
      {dateAnchor && <TaskCalendar anchor={dateAnchor} value={due} onSave={setDue} onClose={closeDate} />}
      <label className="p-checkbox-label"><input type="checkbox" checked={important} onChange={e => setImportant(e.target.checked)} /><div><strong>{t('重要提醒')}</strong></div></label>
      {error && <p className="p-error" role="alert">{error}</p>}
      <div className="p-modal-footer"><button type="button" className="button subtle" onClick={onClose}>{t('取消')}</button><button className="button primary" type="submit">{task ? t('保存修改') : t('添加待办')}</button></div>
    </form>
  </section></div>;
}

export function TaskEditorSurface({ id }: { id: string }) {
  const { state } = useApp();
  const task = state.tasks.find(item => item.id === id);
  return task ? <TaskEditor task={task} external onClose={closeTaskSurface} /> : null;
}

function closeTaskSurface() { void api.closeSurface().catch(console.error); }

export function NotesTasksPage({ initialTab = 'notes', createTask = false, standalone = false }: { initialTab?: 'notes' | 'tasks'; createTask?: boolean; standalone?: boolean } = {}) {
  const { state, dispatch, isNative, notify } = useApp();
  const [tab, setTab] = useState<'notes' | 'tasks'>(initialTab);
  
  const [editor, setEditor] = useState<Task | 'new' | null>(createTask ? 'new' : null);
  const [draftTask, setDraftTask] = useState('');
  const [due, setDue] = useState('');
  const [calendarAnchor, setCalendarAnchor] = useState<HTMLElement | null>(null);
  const closeCalendar = useCallback(() => setCalendarAnchor(null), []);
  useEffect(() => isNative ? api.onTaskDate(setDue) : undefined, [isNative]);
  const [selectedNote, setSelectedNote] = useState('');
  const [deleteTask, setDeleteTask] = useState<string | null>(null);
  const workspace = state.workspaces.find(w => w.id === state.activeWorkspaceId);
  const notes = state.notes;
  const pinnedNotes = notes.filter(note => note.stackPinned).reverse();
  const unpinnedNotes = notes.filter(note => !note.stackPinned);
  const front = notes.find(note => note.id === selectedNote) ?? pinnedNotes[0] ?? unpinnedNotes.at(-1);
  const orderedNotes = [...pinnedNotes, ...unpinnedNotes.filter(note => note.id !== front?.id),
    ...(front && !front.stackPinned ? [front] : [])];
  const tasks = state.tasks;
  const pending = tasks.filter(t => !t.completed).sort((a, b) => (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity));
  const completed = tasks.filter(t => t.completed);
  const openNote = (id: string, anchor: HTMLElement) => {
    void openNear('note', anchor, id).catch(() => notify(t('无法打开窗口')));
  };
  const addNote = async () => {
    const id = uid();
    const color = notes.at(-1)?.color === 'white' ? 'black' : 'white';
    await dispatch({ type: 'note.add', note: {
      id, title: '', body: '', color, textColor: color === 'white' ? 'black' : 'white',
      pinned: false, opacity: 96, workspaceId: null,
    } });
    setTab('notes');
    setSelectedNote(id);
  };
  const renderTask = (task: Task) => <div key={task.id} data-context-row className={`p-task-row ${task.completed ? 'completed' : ''}`}>
    <button data-context-action className="p-task-check" role="checkbox" aria-checked={task.completed} aria-label={`${task.completed ? t('取消完成') : t('完成')} ${task.title}`} onClick={() => void dispatch({ type: 'task.update', id: task.id, changes: { completed: !task.completed } })}>{task.completed && <Check size={13} strokeWidth={2.5} />}</button>
    <button data-context-action={t('编辑待办')} className="p-task-detail" onClick={event => isNative ? void openNear("task-edit", event.currentTarget, task.id).catch(() => notify(t("无法打开窗口"))) : setEditor(task)}><span className="p-task-title">{task.title}{task.important && <Flag size={12} />}</span>{task.dueAt !== null && <span className="p-task-meta">{dueLabel(task.dueAt)}</span>}</button>
    {task.dueAt && !task.completed && task.dueAt < Date.now() && <span className="p-task-due overdue">{t('待处理')}</span>}
    {deleteTask === task.id ? <div className="p-task-delete"><span>{t('删除？')}</span><button className="icon-button" title={t('确认删除')} aria-label={t('确认删除待办')} onClick={() => { void dispatch({ type: 'task.delete', id: task.id }); setDeleteTask(null); }}><Check size={15} /></button><button className="icon-button" title={t('保留')} aria-label={t('保留待办')} onClick={() => setDeleteTask(null)}><X size={15} /></button></div> : <button data-context-action={t('删除')} className="icon-button p-task-remove" aria-label={t("删除待办 {0}", task.title)} onClick={() => setDeleteTask(task.id)}><Trash2 size={15} /></button>}
  </div>;
  return <div className="p-productivity-page">
    {tab === 'notes' && <div className="note-actions"><small>{notes.length}</small><button className="button" onClick={() => void addNote().catch(() => notify(t('未保存')))}><Plus size={15} />{t('新建便签')}</button></div>}
    {tab === 'notes' ? <>
      <div className="note-stack">
        {orderedNotes.map(note => note.id === front?.id
          ? <NoteCard key={note.id} note={note} editing={selectedNote === note.id}
              onEdit={() => setSelectedNote(note.id)} onOpen={anchor => openNote(note.id, anchor)} />
          : <button key={note.id}
          data-context-row data-context-action={t('编辑')} className={'note-layer p-paper-' + note.color} onClick={() => setSelectedNote(note.id)}>
          <span aria-hidden="true" className={`note-material p-paper-${note.color}`} />
          {note.stackPinned && <Pin size={12} fill="currentColor" aria-label={t('组件内置顶')} />}
          {note.title.trim() || note.body.trim().split('\n')[0] || t('无标题')}
        </button>)}
      </div>
    </> : <section className="panel p-task-panel">
      <form className="task-quick-add" onSubmit={async event => {
        event.preventDefault();
        const title = draftTask.trim();
        if (!title) return;
        const dueAt = due ? new Date(due).getTime() : null;
        await dispatch({ type: 'task.add', task: { id: uid(), title, workspaceId: null, dueAt, important: false, completed: false, remindedAt: null } });
        setDraftTask(''); setDue(''); closeCalendar();
      }}>
        <input aria-label={t('添加待办')} placeholder={t('添加待办')} maxLength={200} value={draftTask} onChange={event => setDraftTask(event.target.value)} />
        <button type="button" className="icon-button" aria-label={t('提醒时间')} aria-expanded={!!calendarAnchor} title={due ? dueLabel(new Date(due).getTime()) : t('提醒时间')} onClick={event => isNative ? void openNear("task-date", event.currentTarget, due || "none").catch(() => notify(t("无法打开窗口"))) : setCalendarAnchor(calendarAnchor ? null : event.currentTarget)}><CalendarDays size={16} /></button>
        <button type="submit" className="icon-button" aria-label={t('添加待办')} disabled={!draftTask.trim()}><Plus size={16} /></button>
        {due && <small className="task-date-label">{dueLabel(new Date(due).getTime())}</small>}
      </form>
      {calendarAnchor && <TaskCalendar anchor={calendarAnchor} value={due} onSave={setDue} onClose={closeCalendar} />}
      <div className="task-list-body">
        {tasks.length ? [...pending, ...completed].map(renderTask) : <p className="task-empty">{t('暂无待办')}</p>}
      </div>
      <BreakReminder />
    </section>}
    {editor && <TaskEditor task={editor === 'new' ? undefined : editor} onClose={() => setEditor(null)} />}
  </div>;
}

function BreakReminder() {
  const { state, dispatch } = useApp();
  const { settings } = state;
  const { sedentaryEnabled, sedentaryMinutes, lastBreakAt } = settings;
  const deadline = Math.max(lastBreakAt + sedentaryMinutes * 60_000, state.reminderState.snoozedUntil['break:' + lastBreakAt] ?? 0);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    setNow(Date.now());
    if (!sedentaryEnabled) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [sedentaryEnabled, deadline]);
  return (
    <div className="break-compact">
      <div><strong>{t('久坐提醒')}</strong>{sedentaryEnabled && <output aria-label={t('距离下次久坐提醒')}>{formatTimer(Math.max(0, Math.ceil((deadline - Math.max(now, lastBreakAt)) / 1000)))}</output>}<button className={'toggle ' + (settings.sedentaryEnabled ? 'on' : '')}
        role="switch" aria-label={t('久坐提醒')} aria-checked={settings.sedentaryEnabled}
        onClick={() => void dispatch({ type: 'settings.update', changes: { sedentaryEnabled: !settings.sedentaryEnabled, lastBreakAt: Date.now() } })}><span /></button></div>
      <div><select aria-label={t('提醒间隔')} disabled={!settings.sedentaryEnabled} value={settings.sedentaryMinutes}
        onChange={event => void dispatch({ type: 'settings.update', changes: { sedentaryMinutes: Number(event.target.value), lastBreakAt: Date.now() } })}>
        {[...new Set([30, 45, 60, 90, settings.sedentaryMinutes])].sort((a, b) => a - b).map(value => <option key={value} value={value}>{value}{t('分钟')}</option>)}
      </select><button className="button" disabled={!settings.sedentaryEnabled} onClick={() => void dispatch({ type: 'break.reset' })}>{t('已休息')}</button></div>
    </div>
  );
}

export function NoteSurface({ id }: { id: string }) {
  const { state } = useApp();
  const note = state.notes.find(n => n.id === id);
  if (!note) return <div className="p-missing-note"><StickyNote size={26} /><p>{t('这张便签已删除')}</p><button className="button subtle" onClick={() => void api.closeSurface()}>{t('关闭')}</button></div>;
  return <FloatingNote key={note.id} note={note} />;
}

function FloatingNote({ note }: { note: Note }) {
  const { state, dispatch, isNative } = useApp();
  const { draft, update, saving, saveFailed, flush } = useNoteDraft(note);
  const panel = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<keyof typeof noteViews>('edit');
  const textColor = note.textColor ?? 'black';
  const selectPaper = (color: NoteColor) => {
    const changes: Partial<Note> = { color };
    if (color === 'black') changes.textColor = 'white';
    if (color === 'white') changes.textColor = 'black';
    void dispatch({ type: 'note.update', id: note.id, changes });
  };
  const { widgetMaterial, widgetTransparency } = state.settings;
  useFrostedPanes(panel, isNative && widgetMaterial === 'glass' && widgetTransparency < 100, note.id, `note-${note.id}`);
  return <div ref={panel} data-widget="notes" data-note-ink={textColor} className={`p-floating-note p-paper-${note.color}`}>
    <div aria-hidden="true" className={`note-material p-paper-${note.color}`} style={{ opacity: (100 - widgetTransparency) / 100 }} />
    <header className="p-floating-note-header drag-region"><span>{state.workspaces.find(w => w.id === note.workspaceId)?.name || t('全局便签')}</span><div><button className="icon-button" title={t(note.pinned ? '取消桌面置顶' : '桌面置顶')} aria-label={t(note.pinned ? '取消桌面置顶' : '桌面置顶')} aria-pressed={note.pinned} onClick={() => void dispatch({ type: 'note.update', id: note.id, changes: { pinned: !note.pinned } })}>{note.pinned ? <Pin size={13} fill="currentColor" /> : <PinOff size={13} />}</button><button className="icon-button" aria-label={t('收起便签')} onClick={async () => { if (await flush()) await api.closeSurface(); }}><X size={16} /></button></div></header>
    <div className="p-note-view-options" role="group" aria-label={t('便签显示模式')}>
      {(Object.keys(noteViews) as (keyof typeof noteViews)[]).map(mode =>
        <button key={mode} type="button" aria-pressed={view === mode} onClick={() => setView(mode)}>{t(noteViews[mode])}</button>)}
    </div>
    {view === 'edit' ? <>
      <input className="p-note-title" aria-label={t('便签标题')} placeholder={t('标题')} value={draft.title} onChange={e => update({ title: e.target.value })} onBlur={flush} maxLength={100} />
      <textarea autoFocus className="p-note-body" aria-label={t('便签内容')} placeholder={t('便签内容')} value={draft.body} onChange={e => update({ body: e.target.value })} onBlur={flush} />
    </> : <section className="p-note-reading" tabIndex={0} aria-label={t(noteViews[view])}>
      {draft.title && <h1 className="p-note-reading-title">{draft.title}</h1>}
      {view === 'markdown' ? <Suspense fallback={<span>{t('读取中…')}</span>}>
        <NoteMarkdown body={draft.body || t('便签内容')} />
      </Suspense> : <div className="p-note-plain">{draft.body || t('便签内容')}</div>}
    </section>}
    <footer className="p-floating-note-footer">
      <div className="p-color-options" role="group" aria-label={t('便签颜色')}>
        {noteColors.map(color => <button key={color} type="button" className={`p-color-dot p-paper-${color} ${note.color === color ? 'selected' : ''}`}
          title={t(noteColorNames[color])} aria-label={t(noteColorNames[color])} aria-pressed={note.color === color}
          onClick={() => selectPaper(color)} />)}
      </div>
      <div className="p-note-ink-options" role="group" aria-label={t('便签文字颜色')}>
        <button type="button" aria-pressed={textColor === 'black'} onClick={() => void dispatch({ type: 'note.update', id: note.id, changes: { textColor: 'black' } })}>{t('黑字')}</button>
        <button type="button" aria-pressed={textColor === 'white'} onClick={() => void dispatch({ type: 'note.update', id: note.id, changes: { textColor: 'white' } })}>{t('白字')}</button>
      </div>
      <span role="status">{saveFailed ? t('未保存') : saving ? t('保存中…') : t('自动保存')}</span>
    </footer>
    {isNative && <WindowResizeGrips />}
  </div>;
}


export function ReminderSurface() {
  const { dispatch } = useApp();
  const [reminder, setReminder] = useState<Reminder | null>(null);
  useEffect(() => { void api.getReminder().then(setReminder); return api.onReminder(setReminder); }, []);
  async function dismiss(complete: boolean) {
    if (!reminder) return;
    if (complete && reminder.taskId) await dispatch({ type: 'task.update', id: reminder.taskId, changes: { completed: true } });
    await dispatch({ type: 'reminder.dismiss', reminder });
  }
  return <div className="p-reminder-surface">
    <div className="p-reminder-header"><span><span className="p-reminder-brand">P</span>PaneDuo</span><button className="icon-button" aria-label={t('收起提醒')} onClick={() => void dismiss(false)}><X size={15} /></button></div>
    {reminder ? <><div className="p-reminder-content"><span className="p-reminder-icon">{reminder.kind === 'break' ? <Coffee size={21} /> : reminder.kind === 'focus' ? <CircleCheck size={21} /> : <BellRing size={21} />}</span><div><h3>{reminder.title}</h3><p>{reminder.body}</p></div></div><div className="p-reminder-actions"><button className="button subtle" onClick={async () => { await dispatch({ type: 'reminder.snooze', reminder, minutes: 10 }); }}>{t("10 分钟后")}</button><button className="button primary" onClick={() => void dismiss(true)}>{reminder.kind === 'task' ? t('完成任务') : reminder.kind === 'break' ? t('休息一下') : t('完成专注')}</button></div></> : <div className="p-no-reminder"><Bell size={21} /><span>{t('目前没有待处理提醒')}</span></div>}
  </div>;
}




