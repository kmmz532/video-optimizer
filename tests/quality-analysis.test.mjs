import test from 'node:test';
import assert from 'node:assert/strict';
import {frameFeatures,candidateFactor} from './quality-analysis.mjs';

test('flat, textured and changing images distinguish sample features',()=>{
  const flat=new Uint8Array(4).fill(100);
  const texture=Uint8Array.from([0,255,255,0]);
  const a=frameFeatures([flat,flat],2,2);
  const b=frameFeatures([texture,texture],2,2);
  const c=frameFeatures([flat,Uint8Array.from([255,255,255,255])],2,2);
  assert.deepEqual(a,{spatial:0,temporal:0});
  assert.equal(b.spatial,1);
  assert.ok(c.temporal>.5);
  assert.equal(candidateFactor(a),.85);
  assert.equal(candidateFactor(b),1);
  assert.equal(candidateFactor(c),1);
  assert.equal(candidateFactor({spatial:0,temporal:null}),1);
  assert.throws(()=>frameFeatures([flat],3,3));
});
