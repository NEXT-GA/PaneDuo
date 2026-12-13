import { monitorDockKey, monitorDockOverride } from '../core/monitor-dock';
import { screenNumber } from '../core/screen-number';
import { t } from '../core/i18n';
import brandIcon from '../../assets/icon.png';
import { useEffect, useState, useRef, type CSSProperties, type ReactNode } from 'react';
import { AppWindow, ChartNoAxesCombined, ChevronRight, ClipboardList, FolderOpen, Grid2X2, Inbox, Minus, Monitor, MousePointer2, Palette, PanelTop, Pipette, Settings, Square, StickyNote, X } from 'lucide-react';
import { api } from '../bridge';
import type { DisplayInfo, DockEdge, RevealRegion, Settings as Preferences } from '../core/types';
import { systemTimeZones, timeZoneCity } from './SystemInfo';
import { colorFormats, colorShortcutModifiers, clipboardShortcutModifiers, colorShortcutKeys, defaultColorShortcut, defaultClipboardShortcut, steppedPalettes } from '../core/types';
import { useApp } from '../store';
import { WorkspaceLibrary, ShortcutLibrary } from './WorkspaceLibrary';
import { defaultWorkbenchShortcut, workbenchShortcutKeys, workbenchShortcutModifiers } from '../core/types';
import { MouseSettings } from './MouseSettings';
import { useFrostedPanes } from '../native/use-frosted-panes';
import { MonitorFace } from './MonitorFace';
import { SolarBrightnessSettings } from './SolarBrightnessSettings';
import { ClipboardHistory } from './ClipboardHistory';
import { surfaceMaterial } from '../system-ui';
import { recordSnapShortcut, snapLayoutAspect, snapPresetFor, type SnapChoice } from '../core/snap';
import { SnapLayoutLibrary } from './SnapLayouts';

const sections = [
  { id: 'workspaces', label: '工作区', icon: Grid2X2 },
  { id: 'shortcuts', label: '快捷方式', icon: AppWindow },
  { id: 'layout', label: '显示器与布局', icon: Monitor },
  { id: 'zones', label: '分区布局', icon: Grid2X2 },
  { id: 'mouse', label: '跨屏鼠标', icon: MousePointer2 },
  { id: 'appearance', label: '外观', icon: Palette },
  { id: 'components', label: '桌面组件', icon: PanelTop },
  { id: 'colors', label: '颜色选择器', icon: Pipette },
  { id: 'solar', label: '日出日落亮度', icon: Monitor },
  { id: 'clipboard', label: '剪贴板历史', icon: ClipboardList },
  { id: 'explorer', label: '资源管理器', icon: FolderOpen },
  { id: 'general', label: '通用', icon: Settings },
] as const;

const components = [
  { id: 'system', label: '系统信息', icon: Monitor },
  { id: 'agentUsage', label: 'AI 用量', icon: ChartNoAxesCombined },
  { id: 'colors', label: '颜色选择器', icon: Pipette },
  { id: 'osd', label: '显示器 OSD', icon: Monitor },
  { id: 'transfer', label: '中转站', icon: Inbox },
  { id: 'notes', label: '便签', icon: StickyNote },
  { id: 'tasks', label: '待办', icon: ClipboardList },
  { id: 'clipboard', label: '剪贴板历史', icon: ClipboardList },
] as const;

function Switch({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled?: boolean; onChange: () => void }) {
  return <button type="button" role="switch" className={'toggle' + (checked ? ' on' : '')} aria-label={label}
    aria-checked={checked} disabled={disabled} onClick={onChange}><span /></button>;
}

function Choices<T extends string | number>({ label, value, options, onChange }: {
  label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (value: T) => void;
}) {
  return <div className="theme-buttons" role="group" aria-label={label}>
    {options.map(([key, text]) => <button type="button" key={key} aria-pressed={value === key} onClick={() => onChange(key)}>{text}</button>)}
  </div>;
}

function Row({ label, children }: { label: ReactNode; children: ReactNode }) {
  return <div className="preferences-row"><span className="prefs-row-label">{label}</span>{children}</div>;
}

const colorShortcutReady = async () => (await api.getSystemInfo()).colorShortcutRegistered !== false;
const workbenchShortcutReady = async () => (await api.getSystemInfo()).shortcutRegistered;
const steppedPaletteLabels = { rose: '粉紫', ocean: '冰蓝', jade: '翡翠', amber: '琥珀' } as const;

