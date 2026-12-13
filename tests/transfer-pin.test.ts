import test from 'node:test';
import assert from 'node:assert/strict';
import { initialTransferPin, resizeTransferPin } from '../src/native/transfer-pin-placement';

test('a new pin is centered on a scaled monitor with negative desktop coordinates', () => {
  const area = { x: -1440, y: -160, width: 1440, height: 2360 };
  const pin = initialTransferPin({ width: 1800, height: 3600 }, area, 1.5);
  assert.deepEqual(pin, { x: -855, y: 750, width: 270, height: 540 });
});

test('zoom preserves the physical pixel under the pointer and actual size uses source pixels', () => {
  const current = { x: -1000, y: 100, width: 400, height: 240 };
  const image = { width: 1000, height: 600 };
  const anchor = { x: .25, y: .75 };
  assert.deepEqual(resizeTransferPin(current, image, 1.25, anchor),
    { x: -1025, y: 55, width: 500, height: 300 });
  assert.deepEqual(resizeTransferPin(current, image, null, anchor),
    { x: -1150, y: -170, width: 1000, height: 600 });
});
