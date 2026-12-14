import assert from 'node:assert/strict';
import test from 'node:test';
import { planRulers } from '../src/native/ruler-layout';
import { orderOsdMonitors, osdScreenNumber, screenNumber } from '../src/core/screen-number';
import { monitorDockKey, monitorDockOverride } from '../src/core/monitor-dock';
import { createInitialState, reconcileState, reduceState } from '../src/core/model';
import { rectToZone, snapLayout, snapPresetFor, zoneBounds } from '../src/core/snap';
import { dockAnchor, restoreDockAnchor } from '../src/native/placement';
import { matchWorkspaceDisplay, workspacePreviewWindow } from '../src/native/placement';
import { landscapeSettingsBounds, attachDockPanel, colorPanelBounds, dockEdgeAt, dockPanelBounds, dockPanelScale, isDockRevealPoint, fitBounds, mapDisplayRect, matchWindow, targetBounds, workbenchPopupPlacement, workbenchPopupRoom, workbenchPopupSizes } from '../src/native/placement';

test('dragged workbench stays on its edge and only switches near another supported edge', () => {
  const area = { x: -1080, y: -230, width: 1080, height: 1880 };
  const frame = { x: -700, y: 300, width: 360, height: 480 };
  assert.equal(dockEdgeAt(area, frame, 'top', 40), 'top');
  assert.equal(dockEdgeAt(area, { x: -1060, y: 300 }, 'top', 40), 'left');
  assert.equal(dockEdgeAt(area, { x: -15, y: 300 }, 'left', 40), 'right');
  assert.deepEqual(attachDockPanel(area, 'top', frame), { ...frame, y: -206 });
  assert.deepEqual(attachDockPanel(area, 'left', frame), { ...frame, x: -1072 });
  assert.deepEqual(attachDockPanel(area, 'right', { ...frame, y: 2000 }), { ...frame, x: -368, y: 1162 });
});

test('a saved dock edge follows the monitor when Windows changes its display source ID', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1040 };
  const first = { id: '5', monitorDevicePaths: ['DISPLAY#Panel_A#{guid}'], bounds: area, workArea: area, primary: true, rotation: 0, scaleFactor: 1, label: 'Panel A' };
  const reconnected = { ...first, id: '8', monitorDevicePaths: ['display#panel_a#{guid}'] };
  const initial = createInitialState();
  const settings = reconcileState({ ...initial, settings: { ...initial.settings, monitorEdges: {
    [monitorDockKey(first)]: 'left', [reconnected.id]: 'right',
  } } }).settings;
  assert.equal(monitorDockOverride(reconnected, settings.monitorEdges), 'left');
});

test('screen zones stay independent across rotation, source ID changes and reload', () => {
  const bounds = { x: 0, y: 0, width: 1920, height: 1080 };
  const rotated = { ...bounds, width: 1080, height: 1920 };
  const first = { id: '1', monitorDevicePaths: ['DISPLAY#Panel_A'], bounds, workArea: bounds, primary: true, rotation: 0, scaleFactor: 1.25, label: 'Panel A' };
  const second = { ...first, id: '2', monitorDevicePaths: ['DISPLAY#Panel_B'], bounds: rotated, workArea: rotated, primary: false };
  const state = createInitialState();
  assert.equal(snapPresetFor(first, state.settings.snapPresets), 'wide');
  assert.equal(snapPresetFor(second, state.settings.snapPresets), 'tall');
  const one = reduceState(state, { type: 'snap.preset', monitorKey: monitorDockKey(first), preset: 'columns' });
  const both = reduceState(one, { type: 'snap.preset', monitorKey: monitorDockKey(second), preset: 'off' });
  const { snapPresets } = reconcileState(both).settings;
  assert.equal(snapPresetFor({ ...first, id: '2', bounds: rotated }, snapPresets), 'columns');
  assert.equal(snapPresetFor({ ...second, id: '1' }, snapPresets), 'off');
});

