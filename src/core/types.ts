import type { SnapChoice, SnapLayout } from './snap';

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DisplayInfo {
  id: string;
  displayNumber?: number;
  monitorDevicePaths?: string[];
  label: string;
  bounds: Bounds;
  workArea: Bounds;
  scaleFactor: number;
  rotation: number;
  primary: boolean;
}

export interface CapturedWindow {
  handle: string;
  title: string;
  processName: string;
  exePath: string;
  folderPath?: string;
  folderTabs?: string[];
  nativePlacement?: { bounds: Bounds; displayBounds: Bounds; scaleFactor: number };
  bounds: Bounds;
  displayId: string;
  displayKey?: string;
  displayFrame?: Bounds;
  maximized: boolean;
  launchArguments?: string;
  launchElevated?: boolean;
}


export const workspaceIcons = ['grid', 'work', 'code', 'design', 'monitor', 'folder', 'book', 'star'] as const;
export type WorkspaceIcon = typeof workspaceIcons[number];

export interface Workspace {
  icon?: WorkspaceIcon;
  id: string;
  name: string;
  description: string;
  color: string;
  sceneId: string;
  windows: CapturedWindow[];
  moveExistingWindows?: boolean;
  urls: string[];
  updatedAt: number;
  lastLaunchedAt?: number;
}

export interface Scene {
  id: string;
  name: string;
  description: string;
  kind: 'work' | 'cinema' | 'focus';
  quiet: boolean;
}

export interface Task {
  id: string;
  workspaceId: string | null;
  title: string;
  dueAt: number | null;
  completed: boolean;
  important: boolean;
  remindedAt: number | null;
}

export const noteColors = ['cream', 'sage', 'blue', 'rose', 'lavender', 'peach', 'black', 'white'] as const;
export type NoteColor = typeof noteColors[number];

export interface Note {
  id: string;
  workspaceId: string | null;
  title: string;
  body: string;
  color: NoteColor;
  textColor?: 'black' | 'white';
  stackPinned?: boolean;
  pinned: boolean;
  opacity: number;
}

export interface ShelfItem {
  kind?: 'shortcut';
  id: string;
  name: string;
  path: string;
  size: number;
  addedAt: number;
}

export interface FocusState {
  durationMinutes: number;
  startedAt: number | null;
  remainingSeconds: number;
  endAt: number | null;
  running: boolean;
  workspaceId: string | null;
  taskId: string | null;
  completedSessions: number;
  totalMinutes: number;
  completedAt: number | null;
}

export const widgetIds = ['system', 'agentUsage', 'colors', 'osd', 'transfer', 'notes', 'tasks', 'clipboard'] as const;
export const popupShadowInset = 16;
export type WidgetId = typeof widgetIds[number];
export const defaultColorShortcut = 'Super+Shift+C';
export const steppedPalettes = ['rose', 'ocean', 'jade', 'amber'] as const;
export type SteppedPalette = typeof steppedPalettes[number];
export const defaultClipboardShortcut = 'Alt+V';
export const colorShortcutModifiers = ['Super+Shift', 'Super+Alt', 'Control+Shift', 'Control+Alt', 'Alt+Shift', 'Control+Alt+Shift'] as const;
export const clipboardShortcutModifiers = ['Alt', ...colorShortcutModifiers] as const;
export const colorShortcutKeys = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.split('');
export const defaultWorkbenchShortcut = 'Control+Alt+Space';
export const workbenchShortcutModifiers = ['Control', 'Alt', 'Super', ...colorShortcutModifiers] as const;
export const workbenchShortcutKeys = ['Space', ...colorShortcutKeys, ...Array.from({ length: 12 }, (_, i) => 'F' + (i + 1))];

export const colorFormats = ['HEX', 'RGB', 'HSL', 'HSV', 'CMYK'] as const;
export type ColorFormat = typeof colorFormats[number];
export type DockEdge = 'top' | 'left' | 'right';
export type RevealRegion = 'top' | 'left' | 'center' | 'right' | 'corners';
export type PanelLayout = { edge: DockEdge; portrait: boolean };
export type MouseCalibration = Partial<Bounds>;
export type MouseDisplay = {
  id: string; label: string; primary: boolean; pixels: Bounds; physical: Bounds; measured: boolean;
};

