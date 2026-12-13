import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialState, getDueReminders, getFocusRemaining, isFocusActive, reconcileState, reduceState } from '../src/core/model';
import type { Action, Task } from '../src/core/types';
import { resolveLanguage } from '../src/core/i18n';

const NOW = 1_800_000_000_000;
test('existing settings discard the retired toolbox and favorite folders without disturbing other cards', () => {
  const {settings} = reconcileState({version:1, settings:{widgetOrder:['folders','screenTools','system','agentUsage','clipboard'],hiddenWidgets:['screenTools','folders']}}, NOW);
  assert.deepEqual(settings.widgetOrder.slice(0,3), ['system','agentUsage','clipboard']);
  assert.equal(settings.widgetOrder.length, 8);
  assert.deepEqual(settings.hiddenWidgets, []);
});
test('widget reorder preserves hidden slots and restores a complete saved order', () => {
  const initial = reconcileState({ version: 1, settings: { hiddenWidgets: ['transfer'] } }, NOW);
  assert.deepEqual(initial.settings.widgetOrder, ['system', 'agentUsage', 'colors', 'osd', 'transfer', 'notes', 'tasks', 'clipboard']);
  assert.deepEqual(initial.settings.hiddenWidgets, ['transfer', 'clipboard']);
  const moved = reduceState(initial, { type: 'widget.reorder', id: 'tasks', targetId: 'colors' }, NOW);
  const reloaded = reconcileState(JSON.parse(JSON.stringify(moved)), NOW);
  assert.deepEqual(reloaded.settings.widgetOrder, ['system', 'agentUsage', 'tasks', 'colors', 'transfer', 'osd', 'notes', 'clipboard']);
  assert.equal(reduceState(reloaded, { type: 'widget.reorder', id: 'notes', targetId: 'transfer' }, NOW), reloaded);
  const partial = reconcileState({ version: 1, settings: { widgetOrder: ['notes', 'wrong', 'notes'] } }, NOW);
  assert.deepEqual(partial.settings.widgetOrder, ['system', 'agentUsage', 'notes', 'colors', 'osd', 'transfer', 'tasks', 'clipboard']);
});

test('AI usage follows system on upgrade and respects subsequent reordering and hiding', () => {
  const initial = createInitialState(NOW).settings;
  assert.deepEqual(initial.widgetOrder.slice(0, 2), ['system', 'agentUsage']);
  assert.ok(!initial.hiddenWidgets.includes('agentUsage'));
  const oldOrder = ['notes', 'clipboard', 'system', 'tasks', 'transfer', 'colors', 'osd'];
  const allHidden = reconcileState({ version: 1, settings: { widgetOrder: oldOrder, hiddenWidgets: oldOrder } }, NOW);
  assert.equal(allHidden.settings.hiddenWidgets.length, allHidden.settings.widgetOrder.length);
  const upgraded = reconcileState({ version: 1, settings: { widgetOrder: oldOrder, hiddenWidgets: ['transfer'] } }, NOW);
  assert.deepEqual(upgraded.settings.widgetOrder, ['notes', 'clipboard', 'system', 'agentUsage', 'tasks', 'transfer', 'colors', 'osd']);
  assert.deepEqual(upgraded.settings.hiddenWidgets, ['transfer']);
  const moved = reduceState(upgraded, { type: 'widget.reorder', id: 'agentUsage', targetId: 'notes' }, NOW);
  const hidden = reduceState(moved, { type: 'settings.update', changes: { hiddenWidgets: ['agentUsage', 'transfer'] } }, NOW);
  const reloaded = reconcileState(JSON.parse(JSON.stringify(hidden)), NOW);
  assert.deepEqual(reloaded.settings.widgetOrder, ['agentUsage', 'notes', 'clipboard', 'system', 'tasks', 'transfer', 'colors', 'osd']);
  assert.deepEqual(reloaded.settings.hiddenWidgets, ['agentUsage', 'transfer']);
});