test('custom zones persist with the monitor assignment and respect the current work area', () => {
  const layout = { id: 'custom-1', name: '设计', zones: [[15, 0, 85, 48]] as [number, number, number, number][] };
  const saved = reconcileState(reduceState(createInitialState(), {
    type: 'snap.save', layout, monitorKey: 'monitor:panel',
  }));
  assert.equal(saved.settings.snapPresets['monitor:panel'], 'layout:custom-1');
  const zone = snapLayout('layout:custom-1', saved.settings.snapLayouts)!.zones[0];
  const area = { x: -1000, y: -40, width: 1000, height: 1500 };
  assert.deepEqual(zoneBounds(zone, area), { x: -850, y: -40, width: 700, height: 720 });
  assert.deepEqual(rectToZone({ x: -1200, y: -60, width: 400, height: 980 }, area), [0, 0, 20, 64]);
  const deleted = reduceState(saved, { type: 'snap.delete', id: layout.id });
  assert.deepEqual(deleted.settings.snapLayouts, []);
  assert.equal(deleted.settings.snapPresets['monitor:panel'], undefined);
});

test('desktop editor saves different per-monitor zones under one layout', () => {
  const initial = createInitialState();
  const saved = reconcileState(reduceState(initial, { type: 'snap.save', monitorKey: 'monitor:left',
    monitorKeys: ['monitor:left', 'monitor:right'],
    layout: { id: 'design', name: 'Design', zones: [[0, 0, 100, 60], [0, 60, 100, 100]], displays: {
      'monitor:left': { zones: [[0, 0, 100, 60], [0, 60, 100, 100]], previewAspect: .56 },
      'monitor:right': { zones: [[0, 0, 33, 100], [33, 0, 100, 100]], previewAspect: 1.77 },
    } },
  }));
  assert.equal(saved.settings.snapLayouts.length, 1);
  assert.equal(saved.settings.snapPresets['monitor:left'], 'layout:design');
  assert.equal(saved.settings.snapPresets['monitor:right'], 'layout:design');
  assert.deepEqual(snapLayout('layout:design', saved.settings.snapLayouts, 'monitor:left')?.zones[0], [0, 0, 100, 60]);
  assert.deepEqual(snapLayout('layout:design', saved.settings.snapLayouts, 'monitor:right')?.zones[0], [0, 0, 33, 100]);
  assert.equal(snapLayout('layout:design', saved.settings.snapLayouts, 'monitor:unassigned'), undefined);
  assert.deepEqual(initial.settings.snapLayouts, []);
});

test('dock anchors restore the same proportion after desktop origin, resolution and panel size change', () => {
  const oldArea = { x: -1600, y: -200, width: 1600, height: 1200 };
  const newArea = { x: 100, y: 50, width: 1900, height: 1000 };
  const oldPanel = { x: -1592, y: 192, width: 400, height: 400 };
  const anchor = dockAnchor(oldArea, 'left', oldPanel);
  assert.equal(anchor.y, 384 / 784);
  assert.deepEqual(restoreDockAnchor(oldArea, 'left', oldPanel, anchor), oldPanel);
  assert.deepEqual(restoreDockAnchor(newArea, 'left', { ...oldPanel, height: 600 }, anchor),
    { x: 108, y: 246, width: 400, height: 600 });
});

test('the top edge has three distinct reveal regions, even on a monitor with negative coordinates', () => {
  const area = { x: -2160, y: -550, width: 2160, height: 3840 };
  assert.ok(isDockRevealPoint(area, { x: -1441, y: -547 }, 'top', 'left', 8));
  assert.ok(isDockRevealPoint(area, { x: -1440, y: -547 }, 'top', 'center', 8));
  assert.ok(isDockRevealPoint(area, { x: -720, y: -547 }, 'top', 'right', 8));
  assert.ok(!isDockRevealPoint(area, { x: -1, y: 400 }, 'top', 'top', 8));
  assert.ok(!isDockRevealPoint(area, { x: -1300, y: -542 }, 'top', 'center', 8));
  assert.ok(!isDockRevealPoint(area, { x: 0, y: -549 }, 'top', 'top', 8));
});

