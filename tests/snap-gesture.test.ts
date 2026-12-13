import assert from 'node:assert/strict';
import test from 'node:test';
import { initialSnapGesture, layoutPreviewPanes, snapRelease, snapWheel, trackSnapGesture } from '../src/core/snap-gesture';
import type { SnapMenuData } from '../src/core/snap';
import { normalizeSnapShortcut, recordSnapShortcut, snapLayoutAspect, toSnapViewport } from '../src/core/snap';
import type { Bounds } from '../src/core/types';

const middle = ({ x, y, width, height }: Bounds) => ({ x: x + width / 2, y: y + height / 2 });
const group = (kind: 'project' | 'custom', id: string) => ({
  kind, id, name: id,
  zones: [{ label: 'First', rect: [0, 0, 50, 100] as [number, number, number, number] },
    { label: 'Second', rect: [50, 0, 100, 100] as [number, number, number, number] }],
});
const layout = group('custom', 'designs');
const data: SnapMenuData = {
  token: 6,
  screenId: 'left',
  anchor: { x: 600, y: 400 },
  viewport: { width: 1200, height: 800 },
  screens: [
    { id: 'left', number: 1, aspect: 1.77, groups: [group('project', 'workspace'), layout] },
    { id: 'right', number: 2, aspect: .56, groups: [group('project', 'workspace'), layout] },
  ],
};
test('paired custom previews stay on the right when invoked at the right edge', () => {
  for (const width of [640, 960, 1200, 1529 / 1.5, 1706.6666259765625, 2560]) {
    const edge = { ...data, viewport: { width, height: 800 }, anchor: { x: width - 1, y: 400 } };
    const project = snapWheel(edge, { ...initialSnapGesture, section: 'project' }, true);
    const custom = snapWheel(edge, { ...initialSnapGesture, section: 'custom' }, true);
    assert.deepEqual(custom.origin, project.origin);
    assert.ok(custom.nodes.length > 0, `Missing custom preview at width ${width}`);
    assert.ok(custom.nodes.every(({ bounds }) => bounds.x >= custom.origin.x + custom.radius
      && bounds.x + bounds.width <= width), `Custom preview flipped or clipped at width ${width}`);
  }
});
const open = (layout: SnapMenuData, direction: -1 | 1) => {
  const wheel = snapWheel(layout, initialSnapGesture);
  return trackSnapGesture(layout, initialSnapGesture, wheel, {
    x: wheel.origin.x + direction * (wheel.hub + 10), y: wheel.origin.y,
  }, 0);
};

test('one custom menu entry opens the different zones saved for each monitor', () => {
  const grouped = { ...data, screens: data.screens.map((screen, index) => ({
    ...screen, groups: [{ ...layout, multiDisplay: true, zones: index ? layout.zones.slice(0, 1) : layout.zones }],
  })) };
  const menu = open(grouped, 1);
  const entries = snapWheel(grouped, menu);
  assert.equal(entries.nodes.length, 1);
  const entry = entries.nodes[0];
  assert.equal(entry.type === 'layout' && entry.panes?.length, 2);
  const active = trackSnapGesture(grouped, menu, entries, middle(entry.bounds), 200);
  const screens = snapWheel(grouped, active).nodes;
  assert.deepEqual(screens.map(node => node.type === 'screen' ? node.zones.length : 0), [2, 1]);
});

test('a custom layout thumbnail follows its saved portrait aspect from a landscape monitor', () => {
  const portrait = { x: -1080, y: 0, width: 1080, height: 1920 };
  const saved = { ...layout, previewAspect: 1080 / 1920 };
  const legacy = { id: saved.id, name: saved.name, zones: saved.zones.map(zone => zone.rect) };
  const display = { id: 'portrait', label: 'Portrait', bounds: portrait, workArea: portrait, scaleFactor: 1, rotation: 90, primary: false };
  assert.equal(snapLayoutAspect(legacy, [display], { portrait: 'layout:designs' }, 1.77), saved.previewAspect);
  assert.equal(snapLayoutAspect({ ...legacy, previewAspect: saved.previewAspect }, [], {}, 1.77), saved.previewAspect);
  const input = { ...data, screens: data.screens.map(screen => ({ ...screen, groups: [saved] })) };
  const preview = snapWheel(input, open(input, 1)).nodes[0].map;
  assert.ok(Math.abs(preview.width / preview.height - saved.previewAspect) < .0001);
});

