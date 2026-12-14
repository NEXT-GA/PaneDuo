import {test} from 'node:test';
import assert from 'node:assert/strict';
import {WidgetSnapshot} from '../src/core/widget-snapshot';

test('rapid reopens share a scan, including when the panel hides before completion', async () => {
  const cache = new WidgetSnapshot<number[]>(30_000);
  let reads = 0;
  const scan = async () => [++reads];
  const task = cache.read(scan);
  for (let i=0;i<50;i++) assert.equal(cache.read(scan),task);
  await task;
  for (let i=0;i<50;i++) assert.equal(cache.read(scan),undefined);
  assert.deepEqual(cache.current?.value,[1]);
  assert.equal(reads,1);
  assert.deepEqual(await cache.read(scan,true),[2]);
});

test('expired samples stay visible during refresh and failures allow a retry',async()=>{
  const cache=new WidgetSnapshot<number>(0);
  await cache.read(async()=>1);
  const failed=cache.read(async()=>{throw Error('offline')});
  assert.equal(cache.current?.value,1);
  await assert.rejects(failed!,/offline/);
  assert.equal(cache.current?.value,1);
  await cache.read(async()=>2);
  assert.equal(cache.current?.value,2);
});

test('an old read cannot replace a new sample after a control change or day rollover',async()=>{
  const cache=new WidgetSnapshot<number>(1000);
  let finish!:(n:number)=>void;
  const old=cache.read(()=>new Promise<number>(resolve=>{finish=resolve}));
  cache.invalidate();
  await cache.read(async()=>2);
  finish(1);
  await old;
  assert.equal(cache.current?.value,2);
});