test('workbench reorders URL-only workspaces in the saved workspace order', () => {
  const initial = createInitialState(NOW);
  const state = {
    ...initial,
    workspaces: initial.workspaces.map(item => item.id === 'deep' ? item : { ...item, urls: ['https://example.com/'] }),
  };
  const moved = reduceState(state, { type: 'dock.reorder', group: 'layout', id: 'inspiration', targetId: 'design', after: false }, NOW);
  const reloaded = reconcileState(JSON.parse(JSON.stringify(moved)), NOW);
  assert.deepEqual(reloaded.workspaces.map(item => item.id), ['inspiration', 'deep', 'design']);
});

const dueTask: Task = { id: 'deadline', workspaceId: 'design', title: '发送方案', dueAt: NOW + 60_000, completed: false, important: true, remindedAt: null };

test('language follows the system by default and retains an explicit choice after reload', () => {
  const initial = createInitialState(NOW);
  assert.equal(initial.settings.language, 'system');
  assert.equal(resolveLanguage(initial.settings.language, 'zh-TW'), 'zh-CN');
  assert.equal(resolveLanguage(initial.settings.language, 'en-SG'), 'en');
  const changed = reduceState(initial, { type: 'settings.update', changes: { language: 'en' } }, NOW);
  const reloaded = reconcileState(JSON.parse(JSON.stringify(changed)), NOW);
  assert.equal(resolveLanguage(reloaded.settings.language, 'zh-CN'), 'en');
  assert.deepEqual(reloaded.notes, initial.notes);
});

test('sample state contains no fabricated captured windows or immediately due reminders', () => {
  const state = createInitialState(NOW);
  assert.equal(state.workspaces.length, 3);
  assert.ok(state.workspaces.every(workspace => workspace.windows.length === 0));
  assert.deepEqual(getDueReminders(state, NOW), []);
  assert.ok(state.tasks.every(task => task.title.includes('示例')));
});

test('first launch uses light frosted glass and saved appearance choices survive loading', () => {
  const initial = createInitialState(NOW);
  assert.equal(initial.settings.theme, 'light');
  assert.equal(initial.settings.widgetMaterial, 'glass');
  assert.equal(initial.settings.settingsTransparency, 35);
  assert.equal(initial.settings.widgetTransparency, 35);
  const saved = reconcileState({ ...initial, settings: { ...initial.settings, theme: 'system', widgetMaterial: 'solid', settingsTransparency: 0, widgetTransparency: 8 } }, NOW);
  assert.equal(saved.settings.theme, 'system');
  assert.equal(saved.settings.widgetMaterial, 'solid');
  assert.equal(saved.settings.settingsTransparency, 0);
  assert.equal(saved.settings.widgetTransparency, 8);
});

test('switching materials applies both transparency defaults and the sliders remain adjustable', () => {
  let state = reconcileState({ version: 1, settings: { theme: 'dark', diffusionStyle: 'soft', steppedPalette: 'rose' } }, NOW);
  for (const [widgetMaterial, transparency] of [['solid', 0], ['glass', 35], ['diffused', 0], ['sketch', 0]] as const) {
    state = reduceState(state, { type: 'settings.update', changes: { widgetMaterial } }, NOW);
    assert.equal(state.settings.settingsTransparency, transparency);
    assert.equal(state.settings.widgetTransparency, transparency);
    const older = reconcileState({ version: 1, settings: { widgetMaterial } }, NOW);
    assert.equal(older.settings.settingsTransparency, transparency);
    assert.equal(older.settings.widgetTransparency, transparency);
    if (widgetMaterial === 'diffused') {
      assert.equal(state.settings.diffusionStyle, 'stepped');
      assert.equal(state.settings.steppedPalette, 'ocean');
    }
  }
  assert.equal(state.settings.theme, 'light');
  state = reduceState(state, { type: 'settings.update', changes: { widgetTransparency: 52 } }, NOW);
  assert.equal(state.settings.settingsTransparency, 0);
  assert.equal(state.settings.widgetTransparency, 52);
});