export function SettingsWindow() {
  const { state, dispatch, displays, isNative, notify } = useApp();
  const [section, setSection] = useState<typeof sections[number]['id']>(
    () => new URLSearchParams(window.location.search).get('id') === 'colors' ? 'colors' : 'workspaces',
  );
  const { settings } = state;
  const update = (changes: Partial<Preferences>) => void dispatch({ type: 'settings.update', changes }).catch(() => {});
  const current = sections.find(item => item.id === section)!;

  useEffect(() => api.onColorSettings(() => setSection('colors')), []);

  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.key !== ',') return;
      event.preventDefault();
      setSection('general');
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);
  function navItem({ id, label, icon: Icon }: typeof sections[number]) {
    return <button type="button" key={id} className="nav-item" aria-current={section === id ? 'page' : undefined}
      aria-label={t(label)} title={t(label)} onClick={() => setSection(id)}><Icon size={18} strokeWidth={1.7} /><span>{t(label)}</span></button>;
  }

  const frame = useRef<HTMLDivElement>(null);
  const frosted = useFrostedPanes(frame, isNative && settings.widgetMaterial === 'glass' && settings.settingsTransparency < 100, '', 'main');
  return <div ref={frame} style={{ '--surface-strength': (100 - settings.settingsTransparency) + '%' } as CSSProperties} className="preferences app-shell manager" data-material={surfaceMaterial(settings)}
    data-acrylic={false} data-live-frost={frosted}>
    <aside className="sidebar">
      <div className="brand"><i className="brand-symbol" aria-hidden="true" style={{ maskImage: `url("${brandIcon}")` }} />
        <div><strong>PaneDuo</strong></div>
      </div>
      <div className="manager-navigation">
        <nav aria-label={t('我的桌面')}>{sections.slice(0, 2).map(navItem)}</nav>
        <nav aria-label={t('偏好设置')}><h2>{t('偏好设置')}</h2>{sections.slice(2).map(navItem)}</nav>
      </div>
      <div className="manager-displays"><Monitor size={16} aria-hidden="true" /><span>{t('{0} 台显示器', displays.length)}</span></div>
    </aside>
    <section className="main-pane">
      <header className="titlebar drag-region">
        <div className="breadcrumbs"><span>PaneDuo</span><ChevronRight size={12} /><span>{t(current.label)}</span></div>
        <div className="titlebar-actions">
          <button type="button" className="quick-trigger" aria-label={t('快捷工作台')} title={t('快捷工作台')} onClick={() => void api.openSurface('quick')}><PanelTop size={16} /><span>{t('快捷工作台')}</span></button>
          {isNative && <div className="window-controls">
            <button aria-label={t('最小化')} onClick={() => void api.minimize()}><Minus size={14} /></button>
            <button aria-label={t('最大化或还原')} onClick={() => void api.toggleMaximize()}><Square size={13} /></button>
            <button aria-label={t('关闭')} onClick={() => void api.closeSurface()}><X size={16} /></button>
          </div>}
        </div>
      </header>
      <main key={section} className={'content prefs-page prefs-page-' + section}>
        {section !== 'workspaces' && section !== 'shortcuts' && <h1>{t(current.label)}</h1>}
        {section === 'workspaces' && <WorkspaceLibrary />}
        {section === 'shortcuts' && <ShortcutLibrary />}
        {section === 'layout' && <LayoutSettings settings={settings} displays={displays} update={update} openZones={() => setSection('zones')} />}
        {section === 'zones' && <SnapSettings displays={displays} settings={settings} />}
        {section === 'mouse' && <MouseSettings />}
        {section === 'appearance' && <section className="prefs-rows">
          <Row label={t('界面材质')}><Choices<Preferences['widgetMaterial']> label={t('界面材质')} value={settings.widgetMaterial}
            options={[[ 'solid', t("Windows 经典")], ['glass', t('磨砂玻璃')], ['diffused', t('弥散')], ['sketch', t('手绘线稿')]]}
            onChange={widgetMaterial => update({ widgetMaterial })} /></Row>
          {settings.widgetMaterial === 'diffused' && <Row label={t('弥散效果')}>
            <Choices<Preferences['diffusionStyle']> label={t('弥散效果')} value={settings.diffusionStyle}
              options={[[ 'soft', t('柔和')], ['stepped', t('阶梯')]]}
              onChange={diffusionStyle => update({ diffusionStyle })} />
          </Row>}
          {settings.widgetMaterial === 'diffused' && settings.diffusionStyle === 'stepped' && <Row label={t('预设配色')}>
            <div className="theme-buttons stepped-palette-choices" role="group" aria-label={t('预设配色')}>
              {steppedPalettes.map(palette => <button type="button" key={palette} data-stepped-palette={palette}
                aria-pressed={settings.steppedPalette === palette} onClick={() => update({ steppedPalette: palette })}>
                <span className="stepped-palette-swatch" aria-hidden="true" />{t(steppedPaletteLabels[palette])}
              </button>)}
            </div>
          </Row>}
          <Row label={t('明暗')}><Choices<Preferences['theme']> label={t('明暗')} value={settings.theme}
            options={[[ 'system', t('跟随系统')], ['light', t('浅色')], ['dark', t('深色')]]} onChange={theme => update({ theme })} /></Row>
          {([['settingsTransparency', '设置窗口透明度'], ['widgetTransparency', '桌面组件透明度']] as const).map(([key, label]) =>
            <Row key={key} label={t(label)}><label className="prefs-transparency">
              <input aria-label={t(label)} type="range" min={0} max={100} value={settings[key]}
                style={{ '--transparency-progress': settings[key] + '%' } as CSSProperties}
                onChange={event => update({ [key]: Number(event.target.value) })} />
              <output>{settings[key]}%</output>
            </label></Row>)}
          <Row label={t('减少动效')}><Switch label={t('减少动效')} checked={settings.reduceMotion} onChange={() => update({ reduceMotion: !settings.reduceMotion })} /></Row>
        </section>}
        {section === 'components' && <section className="prefs-rows" aria-label={t('桌面组件')}>
          {components.map(({ id, label, icon: Icon }) => <Row key={id} label={<><Icon size={17} aria-hidden="true" /><span>{t(label)}</span></>}>
            <Switch label={t(label)} checked={!settings.hiddenWidgets.includes(id)} onChange={() => update({
              hiddenWidgets: settings.hiddenWidgets.includes(id) ? settings.hiddenWidgets.filter(value => value !== id) : [...settings.hiddenWidgets, id],
            })} />
          </Row>)}
          <Row label={t('布局栏悬停放大')}><label className="prefs-transparency">
            <input type="range" min={0} max={35} value={settings.dockMagnification}
              aria-label={t('布局栏悬停放大')} aria-valuetext={settings.dockMagnification + '%'}
              style={{ '--transparency-progress': (settings.dockMagnification / 35 * 100) + '%' } as CSSProperties}
              onChange={event => update({ dockMagnification: Number(event.target.value) })} />
            <output>{settings.dockMagnification}%</output>
          </label></Row>
          <Row label={t('布局拖动长按时间')}><Choices<number> label={t('布局拖动长按时间')} value={settings.dockHoldDelay}
            options={[...new Set([250, 350, 550, settings.dockHoldDelay])].sort((a, b) => a - b).map(value => [value, t('{0} 毫秒', value)])}
            onChange={dockHoldDelay => update({ dockHoldDelay })} /></Row>
          <Row label={t('第二时区城市')}>
            <select aria-label={t('第二时区城市')} value={settings.systemTimeZone}
              onChange={event => update({ systemTimeZone: event.target.value })}>
              <option value="">{t('仅显示本地时间')}</option>
              {systemTimeZones.map(zone => <option key={zone} value={zone}>{timeZoneCity(zone)} · {zone}</option>)}
            </select>
          </Row>
        </section>}
        {section === 'explorer' && <section className="prefs-rows">
          {([['explorerDefaultSize', '以默认尺寸打开'], ['explorerCenterOnPrimary', '在主屏幕中央打开']] as const).map(([key, label]) =>
            <Row key={key} label={t(label)}><Switch label={t(label)} checked={settings[key]} disabled={!isNative}
              onChange={() => update({ [key]: !settings[key] })} /></Row>)}
        </section>}
        {section === 'general' && <GeneralSettings settings={settings} update={update} />}
        {section === 'solar' && <SolarBrightnessSettings config={settings.solarBrightness}
          update={solarBrightness=>update({solarBrightness})} />}
        {section === 'clipboard' && <ClipboardPreferences settings={settings} update={update} isNative={isNative} />}
        {section === 'colors' && <section className="prefs-rows">
          <ShortcutSetting label={t('取色快捷键')} value={settings.colorShortcut} disabled={!isNative}
            enabled={settings.colorShortcutEnabled} inlineToggle toggleLabel={t('启用取色快捷键')}
            setEnabled={colorShortcutEnabled => dispatch({ type: 'settings.update', changes: { colorShortcutEnabled } })}
            modifiersList={colorShortcutModifiers} defaultValue={defaultColorShortcut} checkReady={colorShortcutReady}
            save={colorShortcut => dispatch({ type: 'settings.update', changes: { colorShortcut } })} />
          <Row label={t('默认颜色格式')}><Choices<Preferences['colorFormat']> label={t('默认颜色格式')} value={settings.colorFormat}
            options={colorFormats.map(format => [format, format])} onChange={colorFormat => update({ colorFormat })} /></Row>
          <Row label={t('取色后自动复制')}><Switch label={t('取色后自动复制')} checked={settings.copyPickedColor}
            onChange={() => update({ copyPickedColor: !settings.copyPickedColor })} /></Row>
          <Row label={t('保留色块数量')}><Choices<number> label={t('保留色块数量')} value={settings.colorHistoryLimit}
            options={[...new Set([12, 24, 48, 96, settings.colorHistoryLimit])].sort((a, b) => a - b).map(value => [value, String(value)])}
            onChange={colorHistoryLimit => update({ colorHistoryLimit })} /></Row>
          <Row label={t('导出变量前缀')}><input aria-label={t('导出变量前缀')} defaultValue={settings.paletteExportPrefix}
            maxLength={40} onBlur={event=>update({paletteExportPrefix:event.target.value})}
            onKeyDown={event=>{if(event.key==='Enter')event.currentTarget.blur();}} /></Row>
        </section>}
      </main>
    </section>
  </div>;
}


