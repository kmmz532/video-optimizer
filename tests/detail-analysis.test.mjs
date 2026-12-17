import test from 'node:test';
import assert from 'node:assert/strict';
import {lowerResolution,detailScore,detailSuggestion} from '../assets/detail-analysis.js';
test('detail suggestions are conservative and never claim a source resolution',()=>{
  const c=lowerResolution(1920,1080);
  assert.equal(c.limit,1280);
  assert.equal(lowerResolution(1080,1920).limit,1280);
  assert.equal(lowerResolution(320,240),null);
  const low={edge:6,error:1},flat={edge:0,error:0},high={edge:10,error:5};
  const frame=[low,low,flat];
  assert.equal(detailSuggestion([frame,frame,frame],c),1280);
  assert.equal(detailSuggestion([frame,frame],c),null);
  assert.equal(detailSuggestion([frame,frame,[low,high,low]],c),null);
  assert.equal(detailSuggestion([[flat],[flat],[flat]],c),null);
  const pixels=Uint8Array.from([0,0,0,255,255,255,255,255,0,0,0,255,255,255,255,255]);
  assert.equal(detailScore(pixels,pixels,2,2).error,0);
});