test('side docks reveal along their own side regardless of the saved top region', () => {
  const area = { x: -2160, y: -550, width: 2160, height: 3840 };
  assert.ok(isDockRevealPoint(area, { x: -2155, y: 400 }, 'left', 'right', 8));
  assert.ok(isDockRevealPoint(area, { x: -1, y: 400 }, 'right', 'left', 8));
  assert.ok(!isDockRevealPoint(area, { x: -1, y: 400 }, 'left', 'right', 8));
  assert.ok(!isDockRevealPoint(area, { x: -1100, y: -550 }, 'right', 'center', 8));
});

test('both top corners use the outer thirds and leave the center inactive', () => {
  const area = { x: -2160, y: -550, width: 2160, height: 3840 };
  assert.ok(isDockRevealPoint(area, { x: -1441, y: -547 }, 'top', 'corners', 8));
  assert.ok(!isDockRevealPoint(area, { x: -1440, y: -547 }, 'top', 'corners', 8));
  assert.ok(!isDockRevealPoint(area, { x: -721, y: -547 }, 'top', 'corners', 8));
  assert.ok(isDockRevealPoint(area, { x: -720, y: -547 }, 'top', 'corners', 8));
  assert.ok(!isDockRevealPoint(area, { x: -1, y: -542 }, 'top', 'corners', 8));
  assert.ok(isDockRevealPoint(area, { x: -1, y: 400 }, 'right', 'corners', 8));
});

test('the workspace editor fits below a top dock or on the inner side of a vertical dock', () => {
  const size = workbenchPopupSizes['workspace-edit'];
  const area = { x: -1000, y: 40, width: 1600, height: 920 };
  const top = { x: -965, y: 64, width: 1520, height: 380 };
  const below = workbenchPopupPlacement(area, top, { x: 470, y: 372, width: 76, height: 40 }, 'top', size)!;
  assert.equal(below.scale, 1);
  assert.equal(below.bounds.y, top.y + top.height + 8);
  assert.equal(below.bounds.x + below.bounds.width, area.x + area.width);
  const left = { x: -992, y: 55, width: 620, height: 818 };
  assert.equal(workbenchPopupPlacement(area, left, left, 'left', size)?.bounds.x, left.x + left.width + 8);
  const right = { ...left, x: -28 };
  const inside = workbenchPopupPlacement(area, right, right, 'right', size)!;
  assert.equal(inside.bounds.x + inside.bounds.width, right.x - 8);
});

test('a workspace editor reserves separated space when the workbench fills a single screen', () => {
  const size = workbenchPopupSizes['workspace-edit'];
  const area = { x: 0, y: 0, width: 1280, height: 700 };
  const owner = { x: 8, y: 8, width: 1264, height: 684 };
  assert.equal(workbenchPopupPlacement(area, owner, owner, 'right', size), undefined);
  const result = workbenchPopupRoom(area, 'right', size)!;
  assert.ok(result.popup);
  assert.ok(result.popup.bounds.x + result.popup.bounds.width <= result.room.x ||
    result.popup.bounds.y >= result.room.y + result.room.height);
  assert.ok(result.popup.bounds.y + result.popup.bounds.height <= area.height);
});

test('the image palette can scale below a shallow top work area without covering the workbench', () => {
  const area = { x: 0, y: 0, width: 1430, height: 770 };
  const owner = { x: 8, y: 24, width: 1414, height: 350 };
  const size = workbenchPopupSizes['image-palette'];
  const result = workbenchPopupPlacement(area, owner, owner, 'top', size)!;
  assert.equal(result.bounds.y, owner.y + owner.height + 8);
  assert.ok(result.scale < 1 && result.scale >= 0.72);
  assert.ok(result.bounds.y + result.bounds.height <= area.height);
  const reserved = workbenchPopupRoom({ ...area, height: 600 }, 'top', size)!;
  const popup = reserved.popup!.bounds;
  assert.ok(popup.y >= reserved.room.y + reserved.room.height || popup.x >= reserved.room.x + reserved.room.width);
});