function ClipboardPreferences({settings,update,isNative}:{settings:Preferences;update:(changes:Partial<Preferences>)=>void;isNative:boolean}) {
  const { dispatch } = useApp();
  const config=settings.clipboardHistory;
  const [ignored,setIgnored]=useState(config.ignoredApps.join('\n'));
  return <section className="prefs-rows">
    <Row label={t('自动记录剪贴板')}><Switch label={t('自动记录剪贴板')} checked={config.enabled} disabled={!isNative}
      onChange={()=>update({clipboardHistory:{...config,enabled:!config.enabled}})} /></Row>
    <p className="muted">{t('历史保存在本机。带系统隐私标记的内容和已知密码管理器会被跳过。')}</p>
    <Row label={t('启用全局唤出快捷键')}><Switch label={t('启用全局唤出快捷键')}
      checked={settings.clipboardShortcutEnabled} disabled={!isNative}
      onChange={()=>update({clipboardShortcutEnabled:!settings.clipboardShortcutEnabled})} /></Row>
    <ShortcutSetting label={t('全局唤出快捷键')} value={settings.clipboardShortcut} disabled={!isNative}
      enabled={settings.clipboardShortcutEnabled} modifiersList={clipboardShortcutModifiers}
      defaultValue={defaultClipboardShortcut} checkReady={api.clipboardShortcutReady}
      save={clipboardShortcut=>dispatch({type:'settings.update',changes:{clipboardShortcut}})} />
    <Row label={t('未置顶历史上限')}><select aria-label={t('未置顶历史上限')} value={config.limit}
      onChange={event=>update({clipboardHistory:{...config,limit:Number(event.target.value)}})}>
      {[...new Set([50,100,250,500,config.limit])].sort((a,b)=>a-b).map(value=><option key={value} value={value}>{value}</option>)}
    </select></Row>
    <form className="preferences-row clipboard-ignore" onSubmit={event=>{
      event.preventDefault();
      update({clipboardHistory:{...config,ignoredApps:ignored.split(/\r?\n|,/).map(value=>value.trim()).filter(Boolean)}});
    }}>
      <label>{t('忽略应用')}<textarea rows={3} value={ignored} placeholder="example.exe"
        onChange={event=>setIgnored(event.target.value)} /></label>
      <button type="submit" className="button">{t('保存')}</button>
    </form>
    <ClipboardHistory showRecordingControl={false} />
  </section>;
}