export interface Settings {
  snapEnabled: boolean;
  snapShortcut: string;
  snapPresets: Partial<Record<string, SnapChoice>>;
  snapLayouts: SnapLayout[];
  paletteExportPrefix: string;
  solarBrightness: {
    enabled: boolean;
    latitude: number | null;
    longitude: number | null;
    transition: number;
    monitors: Record<string, { day: number; night: number }>;
    pausedUntil: Record<string, number>;
  };
  clipboardHistory: { enabled: boolean; limit: number; ignoredApps: string[] };
  clipboardShortcut: string;
  clipboardShortcutEnabled: boolean;
  workbenchShortcut: string;
  workbenchShortcutEnabled: boolean;
  taskReminderStyle: 'run' | 'peek' | 'popup';
  sedentaryEnabled: boolean;
  sedentaryMinutes: number;
  lastBreakAt: number;
  settingsTransparency: number;
  widgetTransparency: number;
  explorerDefaultSize: boolean;
  explorerCenterOnPrimary: boolean;
  reduceMotion: boolean;
  closeToTray: boolean;
  edgeReveal: boolean;
  revealRegion: RevealRegion;
  dockEdge: DockEdge;
  monitorEdges: Record<string, DockEdge | 'off'>;
  revealDelay: number;
  hideDelay: number;
  dockMagnification: number;
  dockHoldDelay: number;
  hiddenWidgets: WidgetId[];
  widgetOrder: WidgetId[];
  systemTimeZone: string;
  widgetsCollapsed: boolean;
  widgetOutline: boolean;
  theme: 'system' | 'light' | 'dark';
  language: 'system' | 'zh-CN' | 'en';
  widgetMaterial: 'solid' | 'glass' | 'diffused' | 'sketch';
  diffusionStyle: 'soft' | 'stepped';
  steppedPalette: SteppedPalette;
  widgetPinned: boolean;
  mouseAcrossDisplays: boolean;
  mouseCalibration: Record<string, MouseCalibration>;
  colorShortcut: string;
  colorShortcutEnabled: boolean;
  colorFormat: ColorFormat;
  copyPickedColor: boolean;
  colorHistoryLimit: number;
}

export interface Reminder {
  id: string;
  kind: 'task' | 'focus' | 'break';
  title: string;
  body: string;
  taskId?: string;
  important: boolean;
}

export interface AppState {
  version: 1;
  workspaces: Workspace[];
  activeWorkspaceId: string;
  activeSceneId: string;
  scenes: Scene[];
  tasks: Task[];
  notes: Note[];
  focus: FocusState;
  settings: Settings;
  shelf: ShelfItem[];
  colors: string[];
  palettes: { id: string; name: string; colors: string[] }[];
  reminderState: {
    dismissedIds: string[];
    snoozedUntil: Record<string, number>;
  };
}

export type Action =
  | { type: 'widget.reorder'; id: WidgetId; targetId: WidgetId }
  | { type: 'workspace.add'; workspace: Workspace }
  | { type: 'workspace.update'; id: string; changes: Partial<Omit<Workspace, 'id'>> }
  | { type: 'workspace.delete'; id: string }
  | { type: 'workspace.activate'; id: string; launched?: boolean }
  | { type: 'dock.reorder'; group: 'layout' | 'app'; id: string; targetId: string; after: boolean }
  | { type: 'scene.activate'; id: string }
  | { type: 'task.add'; task: Task }
  | { type: 'task.update'; id: string; changes: Partial<Omit<Task, 'id'>> }
  | { type: 'task.delete'; id: string }
  | { type: 'note.add'; note: Note }
  | { type: 'note.update'; id: string; changes: Partial<Omit<Note, 'id'>> }
  | { type: 'note.delete'; id: string }
  | { type: 'focus.start'; minutes: number; workspaceId: string | null; taskId: string | null }
  | { type: 'focus.pause' }
  | { type: 'focus.resume' }
  | { type: 'focus.stop' }
  | { type: 'focus.complete' }
  | { type: 'settings.update'; changes: Partial<Settings> }
  | { type: 'snap.preset'; monitorKey: string; preset: SnapChoice }
  | { type: 'snap.save'; layout: SnapLayout; monitorKey: string; monitorKeys?: string[] }
  | { type: 'snap.delete'; id: string }
  | { type: 'break.reset' }
  | { type: 'color.add' | 'color.remove'; hex: string }
  | { type: 'color.clear' }
  | { type: 'palette.add'; palette: AppState['palettes'][number] }
  | { type: 'palette.remove'; id: string }
  | { type: 'palette.removeColor'; id: string; hex: string }
  | { type: 'shelf.add'; items: ShelfItem[] }
  | { type: 'shelf.remove'; id: string }
  | { type: 'reminder.dismiss'; reminder: Reminder }
  | { type: 'reminder.snooze'; reminder: Reminder; minutes: number };