test('portrait monitor stays left and vertically offset from the landscape monitor', () => {
  const desktop = { ...data, screens: [
    { ...data.screens[0], desktopBounds: { x: -2160, y: -1070, width: 2160, height: 3840 } },
    { ...data.screens[1], desktopBounds: { x: 0, y: 0, width: 3840, height: 2160 } },
  ] };
  const wheel = snapWheel(desktop, open(desktop, -1));
  const [portrait, landscape] = wheel.nodes;
  assert.ok(portrait.bounds.height > portrait.bounds.width);
  assert.ok(landscape.bounds.width > landscape.bounds.height);
  assert.ok(landscape.bounds.x - (portrait.bounds.x + portrait.bounds.width) >= 8);
  const left = middle(portrait.bounds), right = middle(landscape.bounds);
  assert.equal(Math.round((right.y - left.y) / (right.x - left.x) * 3000), 230);
});

test('custom and project previews use the same scale and monitor arrangement', () => {
  const input = { ...data, screens: [
    { ...data.screens[0], aspect: 9 / 16, desktopBounds: { x: -2160, y: -1070, width: 2160, height: 3840 } },
    { ...data.screens[1], aspect: 16 / 9, desktopBounds: { x: 0, y: 0, width: 3840, height: 2160 } },
  ].map(screen => ({ ...screen, groups: [group('project', 'workspace'), {
    ...layout, multiDisplay: true, previewAspect: screen.aspect,
  }] })) };
  const [entry] = snapWheel(input, open(input, 1)).nodes;
  assert.ok(entry.type === 'layout' && entry.panes);
  const custom = layoutPreviewPanes(entry.panes, entry.bounds).map(pane => pane.map);
  const project = snapWheel(input, open(input, -1)).nodes.map(node => node.bounds);
  const relative = (monitors: Bounds[]) => monitors.map(({ x, y, width, height }) =>
    [x - monitors[0].x, y - monitors[0].y, width, height].map(Math.round));
  assert.deepEqual(relative(custom), relative(project));
});

test('the layout shortcut records a single key or a free modifier combination', () => {
  assert.equal(recordSnapShortcut({ code: 'F9', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false }), 'F9');
  assert.equal(recordSnapShortcut({ code: 'Digit5', ctrlKey: true, altKey: false, shiftKey: false, metaKey: true }), 'Control+Super+5');
  assert.equal(normalizeSnapShortcut('Control+Alt+Z'), 'Control+Alt+Z');
  assert.equal(normalizeSnapShortcut(''), '');
});

test('the client origin and actual viewport map anchor and release at mixed DPI', () => {
  const client = { x: -2158, y: -1070, width: 2160, height: 3840 };
  const viewport = { width: 1440, height: 2560 };
  const anchor = toSnapViewport({ x: -1078, y: 850 }, client, viewport);
  const session = { ...data, anchor, viewport };
  const gesture = open(session, -1);
  const wheel = snapWheel(session, gesture);
  assert.deepEqual(wheel.origin, { x: 720, y: 1280 });
  const screen = wheel.nodes.find(node => node.type === 'screen' && node.screen.id === 'left')!;
  const target = { x: screen.map.x + screen.map.width * .25, y: screen.map.y + screen.map.height * .5 };
  const physical = { x: client.x + target.x * 1.5, y: client.y + target.y * 1.5 };
  assert.deepEqual(snapRelease(gesture, wheel, toSnapViewport(physical, client, viewport)), { screenId: 'left', group: 0, zone: 0 });
});

test('the selector stays centered while switching directly between the two sides', () => {
  const project = open(data, -1);
  const left = snapWheel(data, project);
  assert.deepEqual(left.origin, data.anchor);
  const custom = trackSnapGesture(data, project, left, { x: data.anchor.x + 40, y: data.anchor.y }, 20);
  assert.equal(custom.section, 'custom');
  const right = snapWheel(data, custom);
  assert.deepEqual(right.origin, data.anchor);
  assert.ok(right.nodes.length > 0 && right.nodes.every(node => node.bounds.x > data.anchor.x));
});

test('project panel offers both screens and release uses its own coordinates, not the previous hover', () => {
  const gesture = open(data, -1);
  assert.equal(gesture.section, 'project');
  const wheel = snapWheel(data, gesture);
  const sources = wheel.nodes.filter(node => node.type === 'screen');
  assert.equal(sources.length, 2);
  assert.ok(sources.every(node => node.bounds.x < data.anchor.x));
  const first = sources.find(node => node.screen.id === 'left')!;
  const second = sources.find(node => node.screen.id === 'right')!;
  const leftHalf = (rect: Bounds) => ({ x: rect.x + rect.width / 4, y: rect.y + rect.height / 2 });
  const rightHalf = (rect: Bounds) => ({ x: rect.x + 3 * rect.width / 4, y: rect.y + rect.height / 2 });
  const hovering = trackSnapGesture(data, gesture, wheel, leftHalf(first.map), 20);
  assert.deepEqual(hovering.hovered, { screenId: 'left', group: 0, zone: 0 });
  assert.deepEqual(snapRelease(hovering, wheel, rightHalf(second.map)), { screenId: 'right', group: 0, zone: 1 });
  assert.equal(snapRelease(hovering, wheel, middle(first.map)), null);
  assert.equal(snapRelease(hovering, wheel, data.anchor), null);
  assert.equal(snapRelease(hovering, wheel, { x: -2, y: 0 }), null);
});