function ShortcutSetting({ label, value, disabled, enabled, modifiersList, keys = colorShortcutKeys, defaultValue, checkReady, save, toggleLabel, setEnabled, inlineToggle }: {
  label: string; value: string; disabled: boolean; enabled: boolean; modifiersList: readonly string[];
  keys?: readonly string[]; toggleLabel?: string; setEnabled?: (enabled: boolean) => Promise<unknown>; inlineToggle?: boolean;
  defaultValue: string; checkReady: () => Promise<boolean>; save: (shortcut: string) => Promise<unknown>;
}) {
  const [draft, setDraft] = useState(value);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    setDraft(value);
    if (disabled || !enabled) { setMessage(''); return; }
    let active = true;
    void checkReady().then(ready => {
      if (active) setMessage(ready ? '' : t('当前快捷键未注册。请选择可用组合并保存。'));
    }).catch(() => {});
    return () => { active = false; };
  }, [value, disabled, enabled, checkReady]);
  const parts = draft.split('+');
  const key = parts.pop()!;
  const modifiers = parts.join('+');
  async function apply(action: () => Promise<unknown>) {
    setBusy(true);
    setMessage('');
    try { await action(); }
    catch (error) { setMessage(error instanceof Error && /already registered|1409/i.test(error.message)
      ? t('该快捷键已被其他程序占用。请选择其他组合。')
      : (error instanceof Error ? error.message : t('无法注册快捷键。请尝试其他组合。'))); }
    finally { setBusy(false); }
  }
  const applyShortcut = (shortcut: string) => apply(async () => { await save(shortcut); setDraft(shortcut); });
  const toggle = toggleLabel && setEnabled ? <Switch label={toggleLabel} checked={enabled} disabled={disabled || busy}
    onChange={() => void apply(() => setEnabled(!enabled))} /> : null;
  return <>
    {!inlineToggle && toggle && <Row label={toggleLabel}>{toggle}</Row>}
    <Row label={label}>
      <span className="prefs-shortcut">
        <select aria-label={t('修饰键')} value={modifiers} disabled={disabled || busy}
          onChange={event => setDraft(event.target.value + '+' + key)}>
          {modifiersList.map(item => <option key={item} value={item}>{item.replace('Super', 'Win').replace('Control', 'Ctrl').replaceAll('+', ' + ')}</option>)}
        </select>
        <select aria-label={t('按键')} value={key} disabled={disabled || busy}
          onChange={event => setDraft(modifiers + '+' + event.target.value)}>
          {keys.map(item => <option key={item}>{item}</option>)}
        </select>
        <button type="button" className="button" disabled={disabled || busy} onClick={() => void applyShortcut(draft)}>{t('保存')}</button>
        <button type="button" className="button" disabled={disabled || busy} onClick={() => void applyShortcut(defaultValue)}>{t('恢复默认')}</button>
        {inlineToggle && toggle}
      </span>
    </Row>
    {message && <p role="status">{message}</p>}
  </>;
}

