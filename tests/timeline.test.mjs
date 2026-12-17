import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeTrim,adjustTrimBoundary,thumbnailIndex} from '../assets/timeline.js';

test('trim handles clamp to source and never cross',()=>{
  assert.equal(adjustTrimBoundary(0,10,10,'start',-5).start,0);
  assert.equal(adjustTrimBoundary(0,10,10,'end',15).end,10);
  assert.ok(adjustTrimBoundary(0,10,10,'start',20).start<10);
  assert.ok(adjustTrimBoundary(2,10,10,'end',0).end>2);
  assert.deepEqual(normalizeTrim(NaN,NaN,10),{start:0,end:10,gap:.001});
  assert.deepEqual(normalizeTrim(0,.0005,.0005),{start:0,end:.0005,gap:.0005});
});

test('storyboard selection clamps to existing thumbnails',()=>{
  assert.equal(thumbnailIndex(-1,10),0);
  assert.equal(thumbnailIndex(5,10),4);
  assert.equal(thumbnailIndex(10,10),7);
  assert.equal(thumbnailIndex(12,10),7);
});