test('a template opens all of its display maps and never commits from the same sample', () => {
  const gesture = open(data, 1);
  assert.equal(gesture.section, 'custom');
  const wheel = snapWheel(data, gesture);
  assert.equal(wheel.nodes.length, 1);
  const entry = middle(wheel.nodes[0].bounds);
  assert.equal(snapRelease(gesture, wheel, entry), null);
  const selected = trackSnapGesture(data, gesture, wheel, entry, 150);
  assert.equal(selected.layoutId, 'designs');
  const maps = snapWheel(data, selected);
  assert.equal(snapRelease(selected, maps, entry), null);
  const portrait = maps.nodes.find(node => node.type === 'screen' && node.screen.id === 'right')!;
  assert.ok(portrait.map.height > portrait.map.width);
  assert.deepEqual(snapRelease(selected, maps, {
    x: portrait.map.x + portrait.map.width / 4, y: portrait.map.y + portrait.map.height / 2,
  }), { screenId: 'right', group: 1, zone: 0 });
});

test('a crowded library stays on screen at corners and page dwell is single-fire', () => {
  const menus: SnapMenuData = {
    ...data, viewport: { width: 420, height: 290 }, anchor: { x: 419, y: 2 },
    screens: [{ ...data.screens[0], groups: Array.from({ length: 20 }, (_, i) => group('custom', '' + i)) }],
  };
  const origin = snapWheel(menus, initialSnapGesture);
  assert.equal(trackSnapGesture(menus, initialSnapGesture, origin, menus.anchor, 0), initialSnapGesture);
  const gesture = open(menus, 1);
  const wheel = snapWheel(menus, gesture);
  const next = wheel.nodes.find(node => node.type === 'page')!;
  assert.ok(next.total > 1);
  assert.ok(wheel.nodes.every(({ bounds }) => bounds.x >= 0 && bounds.y >= 0 &&
    bounds.x + bounds.width <= menus.viewport.width && bounds.y + bounds.height <= menus.viewport.height));
  const point = middle(next.bounds);
  const waiting = trackSnapGesture(menus, gesture, wheel, point, 0);
  const turned = trackSnapGesture(menus, waiting, wheel, point, 250);
  assert.equal(turned.page, 1);
  const newWheel = snapWheel(menus, turned);
  assert.equal(trackSnapGesture(menus, turned, newWheel, point, 1000).page, 1);
  assert.equal(snapRelease(turned, newWheel, point), null);
});

test('fast outward movement from the hub crosses the correct square tile near a screen corner', () => {
  const corner = { ...data, anchor: { x: 1198, y: 1 } };
  const wheel = snapWheel(corner, initialSnapGesture);
  assert.equal(trackSnapGesture(corner, initialSnapGesture, wheel, corner.anchor, 0).section, null);
  const fast = { x: wheel.origin.x - wheel.radius * 2, y: wheel.origin.y + 8 };
  assert.equal(trackSnapGesture(corner, initialSnapGesture, wheel, fast, 16, wheel.origin).section, 'project');
  assert.equal(trackSnapGesture(corner, initialSnapGesture, wheel, fast, 16, corner.anchor).section, 'project');
  const straightDown = { x: wheel.origin.x, y: wheel.origin.y + wheel.radius * 2 };
  assert.equal(trackSnapGesture(corner, initialSnapGesture, wheel, straightDown, 16, wheel.origin).section, null);
});

test('an overlapping zone stays addressable in the separate map controls', () => {
  const overlapping: SnapMenuData = {
    ...data, screens: [{ ...data.screens[0], groups: [{
      kind: 'project', id: 'project', name: 'Project',
      zones: [{ label: 'Whole', rect: [0, 0, 100, 100] }, ...layout.zones],
    }] }],
  };
  const gesture = open(overlapping, -1);
  const wheel = snapWheel(overlapping, gesture);
  const node = wheel.nodes[0];
  assert.equal(node.shortcuts.length, 3);
  assert.deepEqual(snapRelease(gesture, wheel, middle(node.shortcuts[0])), { screenId: 'left', group: 0, zone: 0 });
});