test('the comparison panel opens inward beside either side dock even when it fits below', () => {
  const area = { x: -1600, y: 0, width: 1600, height: 900 };
  const inset = 16;
  const left = { x: -1592, y: 80, width: 900, height: 420 };
  const right = { ...left, x: -908 };
  for (const [edge, owner] of [['left', left], ['right', right]] as const) {
    const anchor = { ...owner, y: 130, width: 360, height: 180 };
    const bounds = colorPanelBounds(area, owner, anchor, edge, inset);
    assert.equal(bounds.y + inset, anchor.y);
    assert.equal(bounds.height, 328 + inset * 2);
    if (edge === 'left') assert.equal(bounds.x + inset, owner.x + owner.width + 6);
    else assert.equal(bounds.x + bounds.width - inset, owner.x - 6);
  }
});
import { makeMouseLayout, windowsDisplayPositions } from '../src/native/mouse-layout';
import type { CapturedWindow, DisplayInfo, MouseDisplay } from '../src/core/types';

test('Windows display sync aligns shared-edge midpoints for mixed-resolution screens above and left', () => {
  const screens: MouseDisplay[] = [
    { id: '1', label: 'Primary', primary: true, measured: true,
      physical: { x: 0, y: 0, width: 600, height: 340 }, pixels: { x: 0, y: 0, width: 3840, height: 2160 } },
    { id: '2', label: 'Portrait', primary: false, measured: true,
      physical: { x: -340, y: -100, width: 340, height: 600 }, pixels: { x: -2160, y: 0, width: 2160, height: 3840 } },
    { id: '3', label: 'Upper', primary: false, measured: true,
      physical: { x: 100, y: -300, width: 500, height: 300 }, pixels: { x: 0, y: -1080, width: 1920, height: 1080 } },
  ];
  assert.deepEqual(windowsDisplayPositions(screens), [
    { current: screens[0].pixels, x: 0, y: 0 },
    { current: screens[1].pixels, x: -2160, y: -648 },
    { current: screens[2].pixels, x: 1280, y: -1080 },
  ]);
});

const primary: DisplayInfo = {
  id: 'primary', label: 'Primary', primary: true, rotation: 0, scaleFactor: 1,
  bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 },
};
const saved: CapturedWindow = {
  handle: '100', processName: 'editor', exePath: 'C:\\Apps\\editor.exe', title: 'Design project',
  bounds: { x: -1920, y: 200, width: 1000, height: 900 }, displayId: 'missing', maximized: false,
};

test('a medium-width landscape work area has room for both rows of the top panel', () => {
  const area = { x: -900, y: 0, width: 900, height: 800 };
  assert.deepEqual(dockPanelBounds(area, { edge: 'top', portrait: false }, 5),
    { x: -892, y: 24, width: 884, height: 454 });
});

test('compact work areas scale widget geometry and retain their orientation rules', () => {
  const landscape = { x: -1366, y: 0, width: 1366, height: 728 };
  const portrait = { ...landscape, width: 728, height: 1366 };
  assert.equal(dockPanelScale(primary.workArea), 1);
  assert.equal(dockPanelScale(landscape), 0.88);
  assert.equal(dockPanelScale(portrait), 0.88);
  assert.deepEqual(dockPanelBounds(landscape, { edge: 'top', portrait: false }, 5),
    { x: -1321, y: 24, width: 1276, height: 327 });
  assert.equal(dockPanelBounds(portrait, { edge: 'left', portrait: true }, 5).width, 546);
  assert.equal(dockPanelBounds(landscape, { edge: 'top', portrait: false }, 5, { width: 1000, height: 500 }).height, 440);
});

test('showing seven or eight widgets at the top keeps a one-row panel height', () => {
  const layout = { edge: 'top', portrait: false } as const;
  for (const width of [900, 1920, 3840]) {
    const area = { x: 0, y: 0, width, height: 1080 };
    for (const count of [7, 8]) {
      assert.equal(dockPanelBounds(area, layout, count).height, dockPanelBounds(area, layout, 1).height);
    }
  }
  const area = { x: 0, y: 0, width: 1680, height: 1050 };
  const full = dockPanelBounds(area, layout, 8);
  assert.ok(full.width >= 8 * 190 + 7 * 8 + 16);
  assert.equal(dockPanelBounds(area, layout, 0, undefined, 8).width, full.width);
  assert.equal(dockPanelBounds(area, layout, 8, { width: 1340, height: 420 }).width, 1340);
});

