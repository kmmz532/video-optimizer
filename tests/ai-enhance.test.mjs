import test from 'node:test';
import assert from 'node:assert/strict';
import {TILE,HALO,SIDE,SCALE,packTile,unpackTile} from '../assets/ai-enhance.js';
import {enhancementActive,hasAI,assessConversion,conversionKey,enhancementDimensions} from '../assets/settings.js';

test('AI is explicit, independently enables restoration, and rejects compatibility output',()=>{
 const s={mode:'compress',format:'webm',codec:'auto',start:0,end:1,bitrate:2,mute:true,
  enhancement:{engine:'auto',aa:'off',denoise:'off',sharpen:'off',color:'off',upscale:1}};
 const info={duration:1,width:1920,height:1080};
 assert.equal(hasAI(s),false);
 assert.equal(enhancementActive(s),false);
 const ai={...s,enhancement:{...s.enhancement,engine:'ai'}};
 assert.equal(enhancementActive(ai),true);
 assert.equal(assessConversion(ai,info,1000).valid,true);
 assert.equal(assessConversion({...ai,format:'avi'},info,1000).valid,false);
 assert.equal(assessConversion(ai,{...info,compatibility:true},1000).valid,false);
 assert.deepEqual(enhancementDimensions(info,ai),{width:1920,height:1080});
 assert.notEqual(conversionKey(ai),conversionKey(s));
 assert.equal(enhancementActive({...ai,mode:'trim'}),false);
});
test('tile padding replicates edge pixels and packs planar RGB in correct order',()=>{
 const n=SIDE*SIDE;
 const input=new Uint8ClampedArray([255,0,0,255,0,255,0,255,0,0,255,255,255,255,255,255]);
 const floats=new Float32Array(3*n);
 packTile(input,2,2,0,0,floats);
 const get=(x,y)=>[floats[y*SIDE+x],floats[n+y*SIDE+x],floats[n*2+y*SIDE+x]];
 assert.deepEqual(get(0,0),[1,0,0]);
 assert.deepEqual(get(HALO+1,HALO),[0,1,0]);
 assert.deepEqual(get(HALO,HALO+1),[0,0,1]);
 assert.deepEqual(get(SIDE-1,SIDE-1),[1,1,1]);
 assert.equal(SIDE,TILE+2*HALO);
});
test('model output converts NCHW to clamped RGBA',()=>{
 const n=(SIDE*SCALE)**2,rgb=new Float32Array(3*n),rgba=new Uint8ClampedArray(4*n);
 rgb[0]=1.1;rgb[n]=.5;rgb[2*n]=-.1;
 unpackTile(rgb,rgba);
 assert.deepEqual([...rgba.slice(0,4)],[255,128,0,255]);
 assert.equal(rgba.at(-1),255);
});
