import test from 'node:test';
import assert from 'node:assert/strict';
import {createInitialState,reduceState,reconcileState} from '../src/core/model';
test('Windows device names retain per-monitor edge settings across save and reload',()=>{const id='\\\\.\\DISPLAY2';const next=reduceState(createInitialState(),{type:'settings.update',changes:{monitorEdges:{[id]:'left'}}});assert.equal(next.settings.monitorEdges[id],'left');assert.equal(reconcileState(JSON.parse(JSON.stringify(next))).settings.monitorEdges[id],'left');});

test('ruler calibration survives saving and reloading a Windows display name', () => {
  const display = '\\\\.\\DISPLAY2';
  const calibration = { x: -32.5, y: 11.2 };
  const saved = reduceState(createInitialState(), {
    type: 'settings.update', changes: { mouseCalibration: { [display]: calibration } },
  });
  assert.deepEqual(saved.settings.mouseCalibration[display], calibration);
  assert.deepEqual(reconcileState(JSON.parse(JSON.stringify(saved))).settings.mouseCalibration[display], calibration);
});
