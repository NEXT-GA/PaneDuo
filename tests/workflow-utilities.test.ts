import test from 'node:test';
import assert from 'node:assert/strict';
import { exportPalette } from '../src/core/palette-export';
import { daylightFraction, solarBrightnessTarget, solarDay } from '../src/core/solar-brightness';
import { createInitialState, reconcileState, reduceState } from '../src/core/model';

test('the workbench shortcut keeps its legacy default and persists custom keys independently of its switch', () => {
  const legacy = reconcileState({ version: 1, settings: {} });
  assert.equal(legacy.settings.workbenchShortcut, 'Control+Alt+Space');
  assert.equal(legacy.settings.workbenchShortcutEnabled, true);
  let state = reduceState(legacy, { type: 'settings.update', changes: { workbenchShortcut: 'Control+Shift+F8' } });
  state = reduceState(state, { type: 'settings.update', changes: { workbenchShortcutEnabled: false } });
  const reloaded = reconcileState(JSON.parse(JSON.stringify(state)));
  assert.equal(reloaded.settings.workbenchShortcut, 'Control+Shift+F8');
  assert.equal(reloaded.settings.workbenchShortcutEnabled, false);
  assert.equal(reloaded.settings.edgeReveal, legacy.settings.edgeReveal);
});

test('the color picker shortcut remains enabled for old settings and retains its key while disabled', () => {
  const legacy = reconcileState({ version: 1, settings: { colorShortcut: 'Super+Shift+Z' } });
  assert.equal(legacy.settings.colorShortcutEnabled, true);
  const state = reduceState(legacy, { type: 'settings.update', changes: { colorShortcutEnabled: false } });
  const reloaded = reconcileState(JSON.parse(JSON.stringify(state)));
  assert.equal(reloaded.settings.colorShortcutEnabled, false);
  assert.equal(reloaded.settings.colorShortcut, 'Super+Shift+Z');
});