test('wide landscape top docking defaults to the reference workbench proportions', () => {
  const area = { x: 0, y: 0, width: 2560, height: 1440 };
  const bounds = dockPanelBounds(area, { edge: 'top', portrait: false }, 6);
  assert.equal(bounds.width, 2541);
  assert.equal(bounds.height, 532);
  assert.equal(bounds.x, 8);
  assert.equal(bounds.y, 24);
  const work = { ...area, height: 1392 };
  assert.deepEqual(mapDisplayRect(landscapeSettingsBounds(work), work, work, 1.5),
    { x: 883, y: 840, width: 2172, height: 1229 });
});

test('portrait top docking reserves two full widget rows and a two-line rail', () => {
  const area = { x: -1200, y: 0, width: 1200, height: 2094 };
  assert.equal(dockPanelBounds(area, { edge: 'top', portrait: true }, 6).height, 700);
  assert.equal(dockPanelBounds(area, { edge: 'top', portrait: true }, 6, { width: 1184, height: 300 }).height, 684);
  assert.equal(dockPanelBounds(area, { edge: 'top', portrait: true }, 8, { width: 1184, height: 300 }).height, 962);
  assert.equal(dockPanelBounds({ ...area, width: 1440, height: 2560 }, { edge: 'top', portrait: true }, 6).height, 842);
  assert.equal(dockPanelBounds(area, { edge: 'left', portrait: true }, 5).width, 620);
});

test('a large saved side panel fits inside a smaller display without covering the edge inset', () => {
  const area = { x: -900, y: -400, width: 900, height: 650 };
  assert.deepEqual(dockPanelBounds(area, { edge: 'right', portrait: false }, 5, { width: 1450, height: 980 }),
    { x: -892, y: -392, width: 884, height: 634 });
});

test('a landscape side rail without widgets uses its own saved height', () => {
  const area = { x: -1366, y: -300, width: 1366, height: 950 };
  const size = { width: 72, height: 900 };
  assert.deepEqual(dockPanelBounds(area, { edge: 'left', portrait: false }, 0),
    { x: -1358, y: -165, width: 88, height: 680 });
  assert.deepEqual(dockPanelBounds(area, { edge: 'right', portrait: false }, 0, size),
    { x: -96, y: -275, width: 88, height: 900 });
});

test('portrait side rails keep the expanded panel height and edge with or without a custom size', () => {
  const area = { x: -728, y: -300, width: 728, height: 1366 };
  for (const edge of ['left', 'right'] as const) {
    const layout = { edge, portrait: true };
    for (const size of [undefined, { width: 510, height: 900 }]) {
      const expanded = dockPanelBounds(area, layout, 6, size);
      const collapsed = dockPanelBounds(area, layout, 0, size, 6);
      assert.equal(collapsed.height, size ? 792 : 1350);
      assert.equal(collapsed.height, expanded.height);
      assert.equal(collapsed.y, expanded.y);
      assert.equal(collapsed.width, 77);
      if (edge === 'left') assert.equal(collapsed.x, expanded.x);
      else assert.equal(collapsed.x + collapsed.width, expanded.x + expanded.width);
    }
  }
});

test('disconnected-display windows fit fully on the primary work area', () => {
  assert.deepEqual(targetBounds(saved, [primary]), { x: 0, y: 140, width: 1000, height: 900 });
});