test('older diffusion styles migrate, and the palette and transparency survive style changes', () => {
  const selected = reconcileState({ version: 1, settings: { widgetMaterial: 'stepped', steppedPalette: 'ocean',
    settingsTransparency: 25 } }, NOW);
  assert.equal(selected.settings.widgetMaterial, 'diffused');
  assert.equal(selected.settings.diffusionStyle, 'stepped');
  const switched = reduceState(selected, { type: 'settings.update', changes: { diffusionStyle: 'soft' } }, NOW);
  const reloaded = reconcileState(JSON.parse(JSON.stringify(switched)), NOW);
  assert.equal(reloaded.settings.diffusionStyle, 'soft');
  assert.equal(reloaded.settings.settingsTransparency, 25);
  assert.equal(reloaded.settings.steppedPalette, 'ocean');
  assert.equal(reloaded.settings.widgetMaterial, 'diffused');
  const liquid = reconcileState({ version: 1, settings: { widgetMaterial: 'liquid', widgetTransparency: 40 } }, NOW);
  assert.equal(liquid.settings.widgetMaterial, 'glass');
  assert.equal(liquid.settings.widgetTransparency, 40);
  assert.equal(reconcileState({ version: 1, settings: { steppedPalette: 'invalid' } }, NOW).settings.steppedPalette, 'ocean');
});

test('workspace changes preserve a running focus deadline and its original context', () => {
  let state = reduceState(createInitialState(NOW), { type: 'focus.start', minutes: 25, workspaceId: 'design', taskId: null }, NOW);
  const focus = state.focus;
  state = reduceState(state, { type: 'workspace.activate', id: 'deep' }, NOW + 10000);
  assert.equal(state.activeWorkspaceId, 'deep');
  assert.equal(state.activeSceneId, 'focus');
  assert.deepEqual(state.focus, focus);
  state = reduceState(state, { type: 'scene.activate', id: 'cinema' }, NOW + 10000);
  assert.equal(state.activeWorkspaceId, 'deep');
});

test('pause/resume uses elapsed wall-clock time, including after system sleep', () => {
  let state = reduceState(createInitialState(NOW), { type: 'focus.start', minutes: 25, workspaceId: 'design', taskId: null }, NOW);
  state = reduceState(state, { type: 'focus.pause' }, NOW + 65_000);
  assert.equal(state.focus.remainingSeconds, 1435);
  assert.equal(state.focus.endAt, null);
  state = reduceState(state, { type: 'focus.resume' }, NOW + 300_000);
  assert.equal(state.focus.endAt, NOW + 300_000 + 1435_000);
  assert.equal(getFocusRemaining(state.focus, NOW + 360_000), 1375);
  assert.equal(getFocusRemaining(state.focus, NOW + 3_000_000), 0);
});

test('completed focus is counted exactly once and has one dismissible stable reminder', () => {
  let state = reduceState(createInitialState(NOW), { type: 'focus.start', minutes: 1, workspaceId: 'design', taskId: null }, NOW);
  const before = getDueReminders(state, NOW + 60_001)[0];
  state = reduceState(state, { type: 'focus.complete' }, NOW + 60_001);
  state = reduceState(state, { type: 'focus.complete' }, NOW + 60_002);
  assert.equal(state.focus.completedSessions, 1);
  assert.equal(state.focus.totalMinutes, 1);
  const reminder = getDueReminders(state, NOW + 60_002)[0];
  assert.equal(reminder.id, before.id);
  state = reduceState(state, { type: 'reminder.dismiss', reminder }, NOW + 60_003);
  assert.equal(getDueReminders(state, NOW + 60_004).length, 0);
});

test('pausing on an elapsed deadline completes instead of losing the session', () => {
  let state = reduceState(createInitialState(NOW), { type: 'focus.start', minutes: 1, workspaceId: 'design', taskId: null }, NOW);
  state = reduceState(state, { type: 'focus.pause' }, NOW + 60_000);
  assert.equal(state.focus.completedSessions, 1);
  assert.equal(state.focus.remainingSeconds, 0);
});