test('palette export emits valid CSS, Tailwind v3 and v4, and ASE RGB blocks', () => {
  const colors = ['#FF8000','#0000FF','invalid'];
  assert.match(String(exportPalette(colors,'Brand! Color','css')), /--brand-color-1: #FF8000;/);
  assert.match(String(exportPalette(colors,'brand','tailwind3')), /"theme"[\s\S]+"extend"[\s\S]+"brand-2": "#0000FF"/);
  assert.match(String(exportPalette(colors,'brand','tailwind4')), /@theme \{\s+--color-brand-1: #FF8000;/);
  const swatches = exportPalette(colors,'brand','ase');
  assert.ok(swatches instanceof Uint8Array);
  const ase = Buffer.from(swatches);
  assert.equal(ase.toString('ascii',0,4),'ASEF');
  assert.equal(ase.readUInt16BE(4),1);
  assert.equal(ase.readUInt32BE(8),2);
  let pos=12;
  for(const [index,rgb] of [[1,[1,128/255,0]],[2,[0,0,1]]] as const) {
    assert.equal(ase.readUInt16BE(pos),1);
    const size=ase.readUInt32BE(pos+2);
    const length=ase.readUInt16BE(pos+6);
    assert.equal(ase.subarray(pos+8,pos+8+2*length).swap16().toString('utf16le'),'brand-'+index+'\0');
    const channels=pos+8+2*length;
    assert.equal(ase.toString('ascii',channels,channels+4),'RGB ');
    for(let i=0;i<3;i++)assert.ok(Math.abs(ase.readFloatBE(channels+4+i*4)-rgb[i])<1e-6);
    pos+=6+size;
  }
  assert.equal(pos,ase.length);
});

test('solar events follow location and give a smooth sunrise, sunset, and polar state', () => {
  const equinox=new Date(2026,2,20,12);
  const event=solarDay(equinox,0,0);
  assert.ok('sunrise' in event);
  assert.equal(new Date(event.sunrise).getUTCHours(),6);
  assert.ok(Math.abs(daylightFraction(new Date(event.sunrise),0,0,60)-.5)<.01);
  assert.equal(daylightFraction(new Date(event.sunrise+31*60000),0,0,60),1);
  assert.equal(daylightFraction(new Date(event.sunset+31*60000),0,0,60),0);
  const profile = { day: 80, night: 50 };
  assert.equal(solarBrightnessTarget(profile,daylightFraction(new Date(event.sunset-31*60000),0,0,60)),80);
  assert.equal(solarBrightnessTarget(profile,daylightFraction(new Date(event.sunset),0,0,60)),65);
  assert.equal(solarBrightnessTarget(profile,daylightFraction(new Date(event.sunset+31*60000),0,0,60)),50);
  assert.equal(daylightFraction(new Date(2026,5,21,12),80,0,60),1);
  assert.equal(daylightFraction(new Date(2026,11,21,12),80,0,60),0);
  const coast=solarDay(equinox,24.4798,118.0894);
  assert.ok('sunrise' in coast);
  assert.ok(coast.sunrise<event.sunrise-7*3600000);
});

test('old profiles leave clipboard and solar opt-in, and explicit settings survive reload', () => {
  const original=createInitialState();
  const legacy=reconcileState({version:1,settings:{widgetOrder:original.settings.widgetOrder.filter(id=>id!=='clipboard'),hiddenWidgets:[]}});
  assert.equal(legacy.settings.clipboardHistory.enabled,false);
  assert.equal(legacy.settings.solarBrightness.enabled,false);
  assert.ok(legacy.settings.hiddenWidgets.includes('clipboard'));
  const changed=reduceState(legacy,{type:'settings.update',changes:{hiddenWidgets:[],
    clipboardHistory:{enabled:true,limit:200,ignoredApps:['KeePassXC.exe','keepassxc']},
    solarBrightness:{enabled:true,latitude:24.4798,longitude:118.0894,transition:60,
      monitors:{'monitor-1':{day:75,night:35}},pausedUntil:{}}}});
  const loaded=reconcileState(JSON.parse(JSON.stringify(changed)));
  assert.equal(loaded.settings.clipboardHistory.enabled,true);
  assert.deepEqual(loaded.settings.clipboardHistory.ignoredApps,['keepassxc']);
  assert.equal(loaded.settings.hiddenWidgets.includes('clipboard'),false);
  assert.deepEqual(loaded.settings.solarBrightness.monitors,{'monitor-1':{day:75,night:35}});
});

test('the clipboard shortcut migrates legacy Alt+V and stays independent of recording', () => {
  const legacy = reconcileState({ version: 1, settings: { clipboardHistory: { enabled: true } } });
  assert.equal(legacy.settings.clipboardShortcut, 'Alt+V');
  assert.equal(legacy.settings.clipboardShortcutEnabled, true);

  let state = reduceState(createInitialState(), {
    type: 'settings.update', changes: { clipboardShortcut: 'Control+Shift+9', clipboardShortcutEnabled: true },
  });
  assert.equal(state.settings.clipboardHistory.enabled, false);
  state = reduceState(state, {
    type: 'settings.update', changes: { clipboardHistory: { ...state.settings.clipboardHistory, enabled: true } },
  });
  assert.equal(state.settings.clipboardShortcutEnabled, true);
  state = reduceState(state, { type: 'settings.update', changes: { clipboardShortcutEnabled: false } });
  const reloaded = reconcileState(JSON.parse(JSON.stringify(state)));
  assert.equal(reloaded.settings.clipboardShortcut, 'Control+Shift+9');
  assert.equal(reloaded.settings.clipboardShortcutEnabled, false);
  assert.equal(reloaded.settings.clipboardHistory.enabled, true);
  assert.equal(reconcileState({ version: 1, settings: { clipboardShortcut: 'V' } }).settings.clipboardShortcut, 'Alt+V');
});