test('legacy workspace on the portrait screen survives a recycled landscape display ID', () => {
  const landscape = { ...primary, id: 'display1' };
  const portrait = { ...primary, id: 'display2', primary: false, monitorDevicePaths: ['portrait-panel'],
    bounds: { x: -1440, y: -713, width: 1440, height: 2560 },
    workArea: { x: -1440, y: -713, width: 1440, height: 2520 } };
  const window = { ...saved, displayId: landscape.id, bounds: { x: -1446, y: 124, width: 1452, height: 843 },
    nativePlacement: { bounds: { x: -2169, y: 186, width: 2178, height: 1265 },
      displayBounds: { x: -2160, y: -1070, width: 2160, height: 3840 }, scaleFactor: 1.5 } };
  const displays = [landscape, portrait];
  assert.equal(matchWorkspaceDisplay(window, displays), portrait);
  const preview = workspacePreviewWindow(window, displays);
  assert.equal(preview.displayId, portrait.id);
  assert.deepEqual(preview.bounds, window.bounds);
  assert.deepEqual(targetBounds(window, displays), preview.bounds);
});

test('a third-screen-only profile does not overwrite a workspace device assignment', () => {
  const portrait = { ...primary, id: 'display1', primary: false, monitorDevicePaths: ['portrait-panel'],
    bounds: { x: -1000, y: 0, width: 1000, height: 2000 },
    workArea: { x: -1000, y: 0, width: 1000, height: 1960 } };
  const third = { ...primary, id: portrait.id, monitorDevicePaths: ['third-panel'] };
  const window = { ...saved, displayId: portrait.id, displayKey: monitorDockKey(portrait), displayFrame: portrait.bounds,
    bounds: { x: -950, y: 500, width: 450, height: 800 } };
  assert.equal(matchWorkspaceDisplay(window, [third]), undefined);
  assert.ok(targetBounds(window, [third]).x >= third.workArea.x);
  const returned = { ...portrait, id: 'display3', bounds: { x: 1800, y: -100, width: 800, height: 1600 } };
  assert.equal(matchWorkspaceDisplay(window, [third, returned]), returned);
  assert.deepEqual(targetBounds(window, [third, returned]), { x: 1840, y: 300, width: 360, height: 640 });
});

test('negative-coordinate displays retain their own coordinate space', () => {
  assert.deepEqual(fitBounds({ x: -1700, y: -200, width: 900, height: 1600 }, { x: -1920, y: 0, width: 1920, height: 1080 }), { x: -1700, y: 0, width: 900, height: 1080 });
});

test('portrait snap pairs keep their resize borders and their own monitor DPI at the seam', () => {
  const portrait: DisplayInfo = {
    ...primary, id: 'portrait', primary: false, scaleFactor: 1.8,
    bounds: { x: -1200, y: -595, width: 1200, height: 2133 },
    workArea: { x: -1200, y: -595, width: 1200, height: 2100 },
  };
  const physical = { x: -2160, y: -1071 };
  const left = { x: -1205, y: -595, width: 611, height: 1052 };
  const right = { x: -605, y: -595, width: 610, height: 1052 };
  const target = (bounds: typeof left) => mapDisplayRect(targetBounds({ ...saved, displayId: portrait.id, bounds }, [primary, portrait]), portrait.bounds, physical, portrait.scaleFactor);
  assert.deepEqual(target(left), { x: -2169, y: -1071, width: 1100, height: 1894 });
  assert.deepEqual(target(right), { x: -1089, y: -1071, width: 1098, height: 1894 });
});

test('recycled handles from another application are never reused', () => {
  const stranger = { ...saved, processName: 'other', exePath: 'C:\\other.exe' };
  assert.equal(matchWindow(saved, [stranger], new Set()), undefined);
});

test('workspace restores the same MSIX app after a version change without matching other publishers', () => {
  const old = { ...saved, processName: 'ChatGPT', exePath: String.raw`C:\Program Files\WindowsApps\OpenAI.Codex_1.0.0.0_x64__2p2nqsd0c76g0\app\ChatGPT.exe` };
  const updated = { ...old, handle: '230', exePath: String.raw`C:\Program Files\WindowsApps\OpenAI.Codex_2.0.0.0_x64__2p2nqsd0c76g0\app\ChatGPT.exe` };
  const otherPublisher = { ...old, exePath: updated.exePath.replace('2p2nqsd0c76g0', '123456789abcd') };
  const otherExecutable = { ...old, exePath: updated.exePath.replace('app\\ChatGPT.exe', 'helper\\ChatGPT.exe') };
  assert.equal(matchWindow(old, [otherPublisher, otherExecutable, updated], new Set()), updated);
  assert.equal(matchWindow(old, [otherPublisher, otherExecutable], new Set()), undefined);
});