function SnapShortcutSetting({ value, enabled, disabled, update }: {
  value: string; enabled: boolean; disabled: boolean; update: (changes: Partial<Preferences>) => Promise<unknown>;
}) {
  const [recording, setRecording] = useState(false);
  const [draft, setDraft] = useState(value);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => { setDraft(value); }, [value]);
  async function apply(changes: Partial<Preferences>) {
    setBusy(true);
    setMessage('');
    try { await update(changes); }
    catch (error) {
      setMessage(/already registered|1409/i.test(String(error))
        ? t('该快捷键已被其他程序占用。请选择其他组合。') : t('无法注册快捷键。请尝试其他组合。'));
    } finally { setBusy(false); }
  }
  return <>
    <Row label={t('启用窗口布局菜单')}>
      <Switch label={t('启用窗口布局菜单')} checked={enabled} disabled={disabled || busy}
        onChange={() => void apply({ snapEnabled: !enabled })} />
    </Row>
    <Row label={t('布局菜单快捷键')}>
      <span className="prefs-shortcut">
        <button type="button" className="button" disabled={disabled || busy}
          aria-pressed={recording} onClick={() => { setMessage(''); setRecording(true); }}
          onBlur={() => setRecording(false)} onPointerDown={event => {
            if (!recording) return;
            const button = ({ 1: 'MouseMiddle', 3: 'MouseBack', 4: 'MouseForward' } as Record<number, string>)[event.button];
            if (!button) return;
            event.preventDefault();
            setDraft(button);
            setRecording(false);
          }} onAuxClick={event => event.preventDefault()} onKeyDown={event => {
            if (!recording) return;
            event.preventDefault();
            event.stopPropagation();
            if (event.key === 'Escape') { setMessage(''); setRecording(false); return; }
            if (/^(?:Control|Alt|Shift|Meta)(?:Left|Right)$/.test(event.code)) return;
            const shortcut = recordSnapShortcut(event.nativeEvent);
            if (!shortcut) { setMessage(t('无法录入这个按键')); return; }
            setMessage('');
            setDraft(shortcut);
            setRecording(false);
          }}>
          {recording ? t('按键盘或鼠标中键、侧键') : ({ MouseMiddle: t('鼠标中键'), MouseBack: t('鼠标后退键'), MouseForward: t('鼠标前进键') } as Record<string, string>)[draft] || draft.replace('Control', 'Ctrl').replace('Super', 'Win').replaceAll('+', ' + ') || t('录入快捷键')}
        </button>
        <button type="button" className="button" disabled={disabled || busy || !draft || draft === value}
          onClick={() => void apply({ snapShortcut: draft })}>{t('保存')}</button>
        <button type="button" className="button" disabled={disabled || busy || !value}
          onClick={() => void apply({ snapShortcut: '' })}>{t('清除快捷键')}</button>
      </span>
    </Row>
    {message && <p role="status">{message}</p>}
  </>;
}

