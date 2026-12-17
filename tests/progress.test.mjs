import test from 'node:test';
import assert from 'node:assert/strict';
import {progressSample,remainingSeconds} from '../assets/progress.js';
test('progress never regresses and ETA disappears on stall or completion',()=>{
  let s=progressSample(null,0,100);
  s=progressSample(s,.2,1100);
  assert.equal(remainingSeconds(s,1100),null);
  s=progressSample(s,.4,2100);
  assert.equal(remainingSeconds(s,2100),3);
  assert.equal(progressSample(s,.3,3100),s);
  assert.equal(remainingSeconds(s,8000),null);
  assert.equal(remainingSeconds(progressSample(s,1,8100),8100),null);
});