test('ambiguous application windows are skipped instead of moving arbitrary windows', () => {
  const a = { ...saved, handle: '201', title: 'Other document A' };
  const b = { ...saved, handle: '202', title: 'Other document B' };
  assert.equal(matchWindow(saved, [a, b], new Set()), undefined);
  assert.equal(matchWindow(saved, [a], new Set())?.handle, '201');
});

test('one native window cannot be reused for two saved entries', () => {
  assert.equal(matchWindow(saved, [saved], new Set(['100'])), undefined);
});

test('Explorer restores the full folder path even when unrelated folders have the same name', () => {
  const folder = { ...saved, processName: 'explorer', exePath: '', title: 'Reports', folderPath: 'C:\\Client A\\Reports' };
  const unrelated = { ...folder, folderPath: 'C:\\Client B\\Reports' };
  const reopened = { ...folder, handle: '200', folderPath: 'c:\\client a\\reports' };
  assert.equal(matchWindow(folder, [unrelated], new Set()), undefined);
  assert.equal(matchWindow(folder, [unrelated, reopened], new Set()), reopened);
  assert.equal(matchWindow({ ...folder, folderPath: undefined }, [{ ...unrelated, handle: '300', title: 'Other' }], new Set()), undefined);
});



test('display number fallback parses source names with gaps when topology is unavailable', () => {
  assert.deepEqual([String.raw`\\.\DISPLAY2`, String.raw`\\.\DISPLAY1`, String.raw`\\.\DISPLAY4`]
    .map((id, index) => screenNumber(id, index)), [2, 1, 4]);
  assert.equal(screenNumber('preview-primary', 0), 1);
});

test('dragging either screen ruler changes just its own position on mixed-size displays', () => {
  const portrait = { ...primary, id: 'portrait', primary: false, scaleFactor: 1.25,
    bounds: { x: -1080, y: -350, width: 1080, height: 1920 } };
  for (const bounds of [portrait.bounds, { ...portrait.bounds, x: 240, y: -1920 }]) {
    const displays = [{ ...portrait, bounds }, primary];
    const axis = bounds.x < 0 ? 'y' : 'x';
    const layout = (calibration = {}) => makeMouseLayout(displays, display => display.bounds, [], calibration);
    const defaults = layout();
    for (const screen of defaults) {
      const adjusted = layout({ [screen.id]: { [axis]: screen.physical[axis] + 25 } });
      for (const [index, display] of adjusted.entries()) {
        assert.deepEqual(display.physical, display.id === screen.id
          ? { ...screen.physical, [axis]: screen.physical[axis] + 25 } : defaults[index].physical);
      }
    }
  }
});

test('rulers pair all four facing edges using Windows bounds and stay inside each display', () => {
  const cases = [
    { side: 'top', other: 'bottom', axis: 'x', x: 240, y: -2560 },
    { side: 'bottom', other: 'top', axis: 'x', x: -700, y: 1080 },
    { side: 'left', other: 'right', axis: 'y', x: -1440, y: -500 },
    { side: 'right', other: 'left', axis: 'y', x: 2040, y: 400 },
  ];
  for (const { side, other, axis, x, y } of cases) {
    const portrait = { ...primary, id: 'portrait', primary: false, scaleFactor: 1.5,
      bounds: { x, y, width: 1440, height: 2560 } };
    const displays = [portrait, primary].map(display => ({ ...display, physical: display.bounds }));
    // A calibration offset and stale measured coordinates cannot remove a paired ruler.
    const monitors = makeMouseLayout(displays, display => display.bounds, [], { portrait: { x: 5000, y: 5000 } });
    monitors[0].pixels = { ...portrait.bounds, x: -8000, y: -9000 };
    const rulers = planRulers(monitors, displays);
    assert.deepEqual(rulers.map(ruler => [ruler.id, ruler.side, ruler.axis]), [['portrait', other, axis], ['primary', side, axis]]);
    for (const ruler of rulers) {
      const display = displays.find(item => item.id === ruler.id)!;
      const { x, y, width, height } = ruler.bounds;
      const screen = display.physical;
      assert(x >= screen.x && x + width <= screen.x + screen.width);
      assert(y >= screen.y && y + height <= screen.y + screen.height);
      assert(ruler.axis === 'x' ? width > height : height > width);
    }
  }
});