function LayoutSettings({ settings, displays, update, openZones }: {
  settings: Preferences; displays: DisplayInfo[]; update: (changes: Partial<Preferences>) => void; openZones: () => void;
}) {
  const { isNative, notify } = useApp();
  const [selected, setSelected] = useState('');
  const display = displays.find(item => item.id === selected);
  const screenName = (number: number) => t('屏幕 {0}', number);
  const screenOptions = displays.map((item, index) => ({ id: item.id, number: screenNumber(item.id, index, item.displayNumber) }))
    .sort((a, b) => a.number - b.number);
  const scopeName = display ? screenName(screenNumber(display.id, displays.indexOf(display), display.displayNumber)) : t('全部屏幕');
  const assignedEdge = display && monitorDockOverride(display, settings.monitorEdges);
  const edge = display ? assignedEdge ?? 'default' : settings.dockEdge;
  const effectiveEdge = assignedEdge ?? settings.dockEdge;

  function applyEdge(value: DockEdge | 'default' | 'off') {
    if (!display) { if (value !== 'default' && value !== 'off') update({ dockEdge: value }); return; }
    const monitorEdges = { ...settings.monitorEdges };
    const key = monitorDockKey(display);
    delete monitorEdges[display.id];
    if (value === 'default') delete monitorEdges[key]; else monitorEdges[key] = value;
    update({ monitorEdges });
  }

  return <div className="prefs-layout-columns">
    <div className="prefs-layout-config">
      <section className="prefs-rows">
        <Row label={t('分区布局')}><button type="button" className="button prefs-action" onClick={openZones}>{t('打开布局编辑器')}</button></Row>
        <h2>{t('停靠位置')}</h2>
        <Row label={<><span>{t('停靠边缘')}</span><small>{scopeName}</small></>}>
          <Choices<DockEdge | 'default' | 'off'> label={t('停靠边缘')} value={edge}
            options={display ? [['default', t('跟随默认')], ['top', t('顶部')], ['left', t('左侧')], ['right', t('右侧')], ['off', t('关闭贴边唤出')]] : [['top', t('顶部')], ['left', t('左侧')], ['right', t('右侧')]]}
            onChange={applyEdge} />
        </Row>
        {!display && Object.keys(settings.monitorEdges).length > 0 && <Row label={t('各屏幕的单独设置')}>
          <button className="button prefs-action" onClick={() => update({ monitorEdges: {} })}>{t('统一为默认')}</button>
        </Row>}
        <Row label={t('工作台大小')}>
          <button className="button prefs-action" disabled={!isNative} onClick={() => void api.resetWidgetSize()
            .then(() => notify(t('已恢复默认大小'))).catch(() => notify(t('无法恢复默认大小')))}>{t('恢复组件默认大小')}</button>
        </Row>
      </section>
      <section className="prefs-rows">
        <h2>{t('唤出方式')}</h2>
        <Row label={t('贴边唤出')}>
          <Switch label={t('贴边唤出')} checked={settings.edgeReveal} onChange={() => update({ edgeReveal: !settings.edgeReveal })} />
        </Row>
        {effectiveEdge === 'top' && <Row label={t('唤出区域')}>
          <Choices<RevealRegion> label={t('唤出区域')} value={settings.revealRegion}
            options={ [['top', t('顶部')], ['left', t('左上')], ['center', t('顶部中间')], ['right', t('右上')], ['corners', t('顶部两侧')]] }
            onChange={revealRegion => update({ revealRegion })} />
        </Row>}
        <Row label={t('触发停留')}><Choices<number> label={t('触发停留')} value={settings.revealDelay}
          options={[[65, t('短')], [180, t('中')], [350, t('长')]]} onChange={revealDelay => update({ revealDelay })} /></Row>
        <Row label={t('离开后收起')}><Choices<number> label={t('离开后收起')} value={settings.hideDelay}
          options={[[300, t("0.3 秒")], [650, t("0.65 秒")], [1200, t("1.2 秒")]]} onChange={hideDelay => update({ hideDelay })} /></Row>
      </section>
    </div>
    <section className="prefs-screens">
      <h2>{t('屏幕')}</h2>
      <div className="prefs-screen-panel">
        <Choices<string> label={t('屏幕')} value={display?.id ?? ''} options={[['', t('全部屏幕')], ...screenOptions.map(({ id, number }) => [id, screenName(number)] as const)]} onChange={setSelected} />
        <ScreenDiagram displays={displays} settings={settings} selected={display?.id} onSelect={setSelected} />
        <div className="prefs-screen-caption"><i />{t('停靠边缘')}
          {settings.edgeReveal && displays.some(display => (monitorDockOverride(display, settings.monitorEdges) ?? settings.dockEdge) === 'top')
            && <><i className="prefs-reveal-caption" />{t('唤出区域')}</>}
        </div>
      </div>
    </section>
  </div>;
}

