import type { AppState, Action, Bounds, ColorFormat, DisplayInfo, MouseDisplay, PanelLayout, CapturedWindow, ShelfItem, Reminder } from './core/types';
import type { PaletteDraft } from './core/image-palette';
import type { PaletteExportFormat } from './core/palette-export';
import { createInitialState, reduceState, reconcileState, getDueReminders } from './core/model';
import { resolveLanguage, t } from './core/i18n';

import type { SnapEditorData, SnapLayout, SnapMenuData, SnapPointer } from './core/snap';

export type Surface = 'main' | 'quick' | 'audio-panel' | 'power-panel' | 'note' | 'reminder' | 'notes' | 'tasks' | 'osd' | 'add' | 'shortcuts' | 'workspace-edit' | 'color-comparison' | 'image-palette' | 'transfer-pin' | 'clipboard-history' | 'task-edit' | 'task-date' | 'cat-reminder' | 'snap-menu' | 'snap-editor';
export type ClipboardEntry = { id: string; title: string; kind: 'text' | 'link' | 'image'; app: string; copiedAt: number; pinned: boolean };
export type TransferPinSource = { path: string; name: string; width: number; height: number; data?: string };
export interface MonitorStatus { id: string; name: string; width: number; height: number; hz: number | null; brightness: number | null; contrast: number | null; red: number | null; green: number | null; blue: number | null; hdr: boolean | null; temperature: number | null; failed?: boolean }
export type MonitorChange = { id: string } & (
  { field: 'brightness' | 'contrast' | 'red' | 'green' | 'blue'; percent: number } |
  { field: 'hdr'; enabled: boolean } |
  { field: 'temperature'; preset: number }
);
export type DisplayMode = { width: number; height: number; hz: number };
export type DisplayAdjustment = { action: 'mode' } & DisplayMode | { action: 'rotation'; rotation: number } | { action: 'input'; source: number };
export type DisplayAdvanced = { current: DisplayMode & { rotation: number }; modes: DisplayMode[]; input: number | null; sources: number[] };
export type TransferItem = { id: string; kind: 'file' | 'image' | 'text'; title: string; value: string; addedAt: number };
export type TransferInput = { paths?: string[]; text?: string; imageBase64?: string };
export interface NativeApi {
  mouseLayout(): Promise<{ monitors: MouseDisplay[]; active: boolean; failed: boolean }>;
  mouseRulers(visible: boolean, preview?: { id: string; x: number; y: number }): Promise<void>;
  syncDisplayPositions(): Promise<boolean>;
  pickColor(): Promise<string | undefined>;
  copyColor(hex: string, format?: ColorFormat): Promise<void>;
  colorMenu(hex: string, paletteId?: string): Promise<void>;
  shortcutMenu(id: string): Promise<void>;
  paletteMenu(paletteId: string): Promise<void>;
  exportColorPalette(colors: string[], format: PaletteExportFormat, name?: string): Promise<string | undefined>;
  clipboardList(query: string): Promise<ClipboardEntry[]>;
  clipboardPreview(id: string): Promise<string>;
  clipboardShortcutReady(): Promise<boolean>;
  clipboardPin(id: string, pinned: boolean): Promise<void>;
  clipboardRemove(id: string): Promise<void>;
  clipboardClear(): Promise<void>;
  clipboardStage(id: string): Promise<void>;
  revealClipboardFile(id: string): Promise<void>;
  clipboardStageImages(): Promise<{ added: number; skipped: number; failed: number }>;
  clipboardRestore(id: string, plain: boolean, paste: boolean): Promise<'copied' | 'pasted'>;
  onClipboardHistory(callback: () => void): () => void;
  onTransfers(callback: () => void): () => void;
  onSolarBrightness(callback: (monitors: MonitorStatus[]) => void): () => void;
  choosePaletteImage(): Promise<File | undefined>;
  readPaletteImage(path: string): Promise<File>;
  openImagePalette(draft: PaletteDraft, anchor: Bounds): Promise<void>;
  imagePaletteDraft(): Promise<PaletteDraft | undefined>;
  onImagePaletteDraft(callback: (draft: PaletteDraft) => void): () => void;
  onColorSettings(callback: () => void): () => void;
  updateComparisonColor(hex: string): Promise<void>;
  onComparisonColor(callback: (original: string, hex: string) => void): () => void;
  onPanelLayout(callback: (layout: PanelLayout) => void): () => void;
  onPanelVisibility(callback: (visible: boolean) => void): () => void;
  grayscale(enabled?: boolean): Promise<boolean>;
  nightLight(enabled?: boolean): Promise<{ enabled: boolean | null }>;
  monitors(request?: MonitorChange): Promise<MonitorStatus[]>;
  displayAdvanced(id: string): Promise<DisplayAdvanced>;
  adjustDisplay(id: string, change: DisplayAdjustment, inputLabel?: string): Promise<boolean>;
  setEditing(active: boolean): Promise<void>;
  startup(enabled?: boolean): Promise<boolean | null>;
  resetWidgetSize(): Promise<void>;
  resizeWidget(phase: 'start' | 'move' | 'end', point?: { x: number; y: number; direction: string }): Promise<void>;
  setDockRailHeight(height: number): Promise<void>;
  appearance(): Promise<{dark: boolean; language: string}>;
  getState(): Promise<AppState>;
  dispatch(action: Action): Promise<AppState>;
  onState(callback: (state: AppState) => void): () => void;
  getDisplays(): Promise<DisplayInfo[]>;
  onDisplays(callback: (displays: DisplayInfo[]) => void): () => void;
  saveTaskDate(value: string): Promise<void>;
  onTaskDate(callback: (value: string) => void): () => void;
  openSurface(surface: Surface, id?: string, anchor?: { x: number; y: number; width: number; height: number }): Promise<void>;
  closeSurface(): Promise<void>;
  minimize(): Promise<void>;
  toggleMaximize(): Promise<void>;
  setPinned(pinned: boolean): Promise<void>;
  captureWorkspace(): Promise<CapturedWindow[]>;
  restoreWorkspace(id: string): Promise<{ restored: number; skipped: number; opened: number; errors: string[] }>;
  createWorkspaceShortcut(id: string): Promise<void>;
  applications(): Promise<{ name: string; path: string }[]>;
  shortcutIcon(file: string): Promise<string>;
  chooseFiles(kind?: 'app' | 'file' | 'folder' | boolean): Promise<ShelfItem[]>;
  openFile(path: string): Promise<string>;
  revealFile(path: string): Promise<void>;
  listTransfers(): Promise<TransferItem[]>;
  addTransfers(input: TransferInput): Promise<TransferItem[]>;
  pasteTransfers(): Promise<TransferItem[]>;
  copyTransfer(id: string): Promise<void>;
  openTransfer(id: string): Promise<string>;
  revealTransferFile(id: string): Promise<void>;
  removeTransfer(id: string): Promise<TransferItem[]>;
  clearTransfers(): Promise<TransferItem[]>;
  photoshopReferences(ids: string[], layerName: string): Promise<{ count: number; openedAsDocument: boolean }>;
  transferPreview(id: string): Promise<string>;
  pinTransfer(id: string): Promise<void>;
  transferPinSource(): Promise<TransferPinSource>;
  resizeTransferPin(factor: number | null, anchor: { x: number; y: number }): Promise<void>;
  exportTransferImages(): Promise<{ exported: number; failed: number } | null>;
  dragTransfer(id: string): Promise<void>;
  pathForDroppedFile(file: File): string;
  getSystemInfo(): Promise<{ platform: string; version: string; dataPath: string; shortcutRegistered: boolean; colorShortcutRegistered?: boolean; snapShortcutRegistered?: boolean }>;
  undoSnap(): Promise<boolean>;
  getSnapMenu(): Promise<SnapMenuData | null>;
  onSnapMenu(callback: (data: SnapMenuData | null) => void): () => void;
  onSnapPointer(callback: (point: SnapPointer) => void): () => void;
  finishSnapMenu(token: number): Promise<void>;
  moveSnap(token: number, screenId: string, group: number, zone: number): Promise<string>;
  openSnapEditor(monitorKey: string, layout: SnapLayout): Promise<void>;
  getSnapEditor(): Promise<SnapEditorData | null>;
  updateSnapEditor(layout: SnapLayout): Promise<void>;
  finishSnapEditor(save: boolean, layout?: SnapLayout): Promise<void>;
  getReminder(): Promise<Reminder | null>;
  previewTaskReminder(): Promise<void>;
  onReminder(callback: (reminder: Reminder | null) => void): () => void;
  quit(): Promise<void>;
}
declare global { interface Window { museq?: NativeApi } }
export const isNative = !!window.museq;
const key = 'museq.preview.v1';
let previewState: AppState;
try {
  const saved = localStorage.getItem(key);
  previewState = saved ? reconcileState(JSON.parse(saved)) : createInitialState(Date.now(), resolveLanguage('system', navigator.language));
} catch { previewState = createInitialState(Date.now(), resolveLanguage('system', navigator.language)); }
const listeners = new Set<(state: AppState) => void>();
const previewApi: NativeApi = {
  mouseLayout: async () => ({ monitors: [], active: false, failed: false }),
  mouseRulers: async () => {},
  syncDisplayPositions: async () => false,
  pickColor: async () => undefined,
  onColorSettings: () => () => {},
  updateComparisonColor: async () => {},
  onComparisonColor: () => () => {},
  onPanelLayout: () => () => {},
  onPanelVisibility: () => () => {},
  colorMenu: async () => {},
  shortcutMenu: async id => {
    if (window.confirm(t('删除快捷方式'))) await api.dispatch({ type: 'shelf.remove', id });
  },
  paletteMenu: async () => {},
  exportColorPalette: async () => undefined,
  clipboardList: async () => [], clipboardPreview: async () => '', clipboardShortcutReady: async () => false,
  clipboardPin: async () => {}, clipboardRemove: async () => {}, clipboardClear: async () => {},
  clipboardStage: async () => {}, clipboardStageImages: async () => ({added:0,skipped:0,failed:0}), clipboardRestore: async () => 'copied',
  revealClipboardFile: async () => {}, revealTransferFile: async () => {},
  onClipboardHistory: () => () => {}, onTransfers: () => () => {}, onSolarBrightness: () => () => {},
  choosePaletteImage: async () => undefined,
  readPaletteImage: async () => { throw new Error('Local file paths require PaneDuo desktop'); },
  openImagePalette: async draft => {
    const key = 'museq-preview-image-palette';
    sessionStorage.setItem(key, JSON.stringify(draft));
    try {
      if (!window.open('?surface=image-palette', '_blank', 'width=472,height=478')) throw new Error('Image palette window did not open');
    } finally { sessionStorage.removeItem(key); }
  },
  imagePaletteDraft: async () => {
    const draft = sessionStorage.getItem('museq-preview-image-palette');
    return draft ? JSON.parse(draft) as PaletteDraft : undefined;
  },
  onImagePaletteDraft: () => () => {},
  copyColor: async () => {},
  grayscale: async () => false,
  nightLight: async () => ({ enabled: null }),
  monitors: async () => [],
  displayAdvanced: async () => { throw new Error('请在桌面版中调整显示器'); },
  adjustDisplay: async () => false,
  setEditing: async () => {},
  startup: async () => null,
  resetWidgetSize: async () => {},
  resizeWidget: async () => {},
  setDockRailHeight: async () => {},
  appearance: async () => ({ dark: matchMedia('(prefers-color-scheme: dark)').matches, language: navigator.language }),
  getState: async () => previewState,
  dispatch: async action => {
    const commit = async () => {
      try { const saved = localStorage.getItem(key); if (saved) previewState = reconcileState(JSON.parse(saved)); } catch {}
      previewState = reduceState(previewState, action);
      localStorage.setItem(key, JSON.stringify(previewState));
      listeners.forEach(fn => fn(previewState));
      return previewState;
    };
    return navigator.locks ? navigator.locks.request('museq-preview-state', commit) : commit();
  },
  onState: cb => { listeners.add(cb); return () => { listeners.delete(cb); }; },
  getDisplays: async () => [{ id: 'preview', label: '浏览器预览屏幕', bounds: { x: 0, y: 0, width: screen.width, height: screen.height }, workArea: { x: 0, y: 0, width: screen.availWidth, height: screen.availHeight }, scaleFactor: devicePixelRatio, rotation: 0, primary: true }],
  onDisplays: () => () => {},
  saveTaskDate: async () => {}, onTaskDate: () => () => {},
  openSurface: async (surface, id) => { window.open(`?surface=${surface}${id ? `&id=${encodeURIComponent(id)}` : ''}`, `museq-${surface}-${id || ''}`, 'width=440,height=640'); },
  closeSurface: async () => { if (window.opener) window.close(); else location.search = ''; },
  minimize: async () => {}, toggleMaximize: async () => {}, setPinned: async () => {},
  captureWorkspace: async () => { throw new Error('请在 PaneDuo 桌面版中捕获窗口'); },
  restoreWorkspace: async () => { throw new Error('请在 PaneDuo 桌面版中恢复窗口'); },
  createWorkspaceShortcut: async () => { throw new Error('请在 PaneDuo 桌面版中创建快捷方式'); },
  applications: async () => [], shortcutIcon: async () => "",
  chooseFiles: async () => { throw new Error('请在 PaneDuo 桌面版中选择本地文件'); },
  openFile: async () => '请在桌面版中打开文件', revealFile: async () => {},
  listTransfers: async () => [], addTransfers: async () => [],
  pasteTransfers: async () => { throw new Error('请在桌面版中粘贴'); },
  copyTransfer: async () => {}, openTransfer: async () => '', removeTransfer: async () => [], clearTransfers: async () => [],
  photoshopReferences: async () => ({ count: 0, openedAsDocument: false }),
  transferPreview: async () => '', dragTransfer: async () => {}, pathForDroppedFile: () => '',
  pinTransfer: async () => {}, transferPinSource: async () => { throw new Error('Desktop only'); },
  resizeTransferPin: async () => {},
  exportTransferImages: async () => null,
  getSystemInfo: async () => ({ platform: '浏览器预览', version: '0.1.0', dataPath: '浏览器本地存储', shortcutRegistered: false }),
  undoSnap: async () => false,
  getSnapMenu: async () => null,
  onSnapMenu: () => () => {},
  onSnapPointer: () => () => {},
  finishSnapMenu: async () => {},
  moveSnap: async () => 'expired',
  openSnapEditor: async () => {},
  getSnapEditor: async () => null,
  updateSnapEditor: async () => {},
  finishSnapEditor: async () => {},
  getReminder: async () => getDueReminders(previewState, Date.now(), resolveLanguage(previewState.settings.language, navigator.language))[0] || null,
  previewTaskReminder: async () => {},
  onReminder: () => () => {}, quit: async () => {},
};
window.addEventListener('storage', e => {
  if (e.key === key && e.newValue) { try { previewState = reconcileState(JSON.parse(e.newValue)); listeners.forEach(fn => fn(previewState)); } catch {} }
});
export const api = window.museq || previewApi;


export function openNear(surface: Surface, element: HTMLElement, id?: string) {
  const { x, y, width, height } = element.getBoundingClientRect();
  return api.openSurface(surface, id, { x, y, width, height });
}