test('quiet scenes defer due task reminders and snooze survives persisted reload', () => {
  let state = reduceState(createInitialState(NOW), { type: 'task.add', task: dueTask }, NOW);
  state = reduceState(state, { type: 'scene.activate', id: 'cinema' }, NOW);
  assert.deepEqual(getDueReminders(state, NOW + 60_000), []);
  state = reduceState(state, { type: 'scene.activate', id: 'work' }, NOW + 60_000);
  const reminder = getDueReminders(state, NOW + 60_000)[0];
  assert.equal(reminder.kind, 'task');
  state = reduceState(state, { type: 'reminder.snooze', reminder, minutes: 10 }, NOW + 60_000);
  state = reconcileState(JSON.parse(JSON.stringify(state)), NOW + 61_000);
  assert.deepEqual(getDueReminders(state, NOW + 659_999), []);
  assert.equal(getDueReminders(state, NOW + 660_000)[0].id, reminder.id);
  state = reduceState(state, { type: 'reminder.dismiss', reminder }, NOW + 660_000);
  assert.deepEqual(getDueReminders(state, NOW + 670_000), []);
});

test('rescheduling or reopening a previously acknowledged task re-arms its reminder', () => {
  let state = reduceState(createInitialState(NOW), { type: 'task.add', task: dueTask }, NOW);
  const reminder = getDueReminders(state, NOW + 60_000)[0];
  state = reduceState(state, { type: 'reminder.dismiss', reminder }, NOW + 60_000);
  state = reduceState(state, { type: 'task.update', id: dueTask.id, changes: { completed: true } }, NOW + 60_000);
  state = reduceState(state, { type: 'task.update', id: dueTask.id, changes: { completed: false } }, NOW + 60_000);
  assert.equal(getDueReminders(state, NOW + 60_000)[0].id, reminder.id);
  state = reduceState(state, { type: 'task.update', id: dueTask.id, changes: { dueAt: NOW + 120_000 } }, NOW + 60_000);
  assert.deepEqual(getDueReminders(state, NOW + 119_999), []);
  assert.notEqual(getDueReminders(state, NOW + 120_000)[0].id, reminder.id);
});

test('standing-break dismiss starts a fresh interval and re-enabling does not fire immediately', () => {
  let state = createInitialState(NOW);
  const reminder = getDueReminders(state, NOW + 3_600_000)[0];
  assert.equal(reminder.kind, 'break');
  state = reduceState(state, { type: 'reminder.dismiss', reminder }, NOW + 3_600_000);
  assert.deepEqual(getDueReminders(state, NOW + 3_600_001), []);
  state = reduceState(state, { type: 'settings.update', changes: { sedentaryEnabled: false } }, NOW);
  state = reduceState(state, { type: 'settings.update', changes: { sedentaryEnabled: true } }, NOW + 10_000_000);
  assert.deepEqual(getDueReminders(state, NOW + 10_000_000), []);
});

test('deleting workspace keeps its notes/tasks and running focus without dangling references', () => {
  let state = reduceState(createInitialState(NOW), { type: 'focus.start', minutes: 25, workspaceId: 'design', taskId: 'task-welcome' }, NOW);
  state = reduceState(state, { type: 'workspace.delete', id: 'design' }, NOW);
  assert.equal(state.activeWorkspaceId, 'deep');
  assert.equal(state.notes.find(note => note.id === 'note-welcome')?.workspaceId, null);
  assert.equal(state.tasks.find(task => task.id === 'task-welcome')?.workspaceId, null);
  assert.equal(state.focus.workspaceId, null);
  assert.equal(state.focus.running, true);
  state = reduceState(state, { type: 'workspace.delete', id: 'deep' }, NOW);
  state = reduceState(state, { type: 'workspace.delete', id: 'inspiration' }, NOW);
  assert.equal(state.workspaces.length, 0);
  assert.equal(state.activeWorkspaceId, '');
  const reloaded = reconcileState(JSON.parse(JSON.stringify(state)), NOW);
  assert.equal(reloaded.workspaces.length, 0);
  assert.equal(reloaded.activeWorkspaceId, '');
});