function SnapSettings({ displays, settings }: { displays: DisplayInfo[]; settings: Preferences }) {
  const { isNative, dispatch, notify } = useApp();
  const [selected, select] = useState('');
  const options = displays.map((display, index) => ({
    display, key: monitorDockKey(display), number: screenNumber(display.id, index, display.displayNumber),
  })).sort((a, b) => a.number - b.number);
  const current = options.find(option => option.key === selected)
    ?? options.find(option => option.display.primary) ?? options[0];
  const preset = current ? snapPresetFor(current.display, settings.snapPresets) : 'off';
  const update = (changes: Partial<Preferences>) => dispatch({ type: 'settings.update', changes });
  const choose = (value: SnapChoice) => {
    if (current && value !== preset) {
      void dispatch({ type: 'snap.preset', monitorKey: current.key, preset: value }).catch(() => {});
    }
  };
  async function undo() {
    try { notify(t(await api.undoSnap() ? '已撤销上一次落位' : '没有可撤销的落位')); }
    catch { notify(t('无法撤销上一次落位')); }
  }
  return <section className="prefs-snap">
    <h2>{t('窗口布局菜单')}</h2>
    <SnapShortcutSetting value={settings.snapShortcut} enabled={settings.snapEnabled} disabled={!isNative} update={update} />
    <p className="prefs-snap-help">{t('鼠标指向窗口，按一下快捷键打开菜单。点击目标区域移动窗口，点击空白处或按 Esc 取消。')}</p>
    <p className="prefs-snap-help">{t('自定义鼠标键若无法直接录入，可在鼠标驱动里映射为键盘键（例如 F13），再到这里录入。')}</p>
    {current && <>
      <Row label={t('应用到屏幕')}>
        <select value={current.key} aria-label={t('选择屏幕')} onChange={event => select(event.target.value)}>
          {options.map(({ key, number }) => <option key={key} value={key}>{t('屏幕 {0}', number)}</option>)}
        </select>
      </Row>
      <SnapLayoutLibrary key={current.key} aspect={current.display.workArea.width / current.display.workArea.height}
        customAspect={layout => snapLayoutAspect(layout, displays, settings.snapPresets, current.display.workArea.width / current.display.workArea.height)}
        selection={preset} layouts={settings.snapLayouts} choose={choose}
        openEditor={async layout => {
          try { await api.openSnapEditor(current.key, layout); }
          catch { notify(t('无法打开桌面布局编辑器')); }
        }}
        remove={id => dispatch({ type: 'snap.delete', id })} />
    </>}
    <div className="prefs-snap-actions">
      {current && <button type="button" className="button prefs-action" disabled={preset === 'off'}
        onClick={() => choose('off')}>{t(preset === 'off' ? '此屏未应用布局' : '清除本屏应用的布局')}</button>}
      <button type="button" className="button prefs-action" disabled={!isNative} onClick={() => void undo()}>{t('撤销上一次落位')}</button>
    </div>
  </section>;
}

