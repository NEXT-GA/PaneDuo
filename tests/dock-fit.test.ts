import test from 'node:test';
import assert from 'node:assert/strict';
import { fitDock } from '../src/core/dock-fit';

test('single line reserves both overflow buttons and does not lose the last item at exact fit',()=>{
  assert.equal(fitDock(54,[],1).apps,1);
  for(const n of [0,1,10,40]) for(const m of [0,1,25,75]){
    const names=Array.from({length:n},(_,i)=>i%2 ? 34 : 250);
    for(let w=92;w<3200;w+=7){
      const {widths,apps,icon,gap}=fitDock(w,names,m);
      const a=widths.length+(widths.length<n?1:0);
      const b=apps+(apps<m?1:0);
      const used=(a&&b?28:12)+widths.reduce((p,q)=>p+q,0)+apps*icon+
        (a-widths.length+b-apps)*32+(Math.max(0,a-1)+Math.max(0,b-1))*gap;
      assert.ok(used<=w, JSON.stringify({used,w,n,m}));
    }
  }
});
test('a crowded bar compacts gaps and padding before hiding entries',()=>{
  const result=fitDock(530,[180,150],3);
  assert.equal(result.apps,3);
  assert.deepEqual(result.widths,[211,181]);
  assert.equal(result.icon,34);
  assert.equal(result.pad,4);
});

test('long workspace labels stay intact or move into overflow as a whole',()=>{
  assert.deepEqual(fitDock(500,[320],0).widths,[359]);
  assert.deepEqual(fitDock(300,[320],0).widths,[]);
  assert.deepEqual(fitDock(300,[80,320],1).widths,[111]);
});
