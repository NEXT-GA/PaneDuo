import { colorFormats, defaultColorShortcut, defaultClipboardShortcut, colorShortcutModifiers, clipboardShortcutModifiers, colorShortcutKeys, steppedPalettes, widgetIds, workspaceIcons, type WorkspaceIcon } from './types';
import { palettePrefix } from './palette-export';
import { defaultWorkbenchShortcut, workbenchShortcutKeys, workbenchShortcutModifiers } from './types';
import { noteColors } from './types';
import { normalizeColor } from './colors';
import { normalizeSnapShortcut, sanitizeSnapLayout, snapPresets, type SnapChoice, type SnapLayout } from './snap';
import { translate, type Language } from './i18n';
import type {
  Action, AppState, Bounds, CapturedWindow, FocusState, Note, Reminder,
  Scene, Settings, ShelfItem, Task, WidgetId, Workspace,
} from './types';

type RecordValue = Record<string, unknown>;
const record = (value: unknown): RecordValue => value && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : {};
const text = (value: unknown, fallback = '', max = 4000): string => typeof value === 'string' ? value.slice(0, max) : fallback;
const finite = (value: unknown, fallback: number, min = 0, max = Number.MAX_SAFE_INTEGER): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
const timestamp = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 8.64e15 ? value : null;
const flag = (value: unknown, fallback: boolean): boolean => typeof value === 'boolean' ? value : fallback;
const list = (value: unknown): unknown[] => Array.isArray(value) ? value.slice(0, 2000) : [];
const id = (value: unknown): string => text(value, '', 160).trim();
const association = (value: unknown): string | null => id(value) || null;
const unique = <T extends { id: string }>(items: T[]): T[] => [...new Map(items.filter(item => item.id).map(item => [item.id, item])).values()];
function sanitizePalette(value: unknown) {
  const source = record(value);
  return {
    id: id(source.id),
    name: text(source.name, '', 160).trim(),
    colors: [...new Set(list(source.colors).map(normalizeColor).filter((color): color is string => !!color))].slice(0, 24),
  };
}

const defaultScenes: Scene[] = [
  { id: 'work', name: '工作模式', description: '保持工作节奏，正常接收提醒', kind: 'work', quiet: false },
  { id: 'cinema', name: '观影模式', description: '暂缓提醒，回到工作后再处理', kind: 'cinema', quiet: true },
  { id: 'focus', name: '专注模式', description: '留住当前任务，减少切换', kind: 'focus', quiet: false },
];

const defaultMaterial = 'glass';
const materialTransparency: Record<Settings['widgetMaterial'], number> = {
  solid: 0,
  glass: 35,
  diffused: 0,
  sketch: 0,
};

function isWidgetMaterial(value: unknown): value is Settings['widgetMaterial'] {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(materialTransparency, value);
}

function sanitizeShortcut(value: unknown, modifiers: readonly string[], fallback: string, keys = colorShortcutKeys) {
  if (typeof value !== 'string') return fallback;
  const separator = value.lastIndexOf('+');
  return modifiers.includes(value.slice(0, separator)) && keys.includes(value.slice(separator + 1))
    ? value : fallback;
}

export function createInitialState(now = Date.now(), language: Language = 'zh-CN'): AppState {
  const label = (key: string) => translate(language, key);
  const time = finite(now, Date.now());
  return {
    version: 1,
    workspaces: [
      { id: 'design', name: label('品牌设计'), description: label('示例工作空间 · 在这里组织设计工具与素材'), color: '#7878bc', sceneId: 'work', windows: [], urls: [], updatedAt: time },
      { id: 'deep', name: label('深度工作'), description: label('示例工作空间 · 为一件重要的事留出时间'), color: '#658e8b', sceneId: 'focus', windows: [], urls: [], updatedAt: time },
      { id: 'inspiration', name: label('灵感收集'), description: label('示例工作空间 · 收集参考，记录想法'), color: '#bc9975', sceneId: 'work', windows: [], urls: [], updatedAt: time },
    ],
    activeWorkspaceId: 'design',
    activeSceneId: 'work',
    scenes: defaultScenes.map(scene => ({ ...scene })),
    tasks: [
      { id: 'task-welcome', workspaceId: 'design', title: label('保存一次当前桌面布局（示例）'), dueAt: null, completed: false, important: false, remindedAt: null },
      { id: 'task-focus', workspaceId: 'design', title: label('给下一项任务留出专注时间（示例）'), dueAt: null, completed: false, important: false, remindedAt: null },
    ],
    notes: [
      { id: 'note-welcome', workspaceId: 'design', title: label('把想法留在手边（示例）'), body: label('这里可以记录项目灵感、修改意见和临时想法。\n\n文字会自动保存，也可以把便签独立放在桌面。'), color: 'white', textColor: 'black', pinned: false, opacity: 96 },
      { id: 'note-inspiration', workspaceId: 'inspiration', title: label('留一点空白（示例）'), body: label('好的工作环境，是让注意力回到眼前的事。'), color: 'black', textColor: 'white', pinned: false, opacity: 96 },
    ],
    focus: { durationMinutes: 50, startedAt: null, remainingSeconds: 3000, endAt: null, running: false, workspaceId: null, taskId: null, completedSessions: 0, totalMinutes: 0, completedAt: null },
    settings: { paletteExportPrefix: 'palette', solarBrightness: { enabled: false, latitude: null, longitude: null, transition: 60, monitors: {}, pausedUntil: {} },
      clipboardHistory: { enabled: false, limit: 100, ignoredApps: [] },
      clipboardShortcut: defaultClipboardShortcut, clipboardShortcutEnabled: false,
      workbenchShortcut: defaultWorkbenchShortcut, workbenchShortcutEnabled: true,
      colorShortcutEnabled: true,
      systemTimeZone: '',
      snapEnabled: false, snapShortcut: '', snapPresets: {}, snapLayouts: [],
      dockMagnification: 18, dockHoldDelay: 350,
      widgetMaterial: defaultMaterial, diffusionStyle: 'stepped', steppedPalette: 'ocean', settingsTransparency: materialTransparency[defaultMaterial], widgetTransparency: materialTransparency[defaultMaterial],
      taskReminderStyle: 'run', sedentaryEnabled: true, sedentaryMinutes: 60, lastBreakAt: time, reduceMotion: false, explorerDefaultSize: false, explorerCenterOnPrimary: false, closeToTray: true, edgeReveal: true, revealRegion: 'top', dockEdge: 'top', monitorEdges: {}, revealDelay: 65, hideDelay: 650, hiddenWidgets: ['clipboard'], widgetOrder: [...widgetIds], widgetsCollapsed: false, widgetOutline: true, theme: 'light', language: 'system', widgetPinned: false, mouseAcrossDisplays: false, mouseCalibration: {}, colorShortcut: defaultColorShortcut, colorFormat: 'HEX', copyPickedColor: false, colorHistoryLimit: 48 },
    shelf: [], colors: [], palettes: [],
    reminderState: { dismissedIds: [], snoozedUntil: {} },
  };
}

