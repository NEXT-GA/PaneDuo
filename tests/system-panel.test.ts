import test from 'node:test';
import assert from 'node:assert/strict';
import { systemPopupPlacement, workbenchPopupSizes } from '../src/native/placement';

for (const id of ['audio-panel','power-panel'] as const) {
  const size = workbenchPopupSizes[id];
  test(id + ' clears the whole workbench on the top, left and right edges', () => {
    const area = {x:-1920,y:-100,width:1920,height:1080};
    for (const edge of ['top','left','right'] as const) {
      const dock = edge === 'top' ? {...area,height:416} :
        {...area,x:edge === 'right' ? -600 : area.x,width:600};
      const card = {...dock,width:320,height:270};
      const p=systemPopupPlacement(area,dock,card,edge,size)!;
      const b=p.bounds;
      assert.equal(p.scale,1);
      assert.ok(b.x>=area.x && b.y>=area.y && b.x+b.width<=0 && b.y+b.height<=980);
      assert.ok(edge==='top' ? b.y>=dock.y+dock.height+8 : edge==='left' ?
        b.x>=dock.x+dock.width+8 : b.x+b.width<=dock.x-8);
    }
  });
  test(id + ' keeps clear of the source even with a full-height portrait workbench', () => {
    const area = {x:0,y:0,width:840,height:1360};
    for (const x of [0,460]) {
      const card={x,y:1050,width:380,height:310};
      const b=systemPopupPlacement(area,area,card,'top',size)!.bounds;
      assert.ok(b.x>=0 && b.x+b.width<=840 && b.y+b.height<=1360);
      assert.ok(b.x>=card.x+card.width+8 || b.x+b.width<=card.x-8);
    }
    assert.equal(systemPopupPlacement(area,area,area,'top',size),undefined);
  });
}