test('a center screen has four rulers and an unrelated screen has none', () => {
  const displays = [
    primary,
    ...[[0,-1080], [0,1080], [-1920,0], [1920,0], [7000,7000]].map(([x,y], index) => ({
      ...primary, id: 'extra-' + index, primary:false, bounds: { ...primary.bounds, x, y },
    })),
  ];
  const monitors = makeMouseLayout(displays, display => display.bounds, [], {});
  const rulers = planRulers(monitors, displays);
  assert.deepEqual(rulers.filter(ruler => ruler.id === 'primary').map(ruler => ruler.side), ['left', 'right', 'top', 'bottom']);
  assert.equal(rulers.length, 8);
  assert.equal(rulers.some(ruler => ruler.id === 'extra-4'), false);
});

test('display mode measurements provide millimetres without replacing live cursor bounds', () => {
  const device = { ...primary, id: 'primary', scaleFactor: 1.5 };
  const live = { x: 0, y: 0, width: 3840, height: 2160 };
  const [monitor] = makeMouseLayout([device], () => live, [
    { id: 'PRIMARY', x: 0, y: 0, width: 2560, height: 1440, widthMm: 600, heightMm: 340 },
  ], {});
  assert.deepEqual(monitor.pixels, live);
  assert.equal(monitor.measured, true);
  assert.equal(monitor.physical.width, 600);
  assert.equal(monitor.physical.height, 340);
});

test('OSD labels retain Windows display IDs through gaps, duplicate names and enumeration changes', () => {
  const primary = String.raw`\\.\DISPLAY1|Generic PnP Monitor|0`;
  const auxiliary = String.raw`\\.\DISPLAY3|Generic PnP Monitor|0`;
  assert.deepEqual([auxiliary, primary].map(id => osdScreenNumber(id)), [3, 1]);
  assert.equal(osdScreenNumber('legacy-monitor'), undefined);
});

test('OSD puts the primary screen first, then uses Windows numbering', () => {
  const one = String.raw`\\.\DISPLAY1`;
  const two = String.raw`\\.\DISPLAY2`;
  const four = String.raw`\\.\DISPLAY4`;
  const monitors = [two, four, one, 'unknown'].map(device => ({ id: device + '|Monitor|0' }));
  const displays = [{ id: one, primary: false, displayNumber: 2 }, { id: two, primary: false, displayNumber: 1 },
    { id: four, primary: true, displayNumber: 4 }];
  assert.deepEqual(orderOsdMonitors(monitors, displays).map(monitor => osdScreenNumber(monitor.id, displays)),
    [4, 1, 2, undefined]);
  assert.equal(screenNumber(one, 0, displays[0].displayNumber), 2);
  assert.equal(screenNumber(two, 1, displays[1].displayNumber), 1);
  assert.equal(osdScreenNumber(monitors[0].id), 2);
});

test('collapsed top workbench fits the full row, borders and gutters at fractional scales', () => {
  for (const [width,height] of [[2560,1392],[1366,728],[728,1366],[1024,600]]) {
    const area = {x:0,y:0,width,height};
    for (const expandedCount of [0,8]) {
      const bounds = dockPanelBounds(area,{edge:'top',portrait:width<height},0,{width:1360,height:400},expandedCount);
      assert.equal(bounds.height,Math.ceil(74*dockPanelScale(area)));
    }
  }
});