function ScreenDiagram({ displays, settings, selected, onSelect }: {
  displays: DisplayInfo[]; settings: Preferences; selected?: string; onSelect: (id: string) => void;
}) {
  if (!displays.length) return <p className="prefs-screen-empty">{t('未检测到屏幕')}</p>;
  const x = Math.min(...displays.map(({ bounds }) => bounds.x));
  const y = Math.min(...displays.map(({ bounds }) => bounds.y));
  const width = Math.max(...displays.map(({ bounds }) => bounds.x + bounds.width)) - x;
  const height = Math.max(...displays.map(({ bounds }) => bounds.y + bounds.height)) - y;
  return <div className="prefs-diagram-frame"><div className="prefs-diagram" style={{ aspectRatio: width / height, maxWidth: 290 * width / height }}>
    {displays.map((display, index) => {
      const { bounds, id, label, primary, displayNumber } = display;
      const assigned = monitorDockOverride(display, settings.monitorEdges);
      return <button key={id} type="button" className="prefs-screen"
      title={label} aria-label={[t('屏幕 {0}', screenNumber(id, index, displayNumber)), primary && t('主屏'), assigned === 'off' && t('贴边关闭')].filter(Boolean).join(' · ')}
      aria-pressed={selected === id} onClick={() => onSelect(id)}
      data-edge={assigned ?? settings.dockEdge}
      data-reveal-region={settings.edgeReveal && (assigned ?? settings.dockEdge) === 'top' ? settings.revealRegion : undefined}
      style={{ left: (bounds.x - x) / width * 100 + '%', top: (bounds.y - y) / height * 100 + '%',
        width: bounds.width / width * 100 + '%', height: bounds.height / height * 100 + '%' }}>
      <MonitorFace number={screenNumber(id, index, displayNumber)} stand>
        {primary && <small>{t('主屏')}</small>}
        {assigned === 'off' && <small>{t('贴边关闭')}</small>}
      </MonitorFace>
    </button>;
    })}
  </div></div>;
}

function GeneralSettings({ settings, update }: { settings: Preferences; update: (changes: Partial<Preferences>) => void }) {
  const { notify, isNative, dispatch } = useApp();
  const [startup, setStartup] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    void api.startup().then(value => { if (active) setStartup(value); }).catch(() => {});
    return () => { active = false; };
  }, []);
  async function toggleStartup() {
    setBusy(true);
    try {
      const desired = !startup;
      const actual = await api.startup(desired);
      setStartup(actual);
      if (actual !== desired) notify(t('未能更新开机启动设置'));
    } catch { notify(t('未能更新开机启动设置')); }
    finally { setBusy(false); }
  }
  return <section className="prefs-rows">
    <Row label={t('语言')}><Choices<Preferences['language']> label={t('语言')} value={settings.language}
      options={[[ 'system', t('跟随系统')], ['zh-CN', '简体中文'], ['en', 'English']]}
      onChange={language => update({ language })} /></Row>
    <Row label={t('登录 Windows 时启动')}><Switch label={t('登录 Windows 时启动')} checked={startup === true} disabled={startup === null || busy} onChange={() => void toggleStartup()} /></Row>
    <Row label={t('关闭设置后留在托盘')}><Switch label={t('关闭设置后留在托盘')} checked={settings.closeToTray} onChange={() => update({ closeToTray: !settings.closeToTray })} /></Row>
    <ShortcutSetting label={t('唤出工作台')} toggleLabel={t('工作台全局快捷键')}
      value={settings.workbenchShortcut} enabled={settings.workbenchShortcutEnabled} disabled={!isNative}
      modifiersList={workbenchShortcutModifiers} keys={workbenchShortcutKeys}
      defaultValue={defaultWorkbenchShortcut} checkReady={workbenchShortcutReady}
      save={workbenchShortcut => dispatch({ type: 'settings.update', changes: { workbenchShortcut } })}
      setEnabled={workbenchShortcutEnabled => dispatch({ type: 'settings.update', changes: { workbenchShortcutEnabled } })} />
    <Row label={t('待办提醒样式')}>
      <div className="task-reminder-controls">
        <select aria-label={t('待办提醒样式')} value={settings.taskReminderStyle} onChange={event => {
          const value = event.target.value;
          if (value === 'run' || value === 'peek' || value === 'popup') update({ taskReminderStyle: value });
        }}>
          <option value="run">{t('小猫巡逻')}</option>
          <option value="peek">{t('小猫探头')}</option>
          <option value="popup">{t('经典弹窗')}</option>
        </select>
        <button type="button" className="button task-reminder-preview" disabled={!isNative}
          onClick={() => void api.previewTaskReminder().catch(() => notify(t('无法打开窗口')))}>{t('预览')}</button>
      </div>
    </Row>
    <Row label={t('本地数据')}>
      <button className="button prefs-action" onClick={async () => {
        try { if (await api.openFile((await api.getSystemInfo()).dataPath)) notify(t('无法打开数据文件夹')); }
        catch { notify(t('无法打开数据文件夹')); }
      }}><FolderOpen size={15} />{t('打开文件夹')}</button>
    </Row>
  </section>;
}
