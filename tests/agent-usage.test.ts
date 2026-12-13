import test from 'node:test';
import assert from 'node:assert/strict';
import { countdown, dailyOverview, localTimestamp, remainingPercent, tokens, windowLabel, type UsageReport } from '../src/core/agent-usage';

test('remaining quota preserves zero, unknown and expired readings', () => {
  const remaining = (usedPercent:number|null) => remainingPercent({usedPercent,resetsAt:200},100);
  assert.deepEqual([0,2,32,99.9,100,null].map(remaining),[100,98,68,0.1,0,null]);
  assert.equal(remainingPercent({usedPercent:2,resetsAt:100},100),null);
});

test('usage countdown keeps the local reset instant, never guessing another period', () => {
  const at = new Date(2027,0,1,0,2,51).getTime();
  assert.equal(localTimestamp(at), '2027-01-01 00:02:51');
  assert.equal(countdown(at, at-600), '1 秒后重置');
  assert.equal(countdown(at, at-63000), '1 分 3 秒后重置');
  assert.equal(countdown(at, at-9600000), '2 小时 40 分后重置');
  assert.equal(countdown(at, at-160*3600000), '6 天 16 小时后重置');
  assert.equal(countdown(at,at), '等待额度更新');
  assert.equal(countdown(null,at), '未提供重置时间');
  assert.equal(windowLabel({windowMinutes:300,usedPercent:0,resetsAt:at}),'5 小时');
  assert.equal(windowLabel({windowMinutes:10080,usedPercent:0,resetsAt:at}),'每周');
  assert.equal(windowLabel({label:'Gemini',usedPercent:null,resetsAt:at}),'Gemini');
});

test('today combines local counters once, across providers and without adding cached tokens twice', () => {
  const at = new Date(2026,11,12,0,17).getTime();
  const record:UsageReport = {status:'ok', limits:[], today:{date:'2026-12-12',
    input:90, output:10, reasoning:3, cached:65, total:100, sessions:1, models:{}, partial:false, buckets:[30,70,0]}};
  assert.deepEqual(dailyOverview([record,record], at), {total:200, sessions:2, partial:false, values:[0,60,200]});
  assert.equal(dailyOverview([undefined,record],at)?.total,100);
  assert.equal(dailyOverview([record],at-3600000),null);
  assert.equal(dailyOverview([record],at+86400000),null);
  assert.deepEqual(tokens(34470000),{amount:'3,447',suffix:'万'});
});
