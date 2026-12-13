import test from 'node:test';
import assert from 'node:assert/strict';
import { saveBatteries, lastBatteries } from '../src/core/battery-cache';

test('battery snapshot excludes nearby devices and expires after one day', () => {
  let stored = '';
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: () => stored, setItem: (_: string, v: string) => { stored = v; }, removeItem: () => { stored = ''; }
  }});
  const mouse = {id:'private-id',name:'mouse',percent:0};
  saveBatteries([mouse, {...mouse,nearby:true}, {...mouse,parts:{left:42,right:null,case:null,unconfirmed:true}}], 100);
  assert.equal(stored.includes(mouse.id),false);
  assert.deepEqual(lastBatteries(150), [{...mouse,id:'cached-0',stale:true}]);
  assert.equal(lastBatteries(86400100),undefined);
  saveBatteries([]);
  assert.equal(stored,'');
  stored = '{';
  assert.equal(lastBatteries(),undefined);
});