test('malformed persistence cannot introduce invalid timers, references, or unsafe URLs', () => {
  const initial = createInitialState(NOW);
  const state = reconcileState({
    ...initial,
    activeWorkspaceId: 'missing',
    workspaces: [{ ...initial.workspaces[0], sceneId: 'missing', urls: ['javascript:alert(1)', 'file:///private', 'https://example.com', 'https://example.com/'] }],
    focus: { ...initial.focus, running: true, endAt: NaN, durationMinutes: -100, remainingSeconds: Infinity },
    notes: [{ ...initial.notes[0], opacity: 900, workspaceId: 'missing' }],
    settings: { ...initial.settings, sedentaryMinutes: 0 },
  }, NOW);
  assert.equal(state.focus.running, false);
  assert.equal(state.focus.durationMinutes, 1);
  assert.equal(state.focus.remainingSeconds, 60);
  assert.equal(state.settings.sedentaryMinutes, 5);
  assert.equal(state.notes[0].opacity, 100);
  assert.equal(state.notes[0].workspaceId, null);
  assert.deepEqual(state.workspaces[0].urls, ['https://example.com/']);
  assert.equal(state.activeWorkspaceId, 'design');
  assert.equal(state.workspaces[0].sceneId, 'work');
  assert.deepEqual(reconcileState(null, NOW), initial);
});

test('shelf stores references once, with case-insensitive Windows paths', () => {
  const state = reduceState(createInitialState(NOW), { type: 'shelf.add', items: [
    { id: 'one', name: 'a.png', path: 'C:\\Design\\a.png', size: 40, addedAt: NOW },
    { id: 'two', name: 'a.png', path: 'c:\\design\\A.png', size: 40, addedAt: NOW },
  ] }, NOW);
  assert.equal(state.shelf.length, 1);
  assert.equal(reduceState(state, { type: 'shelf.remove', id: 'one' }, NOW).shelf.length, 0);
});

test('unknown or duplicate actions are harmless and reducers do not mutate input', () => {
  const state = createInitialState(NOW);
  const serialized = JSON.stringify(state);
  reduceState(state, { type: 'note.update', id: 'note-welcome', changes: { body: 'new text' } }, NOW);
  assert.equal(JSON.stringify(state), serialized);
  assert.equal(reduceState(state, { type: 'unknown' } as unknown as Action, NOW), state);
  assert.equal(reduceState(state, { type: 'workspace.add', workspace: state.workspaces[0] }, NOW), state);
});

test('immediate pause remains resumable after workspace deletion and restart', () => {
  let state = reduceState(createInitialState(NOW), { type: 'focus.start', minutes: 25, workspaceId: 'design', taskId: null }, NOW);
  state = reduceState(state, { type: 'focus.pause' }, NOW);
  state = reduceState(state, { type: 'workspace.delete', id: 'design' }, NOW);
  state = reconcileState(JSON.parse(JSON.stringify(state)), NOW + 60_000);
  assert.equal(state.focus.workspaceId, null);
  assert.equal(state.focus.remainingSeconds, 1500);
  assert.equal(isFocusActive(state.focus), true);
  state = reduceState(state, { type: 'focus.resume' }, NOW + 60_000);
  assert.equal(state.focus.endAt, NOW + 60_000 + 1500_000);
  state = reduceState(state, { type: 'focus.stop' }, NOW + 90_000);
  assert.equal(isFocusActive(state.focus), false);
  assert.equal(state.focus.startedAt, null);
  assert.equal(state.focus.completedSessions, 0);
  assert.equal(reduceState(state, { type: 'focus.resume' }, NOW + 100_000), state);
});

test('completed focus can be snoozed across restart without duplicate statistics', () => {
  let state = reduceState(createInitialState(NOW), { type: 'focus.start', minutes: 1, workspaceId: 'design', taskId: null }, NOW);
  state = reduceState(state, { type: 'focus.complete' }, NOW + 61_000);
  const reminder = getDueReminders(state, NOW + 61_000)[0];
  state = reduceState(state, { type: 'reminder.snooze', reminder, minutes: 10 }, NOW + 61_000);
  state = reconcileState(JSON.parse(JSON.stringify(state)), NOW + 120_000);
  assert.deepEqual(getDueReminders(state, NOW + 660_999), []);
  assert.equal(getDueReminders(state, NOW + 661_000)[0].id, reminder.id);
  assert.equal(state.focus.completedSessions, 1);
  assert.equal(isFocusActive(state.focus), false);
});