function sanitizeBounds(value: unknown): Bounds {
  const source = record(value);
  return {
    x: finite(source.x, 0, -200000, 200000),
    y: finite(source.y, 0, -200000, 200000),
    width: finite(source.width, 800, 32, 100000),
    height: finite(source.height, 600, 32, 100000),
  };
}

function sanitizeWindow(value: unknown): CapturedWindow | null {
  const source = record(value);
  const handle = id(source.handle);
  if (!handle) return null;
  const placement = record(source.nativePlacement);
  const scale = placement.scaleFactor;
  return {
    handle, title: text(source.title, '', 1000), processName: text(source.processName, '', 260),
    folderTabs: Array.isArray(source.folderTabs) ? source.folderTabs.filter(
      (path): path is string => typeof path === 'string' && path.length <= 32768 && /^(?:[a-z]:[\\/]|\\\\)/i.test(path)
    ).slice(0, 64) : undefined,
    exePath: text(source.exePath, '', 32768), folderPath: text(source.folderPath, '', 32768) || undefined,
    bounds: sanitizeBounds(source.bounds),
    displayId: id(source.displayId), maximized: flag(source.maximized, false),
    displayKey: /^monitor:[a-z0-9%_.!~*'()-]{1,4096}$/i.test(text(source.displayKey)) ? text(source.displayKey) : undefined,
    displayFrame: source.displayFrame ? sanitizeBounds(source.displayFrame) : undefined,
    launchArguments: text(source.launchArguments, '', 2048) || undefined,
    launchElevated: source.launchElevated === true || undefined,
    nativePlacement: placement.bounds && placement.displayBounds && typeof scale === 'number' && scale >= 0.5 && scale <= 8
      ? { bounds: sanitizeBounds(placement.bounds), displayBounds: sanitizeBounds(placement.displayBounds), scaleFactor: scale } : undefined,
  };
}

export function workspaceUrl(value: unknown) {
  if (typeof value !== 'string' || value.length > 8192) return undefined;
  try {
    const url = new URL(value.trim());
    return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password ? url.href : undefined;
  } catch { return undefined; }
}

function sanitizeWorkspace(value: unknown, now: number): Workspace | null {
  const source = record(value);
  const key = id(source.id);
  if (!key) return null;
  const urls = list(source.urls).flatMap(value => workspaceUrl(value) ?? []);
  return {
    id: key, name: text(source.name, '未命名工作空间', 80).trim() || '未命名工作空间',
    icon: workspaceIcons.includes(source.icon as WorkspaceIcon) ? source.icon as WorkspaceIcon : 'grid',
    description: text(source.description, '', 500),
    color: /^#[\da-f]{6}$/i.test(text(source.color)) ? text(source.color) : '#7878bc',
    sceneId: id(source.sceneId) || 'work',
    windows: list(source.windows).map(sanitizeWindow).filter((item): item is CapturedWindow => item !== null),
    moveExistingWindows: flag(source.moveExistingWindows, true),
    urls: [...new Set(urls)].slice(0, 100), updatedAt: timestamp(source.updatedAt) ?? now,
    lastLaunchedAt: timestamp(source.lastLaunchedAt) ?? undefined,
  };
}

function sanitizeTask(value: unknown): Task | null {
  const source = record(value);
  const key = id(source.id);
  if (!key) return null;
  return {
    id: key, workspaceId: association(source.workspaceId), title: text(source.title, '未命名待办', 500).trim() || '未命名待办',
    dueAt: timestamp(source.dueAt), completed: flag(source.completed, false), important: flag(source.important, false),
    remindedAt: timestamp(source.remindedAt),
  };
}

function sanitizeNote(value: unknown): Note | null {
  const source = record(value);
  const key = id(source.id);
  if (!key) return null;
  return {
    id: key, workspaceId: association(source.workspaceId), title: text(source.title, '', 200), body: text(source.body, '', 100000),
    color: noteColors.find(color => color === source.color) ?? 'cream',
    textColor: source.textColor === 'white' ? 'white' : 'black',
    ...(source.stackPinned === true ? { stackPinned: true } : {}),
    pinned: flag(source.pinned, false), opacity: finite(source.opacity, 96, 35, 100),
  };
}

function sanitizeShelfItem(value: unknown, now: number): ShelfItem | null {
  const source = record(value);
  const key = id(source.id);
  const path = text(source.path, '', 32768);
  if (!key || !path) return null;
  return { id: key, name: text(source.name, '文件', 1000), path, ...(source.kind === 'shortcut' ? { kind: 'shortcut' as const } : {}), size: finite(source.size, 0), addedAt: timestamp(source.addedAt) ?? now };
}

function sanitizeSettings(value: unknown, fallback: Settings): Settings {
  const source = record(value);
  const legacyMaterial = source.widgetMaterial;
  const widgetMaterial = legacyMaterial === 'liquid' ? 'glass' : legacyMaterial === 'stepped' ? 'diffused'
    : isWidgetMaterial(legacyMaterial) ? legacyMaterial : fallback.widgetMaterial;
  const transparency = materialTransparency[widgetMaterial];
  const solar = record(source.solarBrightness);
  const history = record(source.clipboardHistory);
  const order = [...new Set(list(source.widgetOrder).filter((item): item is WidgetId => widgetIds.some(id => id === item)))];
  const hidden = new Set(list(source.hiddenWidgets));
  if (!order.includes('clipboard')) hidden.add('clipboard');
  // Insert newly introduced cards once, without undoing a user's later reordering.
  if (!order.includes('system')) order.unshift('system');
  if (!order.includes('agentUsage')) {
    order.splice(order.indexOf('system') + 1, 0, 'agentUsage');
    if (widgetIds.every(id => id === 'agentUsage' || hidden.has(id))) hidden.add('agentUsage');
  }
  const coords = (value: unknown, max: number) =>
    typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= max ? value : null;
  const validKey = (key: string) => !!key && key.length <= 512 && !['__proto__', 'constructor', 'prototype'].includes(key);
  return {
    paletteExportPrefix: palettePrefix(text(source.paletteExportPrefix, 'palette', 80)),
    solarBrightness: {
      enabled: flag(solar.enabled, false),
      latitude: coords(solar.latitude, 90),
      longitude: coords(solar.longitude, 180),
      transition: Math.round(finite(solar.transition, 60, 20, 180)),
      monitors: Object.fromEntries(Object.entries(record(solar.monitors)).filter(([key]) => validKey(key)).slice(0, 64)
        .map(([key, entry]) => {
          const profile = record(entry);
          return [key, { day: Math.round(finite(profile.day, 75, 5, 100)), night: Math.round(finite(profile.night, 35, 5, 100)) }];
        })),
      pausedUntil: Object.fromEntries(Object.entries(record(solar.pausedUntil)).flatMap(([key, value]) => {
        const cutoff = timestamp(value);
        return validKey(key) && cutoff && cutoff > Date.now() ? [[key, cutoff]] : [];
      }).slice(0, 65)),
    },
    clipboardHistory: {
      enabled: flag(history.enabled, false),
      limit: Math.round(finite(history.limit, 100, 20, 500)),
      ignoredApps: [...new Set(list(history.ignoredApps).flatMap(item => typeof item === 'string'
        ? [item.trim().toLowerCase().replace(/\.exe$/, '')] : [])
        .filter(name => /^[^\\/:\s][^\\/:]{0,95}$/.test(name)))].slice(0, 100),
    },
    clipboardShortcut: sanitizeShortcut(source.clipboardShortcut, clipboardShortcutModifiers, defaultClipboardShortcut),
    clipboardShortcutEnabled: flag(source.clipboardShortcutEnabled, flag(history.enabled, false)),
    workbenchShortcut: sanitizeShortcut(source.workbenchShortcut, workbenchShortcutModifiers, defaultWorkbenchShortcut, workbenchShortcutKeys),
    workbenchShortcutEnabled: flag(source.workbenchShortcutEnabled, true),
    snapEnabled: flag(source.snapEnabled, false),
    snapShortcut: normalizeSnapShortcut(source.snapShortcut),
    snapLayouts: unique(list(source.snapLayouts).map(sanitizeSnapLayout).filter((layout): layout is SnapLayout => layout !== null)).slice(0, 64),
    snapPresets: Object.fromEntries(Object.entries(record(source.snapPresets))
      .filter(([key, value]) => key.length <= 4096 && typeof value === 'string'
        && (value === 'off' || Object.hasOwn(snapPresets, value) || list(source.snapLayouts).some(item =>
          value === 'layout:' + record(item).id && sanitizeSnapLayout(item)))).slice(0, 64)) as Partial<Record<string, SnapChoice>>,
    taskReminderStyle: source.taskReminderStyle === 'peek' || source.taskReminderStyle === 'popup' ? source.taskReminderStyle : 'run',
    sedentaryEnabled: flag(source.sedentaryEnabled, fallback.sedentaryEnabled),
    sedentaryMinutes: Math.round(finite(source.sedentaryMinutes, fallback.sedentaryMinutes, 5, 240)),
    lastBreakAt: timestamp(source.lastBreakAt) ?? fallback.lastBreakAt,
    settingsTransparency: Math.round(finite(source.settingsTransparency, transparency, 0, 100)),
    widgetTransparency: Math.round(finite(source.widgetTransparency, transparency, 0, 100)),
    explorerDefaultSize: flag(source.explorerDefaultSize, false),
    explorerCenterOnPrimary: flag(source.explorerCenterOnPrimary, false),
    reduceMotion: flag(source.reduceMotion, fallback.reduceMotion),
    closeToTray: flag(source.closeToTray, fallback.closeToTray),
    edgeReveal: source.dockEdge ? flag(source.edgeReveal, fallback.edgeReveal) : fallback.edgeReveal,
    revealRegion: source.revealRegion === 'left' || source.revealRegion === 'center' || source.revealRegion === 'right' || source.revealRegion === 'corners'
      ? source.revealRegion : 'top',
    dockEdge: source.dockEdge === 'left' || source.dockEdge === 'right' ? source.dockEdge : 'top',
    monitorEdges: Object.fromEntries(Object.entries(record(source.monitorEdges)).filter(([key, edge]) =>
      (/^(?:-?\d+|preview)$/.test(key) || /^\\\\\.\\DISPLAY\d+$/i.test(key) || /^monitor:[a-z0-9%_.!~*'()-]{1,4096}$/i.test(key)) && (edge === 'top' || edge === 'left' || edge === 'right' || edge === 'off')).slice(0, 32)) as Settings['monitorEdges'],
    revealDelay: Math.round(finite(source.revealDelay, fallback.revealDelay, 60, 600)),
    hideDelay: Math.round(finite(source.hideDelay, fallback.hideDelay, 250, 2500)),
    dockMagnification: Math.round(finite(source.dockMagnification, fallback.dockMagnification, 0, 35)),
    dockHoldDelay: Math.round(finite(source.dockHoldDelay, fallback.dockHoldDelay, 200, 650)),
    hiddenWidgets: widgetIds.filter(id => hidden.has(id)),
    widgetOrder: [...new Set([...order, ...widgetIds])],
    systemTimeZone: typeof source.systemTimeZone === 'string' && Intl.supportedValuesOf('timeZone').includes(source.systemTimeZone) ? source.systemTimeZone : '',
    widgetsCollapsed: flag(source.widgetsCollapsed, fallback.widgetsCollapsed),
    widgetOutline: flag(source.widgetOutline, fallback.widgetOutline),
    theme: source.theme === 'dark' || source.theme === 'light' || source.theme === 'system' ? source.theme : fallback.theme,
    language: source.language === 'zh-CN' || source.language === 'en' ? source.language : 'system',
    widgetMaterial,
    diffusionStyle: source.diffusionStyle === 'soft' || source.diffusionStyle === 'stepped' ? source.diffusionStyle
      : legacyMaterial === 'stepped' ? 'stepped' : fallback.diffusionStyle,
    steppedPalette: steppedPalettes.find(palette => palette === source.steppedPalette) ?? fallback.steppedPalette,
    widgetPinned: flag(source.widgetPinned, false),
    mouseAcrossDisplays: flag(source.mouseAcrossDisplays, false),
    mouseCalibration: Object.fromEntries(Object.entries(record(source.mouseCalibration)).filter(([key]) => /^-?\d+$|^\\\\\.\\DISPLAY\d+$/i.test(key)).slice(0, 32).map(([key, value]) => {
      const calibration = record(value);
      return [key, Object.fromEntries((['x', 'y', 'width', 'height'] as const).flatMap(field => {
        const mm = calibration[field];
        const size = field === 'width' || field === 'height';
        return typeof mm === 'number' && Number.isFinite(mm) && mm >= (size ? 30 : -20000) && mm <= (size ? 3000 : 20000) ? [[field, mm]] : [];
      }))];
    })),
    colorShortcut: sanitizeShortcut(source.colorShortcut, colorShortcutModifiers, defaultColorShortcut),
    colorShortcutEnabled: flag(source.colorShortcutEnabled, true),
    colorFormat: colorFormats.find(format => format === source.colorFormat) ?? fallback.colorFormat,
    copyPickedColor: flag(source.copyPickedColor, fallback.copyPickedColor),
    colorHistoryLimit: Math.round(finite(source.colorHistoryLimit, fallback.colorHistoryLimit, 12, 96)),
  };
}

/** Validate persisted data before it reaches timers or native window operations. */
export function reconcileState(value: unknown, now = Date.now()): AppState {
  const initial = createInitialState(now);
  const source = record(value);
  if (source.version !== 1) return initial;
  const workspaces = unique(list(source.workspaces).map(item => sanitizeWorkspace(item, now)).filter((item): item is Workspace => item !== null));
  const workspaceIds = new Set(workspaces.map(item => item.id));
  const scenes = unique(list(source.scenes).flatMap(value => {
    const scene = record(value);
    const key = id(scene.id);
    const kind = text(scene.kind);
    if (!key || !['work', 'cinema', 'focus'].includes(kind)) return [];
    return [{ id: key, name: text(scene.name, '场景', 80), description: text(scene.description, '', 500), kind: kind as Scene['kind'], quiet: flag(scene.quiet, kind === 'cinema') }];
  }));
  if (!scenes.length) scenes.push(...initial.scenes);
  const sceneIds = new Set(scenes.map(item => item.id));
  workspaces.forEach(workspace => { if (!sceneIds.has(workspace.sceneId)) workspace.sceneId = scenes[0].id; });
  const tasks = unique(list(source.tasks).map(sanitizeTask).filter((item): item is Task => item !== null)).map(task => ({ ...task, workspaceId: task.workspaceId && workspaceIds.has(task.workspaceId) ? task.workspaceId : null }));
  const notes = unique(list(source.notes).map(sanitizeNote).filter((item): item is Note => item !== null)).map(note => ({ ...note, workspaceId: note.workspaceId && workspaceIds.has(note.workspaceId) ? note.workspaceId : null }));
  const focusSource = record(source.focus);
  const endAt = timestamp(focusSource.endAt);
  const durationMinutes = Math.round(finite(focusSource.durationMinutes, 50, 1, 180));
  const focus: FocusState = {
    durationMinutes, startedAt: timestamp(focusSource.startedAt), remainingSeconds: Math.ceil(finite(focusSource.remainingSeconds, durationMinutes * 60, 0, 10800)),
    endAt, running: flag(focusSource.running, false) && endAt !== null,
    workspaceId: workspaceIds.has(id(focusSource.workspaceId)) ? id(focusSource.workspaceId) : null,
    taskId: tasks.some(task => task.id === focusSource.taskId) ? id(focusSource.taskId) : null,
    completedSessions: Math.floor(finite(focusSource.completedSessions, 0)), totalMinutes: finite(focusSource.totalMinutes, 0),
    completedAt: timestamp(focusSource.completedAt),
  };
  if (!focus.running) focus.endAt = null;
  // v0.1 data created before explicit session identity can still contain a paused session.
  if (focus.startedAt === null && (focus.running || (focus.remainingSeconds > 0 && focusSource.completedAt == null && (focusSource.workspaceId != null || focusSource.taskId != null || focus.remainingSeconds < durationMinutes * 60)))) focus.startedAt = now;
  if (focus.remainingSeconds === 0 && !focus.running) focus.startedAt = null;
  const reminders = record(source.reminderState);
  const snoozed = record(reminders.snoozedUntil);
  const settings = sanitizeSettings(source.settings, initial.settings);
  return {
    version: 1, workspaces, scenes, tasks, notes, focus,
    activeWorkspaceId: workspaceIds.has(id(source.activeWorkspaceId)) ? id(source.activeWorkspaceId) : workspaces[0]?.id ?? '',
    activeSceneId: sceneIds.has(id(source.activeSceneId)) ? id(source.activeSceneId) : scenes[0].id,
    settings,
    colors: [...new Set(list(source.colors).map(normalizeColor).filter((color): color is string => !!color))].slice(0, settings.colorHistoryLimit),
    palettes: unique(list(source.palettes).map(sanitizePalette).filter(palette => palette.colors.length)).slice(0, 48),
    shelf: unique(list(source.shelf).map(item => sanitizeShelfItem(item, now)).filter((item): item is ShelfItem => item !== null)),
    reminderState: {
      dismissedIds: [...new Set(list(reminders.dismissedIds).map(value => text(value, '', 300)).filter(Boolean))].slice(-512),
      snoozedUntil: Object.fromEntries(Object.entries(snoozed).filter(([, until]) => timestamp(until) !== null).slice(-512).map(([key, until]) => [key.slice(0, 300), until as number])),
    },
  };
}

export function getFocusRemaining(focus: FocusState, now = Date.now()): number {
  return focus.running && focus.endAt !== null ? Math.max(0, Math.ceil((focus.endAt - now) / 1000)) : focus.remainingSeconds;
}

export function isFocusActive(focus: FocusState): boolean {
  return focus.running || (focus.startedAt !== null && focus.remainingSeconds > 0);
}

function completeFocus(state: AppState, now: number): AppState {
  if (!state.focus.running || state.focus.endAt === null || state.focus.endAt > now) return state;
  return { ...state, focus: { ...state.focus, running: false, startedAt: null, remainingSeconds: 0, endAt: null, completedAt: state.focus.endAt, completedSessions: state.focus.completedSessions + 1, totalMinutes: state.focus.totalMinutes + state.focus.durationMinutes } };
}

function reorderDockItems<T extends { id: string }>(
  items: T[], belongs: (item: T) => boolean, id: string, targetId: string, after: boolean,
) {
  const group = items.filter(belongs);
  const from = group.findIndex(item => item.id === id);
  if (from < 0 || id === targetId) return items;
  const [moving] = group.splice(from, 1);
  const target = group.findIndex(item => item.id === targetId);
  if (target < 0) return items;
  const destination = target + (after ? 1 : 0);
  if (from === destination) return items;
  group.splice(destination, 0, moving);
  let index = 0;
  return items.map(item => belongs(item) ? group[index++] : item);
}

export function reduceState(state: AppState, action: Action, now = Date.now()): AppState {
  if (!action || typeof action !== 'object') return state;
  switch (action.type) {
    case 'widget.reorder': {
      const { widgetOrder, hiddenWidgets } = state.settings;
      const canMove = (id: WidgetId) => !hiddenWidgets.includes(id);
      const visible = widgetOrder.filter(canMove);
      const from = visible.indexOf(action.id);
      const to = visible.indexOf(action.targetId);
      if (from < 0 || to < 0 || from === to) return state;
      visible.splice(from, 1);
      visible.splice(to, 0, action.id);
      let slot = 0;
      return { ...state, settings: { ...state.settings, widgetOrder: widgetOrder.map(id => canMove(id) ? visible[slot++] : id) } };
    }
    case 'dock.reorder': {
      if (typeof action.after !== 'boolean') return state;
      if (action.group === 'layout') {
        const workspaces = reorderDockItems(state.workspaces, item => item.windows.length > 0 || item.urls.length > 0, action.id, action.targetId, action.after);
        return workspaces === state.workspaces ? state : { ...state, workspaces };
      }
      if (action.group === 'app') {
        const shelf = reorderDockItems(state.shelf, item => item.kind === 'shortcut', action.id, action.targetId, action.after);
        return shelf === state.shelf ? state : { ...state, shelf };
      }
      return state;
    }
    case 'workspace.add': {
      const workspace = sanitizeWorkspace(action.workspace, now);
      if (!workspace || state.workspaces.some(item => item.id === workspace.id)) return state;
      if (!state.scenes.some(scene => scene.id === workspace.sceneId)) workspace.sceneId = state.activeSceneId;
      return { ...state, workspaces: [...state.workspaces, workspace], activeWorkspaceId: workspace.id, activeSceneId: workspace.sceneId };
    }
    case 'workspace.update':
      return { ...state, workspaces: state.workspaces.map(workspace => {
        if (workspace.id !== action.id) return workspace;
        const updated = sanitizeWorkspace({ ...workspace, ...record(action.changes), id: workspace.id, updatedAt: now }, now)!;
        if (!state.scenes.some(scene => scene.id === updated.sceneId)) updated.sceneId = workspace.sceneId;
        return updated;
      }) };
    case 'workspace.delete': {
      if (!state.workspaces.some(workspace => workspace.id === action.id)) return state;
      const workspaces = state.workspaces.filter(workspace => workspace.id !== action.id);
      return {
        ...state, workspaces, activeWorkspaceId: state.activeWorkspaceId === action.id ? workspaces[0]?.id ?? '' : state.activeWorkspaceId,
        tasks: state.tasks.map(task => task.workspaceId === action.id ? { ...task, workspaceId: null } : task),
        notes: state.notes.map(note => note.workspaceId === action.id ? { ...note, workspaceId: null } : note),
        focus: state.focus.workspaceId === action.id ? { ...state.focus, workspaceId: null } : state.focus,
      };
    }
    case 'workspace.activate': {
      const workspace = state.workspaces.find(item => item.id === action.id);
      if (!workspace) return state;
      return {
        ...state,
        activeWorkspaceId: workspace.id,
        activeSceneId: state.scenes.some(scene => scene.id === workspace.sceneId) ? workspace.sceneId : state.activeSceneId,
        workspaces: action.launched === true
          ? state.workspaces.map(item => item.id === workspace.id ? { ...item, lastLaunchedAt: now } : item)
          : state.workspaces,
      };
    }
    case 'scene.activate':
      return state.scenes.some(scene => scene.id === action.id) ? { ...state, activeSceneId: action.id } : state;
    case 'task.add': {
      const task = sanitizeTask(action.task);
      if (task?.workspaceId && !state.workspaces.some(workspace => workspace.id === task.workspaceId)) task.workspaceId = null;
      return task && !state.tasks.some(item => item.id === task.id) ? { ...state, tasks: [...state.tasks, task] } : state;
    }
    case 'task.update': {
      let resetReminder = false;
      const tasks = state.tasks.map(task => {
        if (task.id !== action.id) return task;
        const updated = sanitizeTask({ ...task, ...record(action.changes), id: task.id })!;
        if (updated.workspaceId && !state.workspaces.some(workspace => workspace.id === updated.workspaceId)) updated.workspaceId = null;
        if (updated.dueAt !== task.dueAt || (task.completed && !updated.completed)) {
          updated.remindedAt = null;
          resetReminder = true;
        }
        return updated;
      });
      const prefix = `task:${action.id}:`;
      return { ...state, tasks, reminderState: resetReminder ? { dismissedIds: state.reminderState.dismissedIds.filter(item => !item.startsWith(prefix)), snoozedUntil: Object.fromEntries(Object.entries(state.reminderState.snoozedUntil).filter(([key]) => !key.startsWith(prefix))) } : state.reminderState };
    }
    case 'task.delete':
      return { ...state, tasks: state.tasks.filter(task => task.id !== action.id), focus: state.focus.taskId === action.id ? { ...state.focus, taskId: null } : state.focus };
    case 'note.add': {
      const note = sanitizeNote(action.note);
      if (note?.workspaceId && !state.workspaces.some(workspace => workspace.id === note.workspaceId)) note.workspaceId = null;
      return note && !state.notes.some(item => item.id === note.id) ? { ...state, notes: [...state.notes, note] } : state;
    }
    case 'note.update':
      return { ...state, notes: state.notes.map(note => {
        if (note.id !== action.id) return note;
        const updated = sanitizeNote({ ...note, ...record(action.changes), id: note.id })!;
        if (updated.workspaceId && !state.workspaces.some(workspace => workspace.id === updated.workspaceId)) updated.workspaceId = null;
        return updated;
      }) };
    case 'note.delete':
      return { ...state, notes: state.notes.filter(note => note.id !== action.id) };
    case 'focus.start': {
      const minutes = Math.round(finite(action.minutes, 50, 1, 180));
      return { ...state, focus: { ...state.focus, durationMinutes: minutes, startedAt: now, remainingSeconds: minutes * 60, endAt: now + minutes * 60000, running: true, workspaceId: state.workspaces.some(item => item.id === action.workspaceId) ? action.workspaceId : null, taskId: state.tasks.some(item => item.id === action.taskId) ? action.taskId : null, completedAt: null } };
    }
    case 'focus.pause': {
      if (!state.focus.running) return state;
      if (getFocusRemaining(state.focus, now) === 0) return completeFocus(state, now);
      return { ...state, focus: { ...state.focus, running: false, remainingSeconds: getFocusRemaining(state.focus, now), endAt: null } };
    }
    case 'focus.resume':
      return state.focus.running || !isFocusActive(state.focus) ? state : { ...state, focus: { ...state.focus, running: true, endAt: now + state.focus.remainingSeconds * 1000, completedAt: null } };
    case 'focus.stop':
      return { ...state, focus: { ...state.focus, running: false, startedAt: null, remainingSeconds: state.focus.durationMinutes * 60, endAt: null, workspaceId: null, taskId: null, completedAt: null } };
    case 'focus.complete':
      return completeFocus(state, now);
    case 'snap.preset': {
      const { monitorKey, preset } = action;
      if (!monitorKey || monitorKey.length > 4096 || (preset !== 'off' && !Object.hasOwn(snapPresets, preset)
        && !state.settings.snapLayouts.some(layout => 'layout:' + layout.id === preset))) return state;
      const settings = { ...state.settings, snapPresets: { ...state.settings.snapPresets, [monitorKey]: preset } };
      return { ...state, settings };
    }
    case 'snap.save': {
      const layout = sanitizeSnapLayout(action.layout);
      if (!layout || !action.monitorKey || action.monitorKey.length > 4096) return state;
      const { snapLayouts, snapPresets } = state.settings;
      const exists = snapLayouts.some(item => item.id === layout.id);
      const monitorKeys = (action.monitorKeys ?? [action.monitorKey]).filter(key => key && key.length <= 4096);
      const applied = `layout:${layout.id}` as const;
      return { ...state, settings: { ...state.settings,
        snapLayouts: exists ? snapLayouts.map(item => item.id === layout.id ? layout : item) : [layout, ...snapLayouts].slice(0, 64),
        snapPresets: { ...snapPresets, ...Object.fromEntries(monitorKeys.map(key => [key, applied])) },
      } };
    }
    case 'snap.delete': {
      const { snapLayouts, snapPresets } = state.settings;
      return { ...state, settings: { ...state.settings, snapLayouts: snapLayouts.filter(item => item.id !== action.id),
        snapPresets: Object.fromEntries(Object.entries(snapPresets).filter(([, value]) => value !== 'layout:' + action.id)),
      } };
    }
    case 'settings.update': {
      const changes = record(action.changes);
      const { widgetMaterial } = changes;
      const materialChanged = isWidgetMaterial(widgetMaterial) && widgetMaterial !== state.settings.widgetMaterial;
      const settings = sanitizeSettings({
        ...state.settings,
        ...(materialChanged ? { settingsTransparency: undefined, widgetTransparency: undefined } : {}),
        ...(materialChanged && widgetMaterial === 'diffused' ? { diffusionStyle: 'stepped', steppedPalette: 'ocean' } : {}),
        ...(materialChanged && widgetMaterial === 'sketch' ? { theme: 'light' } : {}),
        ...changes,
      }, state.settings);
      if (settings.sedentaryEnabled && !state.settings.sedentaryEnabled) settings.lastBreakAt = now;
      return { ...state, settings, colors: state.colors.slice(0, settings.colorHistoryLimit) };
    }
    case 'break.reset':
      return { ...state, settings: { ...state.settings, lastBreakAt: now } };
    case 'palette.add': {
      const palette = sanitizePalette(action.palette);
      if (!palette.id || !palette.colors.length || state.palettes.some(item => item.id === palette.id)) return state;
      return { ...state, palettes: [palette, ...state.palettes].slice(0, 48) };
    }
    case 'palette.remove':
      return { ...state, palettes: state.palettes.filter(palette => palette.id !== action.id) };
    case 'palette.removeColor': {
      const hex = normalizeColor(action.hex);
      return { ...state, palettes: state.palettes.map(palette => palette.id === action.id
        ? { ...palette, colors: palette.colors.filter(color => color !== hex) } : palette).filter(palette => palette.colors.length) };
    }
    case 'color.clear':
      return { ...state, colors: [], palettes: [] };
    case 'color.add':
    case 'color.remove': {
      const hex = normalizeColor(action.hex);
      if (!hex) return state;
      const colors = state.colors.filter(color => color !== hex);
      return { ...state, colors: action.type === 'color.add' ? [hex, ...colors].slice(0, state.settings.colorHistoryLimit) : colors };
    }
    case 'shelf.add': {
      const paths = new Set(state.shelf.map(item => (item.kind || 'file') + ':' + item.path.toLocaleLowerCase()));
      const items = list(action.items).map(item => sanitizeShelfItem(item, now)).filter((item): item is ShelfItem => item !== null).filter(item => {
        const path = (item.kind || 'file') + ':' + item.path.toLocaleLowerCase();
        if (paths.has(path)) return false;
        paths.add(path);
        return true;
      });
      return { ...state, shelf: unique([...state.shelf, ...items]).slice(0, 2000) };
    }
    case 'shelf.remove':
      return { ...state, shelf: state.shelf.filter(item => item.id !== action.id) };
    case 'reminder.dismiss': {
      if (!action.reminder || !id(action.reminder.id)) return state;
      const reminder = action.reminder;
      const snoozedUntil = { ...state.reminderState.snoozedUntil };
      delete snoozedUntil[reminder.id];
      return {
        ...state,
        tasks: reminder.kind === 'task' ? state.tasks.map(task => task.id === reminder.taskId ? { ...task, remindedAt: now } : task) : state.tasks,
        settings: reminder.kind === 'break' ? { ...state.settings, lastBreakAt: now } : state.settings,
        reminderState: { dismissedIds: [...new Set([...state.reminderState.dismissedIds, reminder.id])].slice(-512), snoozedUntil },
      };
    }
    case 'reminder.snooze': {
      if (!action.reminder || !id(action.reminder.id)) return state;
      const minutes = finite(action.minutes, 10, 1, 1440);
      return { ...state, reminderState: { dismissedIds: state.reminderState.dismissedIds.filter(item => item !== action.reminder.id), snoozedUntil: { ...state.reminderState.snoozedUntil, [action.reminder.id]: now + minutes * 60000 } } };
    }
    default:
      return state;
  }
}

/** Reminders remain pending until dismissed/snoozed; the shell deduplicates visible IDs. */
export function getDueReminders(state: AppState, now = Date.now(), language: Language = 'zh-CN'): Reminder[] {
  const label = (key: string, ...values: unknown[]) => translate(language, key, ...values);
  if (state.scenes.find(scene => scene.id === state.activeSceneId)?.quiet) return [];
  const reminders: Reminder[] = [];
  for (const task of state.tasks) {
    if (!task.completed && task.dueAt !== null && task.dueAt <= now && (task.remindedAt === null || task.remindedAt < task.dueAt)) {
      reminders.push({ id: `task:${task.id}:${task.dueAt}`, kind: 'task', title: task.title, body: label('{0} · 到时间了', task.workspaceId ? state.workspaces.find(workspace => workspace.id === task.workspaceId)?.name || label('待办事项') : label('全局待办')), taskId: task.id, important: task.important });
    }
  }
  const focusDeadline = state.focus.running ? state.focus.endAt : state.focus.completedAt;
  if (focusDeadline !== null && focusDeadline <= now) {
    reminders.push({ id: `focus:${focusDeadline}`, kind: 'focus', title: label('这一段专注完成了'), body: label('已完成 {0} 分钟专注，休息一下吧。', state.focus.durationMinutes), important: false });
  }
  if (state.settings.sedentaryEnabled && now >= state.settings.lastBreakAt + state.settings.sedentaryMinutes * 60000) {
    reminders.push({ id: `break:${state.settings.lastBreakAt}`, kind: 'break', title: label('起来活动一下吧'), body: label('已经工作 {0} 分钟，站起来走走，让眼睛也休息一下。', state.settings.sedentaryMinutes), important: false });
  }
  return reminders.filter(reminder => !state.reminderState.dismissedIds.includes(reminder.id) && (state.reminderState.snoozedUntil[reminder.id] ?? 0) <= now).sort((a, b) => Number(b.important) - Number(a.important));
}


