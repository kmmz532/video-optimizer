import test from 'node:test';
import assert from 'node:assert/strict';
import { dimensions, validRange, estimateBytes, formatBytes, outputName, targetBitrate, clock } from '../assets/settings.js';

test('landscape and portrait dimensions without upscaling', () => {
  assert.deepEqual(dimensions(1920,1080,1280), {width:1280,height:720,fit:'contain'});
  assert.deepEqual(dimensions(1080,1920,1280), {width:720,height:1280,fit:'contain'});
  assert.deepEqual(dimensions(640,360,1280), {});
  assert.deepEqual(dimensions(1920,1080,0), {});
  assert.equal(dimensions(2001,1001,1280).height % 2, 0);
});
test('range validation', () => {
  assert.equal(validRange(0,10,10),true);
  for (const args of [[-1,10,10],[5,5,10],[0,11,10],[NaN,10,10],[0,Infinity,10]]) assert.equal(validRange(...args),false);
});
test('estimate and filename', () => {
  assert.equal(estimateBytes(10,2.5,128),3285000);
  assert.equal(formatBytes(1024),'1.0 KiB');
  assert.equal(outputName('my.video.mov','mp4','compress'),'my.video-compressed.mp4');
  assert.equal(outputName('clip','webm','trim'),'clip-edited.webm');
});

test('size budgets account for audio and container overhead', () => {
  assert.equal(targetBitrate(10,10,128),7.925063);
  assert.ok(targetBitrate(10,10,0) > targetBitrate(10,10,128));
  assert.ok(Number.isNaN(targetBitrate(.01,100,128)));
  assert.ok(Number.isNaN(targetBitrate(10,0,128)));
  assert.equal(clock(3661),'1:01:01');
});

test('fast codec and output storage policy', async () => {
  const { videoCodec, fileFormat, preferMemory } = await import('../assets/settings.js');
  assert.equal(videoCodec('webm','vp8'), 'vp8');
  assert.equal(fileFormat('webm'), 'webm');
  assert.equal(videoCodec('webm','vp9'), 'vp9');
  assert.equal(videoCodec('mp4','avc'), 'avc');
  assert.equal(videoCodec('mov'), undefined);
  assert.throws(() => videoCodec('ts','vp9'));
  assert.throws(() => videoCodec('bad'));
  const s = {mode:'compress',start:0,end:2,bitrate:1,audioBitrate:128,mute:false};
  assert.equal(preferMemory(1e6,s,true),true);
  assert.equal(preferMemory(20e6,s,true),false);
  assert.equal(preferMemory(1e6,{...s,end:100},true),false);
  assert.equal(preferMemory(1e6,{...s,mode:'trim'},true),false);
});

test('quality, dimensions and frame rate drive automatic estimates', async () => {
  const { PRESETS, automaticBitrate, defaultFormat, estimatedOutputBytes } = await import('../assets/settings.js');
  const info = {width:1920,height:1080,fps:60,duration:10,hasAudio:true};
  const rate = (p) => automaticBitrate(info, 10e6, p.resolution, p.fps, p.factor);
  const rates = Object.values(PRESETS).map(rate);
  assert.ok(rates.every((value,i) => i===0 || value < rates[i-1]));
  assert.ok(automaticBitrate(info,10e6,854,30,.55) < automaticBitrate(info,10e6,1280,30,.55));
  assert.ok(automaticBitrate(info,10e6,1280,15,.55) < automaticBitrate(info,10e6,1280,30,.55));
  assert.equal(defaultFormat('video.MOV'),'mov');
  assert.equal(defaultFormat('video.m4v'),'m4v');
  assert.equal(defaultFormat('video.mkv'),'mkv');
  assert.equal(defaultFormat('video.m2ts'),'m2ts');
  assert.equal(defaultFormat('video.avi'),'avi');
  assert.ok(estimatedOutputBytes(10,1,128) > estimateBytes(10,1,128));
});

test('legacy formats use compatibility codecs and preserve extensions', async () => {
  const { FORMATS, availableCodecs, compatibilityInput, defaultFormat } = await import('../assets/settings.js');
  assert.equal(FORMATS.avi.compatibility,true);
  assert.equal(compatibilityInput('movie.WMV'),true);
  assert.equal(compatibilityInput('movie.webm'),false);
  assert.equal(defaultFormat('clip.flv'),'flv');
  assert.equal(defaultFormat('clip.mts'),'mts');
  assert.deepEqual(availableCodecs('webm',true),['vp9','vp8']);
});

test('automatic compression reserves audio and muxing within original size', async () => {
  const { automaticRates, PRESETS, estimatedOutputBytes } = await import('../assets/settings.js');
  const bytes = Math.round(17.8*1024**2);
  for (const duration of [10,60,120,300,600]) {
    for (const p of Object.values(PRESETS)) {
      const info = {width:1920,height:1080,fps:30,duration,hasAudio:true};
      const rates = automaticRates(info,bytes,p.resolution,p.fps,p.factor,p.audioBitrate);
      if (Number.isFinite(rates.bitrate)) {
        assert.ok(estimatedOutputBytes(duration,rates.bitrate,rates.audioBitrate) < bytes);
        assert.ok(rates.audioBitrate <= p.audioBitrate);
      }
    }
  }
  assert.ok(Number.isNaN(automaticRates({width:640,height:360,duration:1000,fps:30},10000,0,0,.95,128).bitrate));
});

test('acceleration preference remains a validated hint', async () => {
  const { accelerationPreference } = await import('../assets/settings.js');
  assert.equal(accelerationPreference(),'no-preference');
  assert.equal(accelerationPreference('prefer-hardware'),'prefer-hardware');
  assert.equal(accelerationPreference('prefer-software'),'prefer-software');
  assert.throws(()=>accelerationPreference('gpu'));
});

test('result keys distinguish conversion settings', async () => {
  const { conversionKey } = await import('../assets/settings.js');
  const s={start:0,end:10,mode:'compress',format:'mp4',codec:'auto',acceleration:'no-preference',resolution:1280,fps:30,bitrate:1,audioBitrate:128,mute:false,strip:true};
  const key=conversionKey(s);
  assert.equal(conversionKey({...s}),key);
  for(const changed of [{end:9},{format:'webm'},{codec:'avc'},{acceleration:'prefer-hardware'},{bitrate:2},{audioBitrate:64},{mute:true},{strip:false},{fps:24},{resolution:854},{mode:'trim'}]) assert.notEqual(conversionKey({...s,...changed}),key);
});

test('source-aware auto quality preserves dimensions and fps while reducing budget', async () => {
  const { sourceQuality, qualityPreset, automaticRates, estimatedOutputBytes, PRESETS } = await import('../assets/settings.js');
  const info={width:1920,height:1080,fps:30,duration:60,hasAudio:true,audioKbps:96};
  const dense=100*1024**2, sparse=10*1024**2;
  const high=sourceQuality(info,dense), low=sourceQuality(info,sparse);
  assert.equal(high.resolution,0);
  assert.equal(high.fps,0);
  assert.equal(high.audioBitrate,96);
  assert.ok(high.factor<low.factor);
  assert.ok(high.factor>=.7 && low.factor<=.92);
  for(const bytes of [dense,sparse]){
    const p=qualityPreset('auto',info,bytes);
    const rates=automaticRates(info,bytes,p.resolution,p.fps,p.factor,p.audioBitrate);
    assert.ok(Number.isFinite(rates.bitrate));
    assert.ok(estimatedOutputBytes(info.duration,rates.bitrate,rates.audioBitrate)<bytes);
    assert.ok(rates.audioBitrate<=96);
  }
  assert.equal(sourceQuality({...info,hasAudio:false},dense).audioBitrate,0);
  assert.equal(sourceQuality({...info,audioKbps:null},dense).audioBitrate,128);
  assert.equal(qualityPreset('highest',info,dense),PRESETS.highest);
});

test('shared settings assessment covers invalid range, mute, formats and limits',async()=>{
  const {resolveRates,assessConversion}=await import('../assets/settings.js');
  const info={duration:10,width:640,height:360,fps:30,hasAudio:true};
  const base={start:0,end:10,format:'webm',codec:'auto',mode:'compress',bitrate:.5,audioBitrate:128,mute:false,resolution:0,fps:0,quality:'auto',rateMode:'bitrate',requestedAudio:128};
  assert.equal(assessConversion(base,info,1e6).valid,true);
  assert.equal(assessConversion({...base,end:11},info,1e6).valid,false);
  assert.equal(assessConversion({...base,format:'bad'},info,1e6).valid,false);
  assert.equal(assessConversion({...base,audioBitrate:0},info,1e6).valid,false);
  assert.equal(assessConversion({...base,mute:true,audioBitrate:0},info,1e6).valid,true);
  assert.equal(assessConversion({...base,format:'avi'},info,300*1024**2).oversized,true);
  assert.deepEqual(resolveRates(info,1e6,{...base,mute:true}),{bitrate:.5,audioBitrate:0});
  const silent={...info,hasAudio:false};
  assert.deepEqual(resolveRates(silent,1e6,base),{bitrate:.5,audioBitrate:0});
  assert.equal(assessConversion({...base,audioBitrate:0},silent,1e6).valid,true);
});

test('speed preference and conservative audio copy eligibility',async()=>{
  const {fastCodecOrder,mayCopyAudio,assessConversion,conversionKey}=await import('../assets/settings.js');
  assert.deepEqual(fastCodecOrder(['av1','vp9','vp8']),['vp8','vp9','av1']);
  assert.deepEqual(fastCodecOrder(['hevc','avc']),['avc','hevc']);
  const info={duration:10,hasAudio:true,audioKbps:64};
  const s={start:0,end:10,format:'webm',codec:'fast',mode:'compress',rateMode:'auto',bitrate:1,audioBitrate:96,mute:false};
  assert.equal(mayCopyAudio(s,info),true);
  for(const changed of [{rateMode:'size'},{rateMode:'bitrate'},{end:9},{mute:true},{audioBitrate:64},{mode:'trim'}]) assert.equal(mayCopyAudio({...s,...changed},info),false);
  assert.equal(mayCopyAudio(s,{...info,audioKbps:null}),false);
  assert.equal(assessConversion(s,info,1000000).valid,true);
  assert.equal(assessConversion({...s,format:'avi'},info,1000000).valid,false);
  assert.notEqual(conversionKey(s),conversionKey({...s,rateMode:'bitrate'}));
});


test('low-rate native inputs use a smaller budget without weakening compatibility limits',async()=>{
  const {resolveRates,assessConversion,minimumVideoRate,estimatedOutputBytes}=await import('../assets/settings.js');
  const info={duration:4,width:640,height:360,fps:30,hasAudio:false};
  const bytes=12000;
  const s={start:0,end:4,format:'webm',codec:'auto',mode:'compress',rateMode:'auto',quality:'auto',resolution:0,fps:0,requestedAudio:0,mute:false};
  const rates=resolveRates(info,bytes,s);
  assert.ok(rates.bitrate>=.008 && rates.bitrate<.1);
  assert.ok(estimatedOutputBytes(4,rates.bitrate,0)<bytes);
  assert.equal(assessConversion({...s,...rates},info,bytes).valid,true);
  assert.equal(assessConversion({...s,...rates,format:'avi'},info,bytes).valid,false);
  assert.ok(Number.isNaN(resolveRates(info,bytes,{...s,format:'avi'}).bitrate));
  assert.equal(minimumVideoRate({...info,compatibility:true},'webm'),.1);
  assert.ok(Number.isNaN(resolveRates(info,100,{...s}).bitrate));
  const target={...s,rateMode:'size',target:.01};
  assert.ok(resolveRates(info,bytes,target).bitrate>=.008);
  assert.ok(Number.isNaN(resolveRates(info,bytes,{...target,format:'avi'}).bitrate));
});

test('oversized automatic compression retries once at a lower valid video rate',async()=>{
 const {smallerRetry,shouldAutoDownload}=await import('../assets/settings.js');
 const info={duration:100,width:1920,height:1080,hasAudio:true};
 const s={start:0,end:100,format:'mp4',codec:'auto',mode:'compress',rateMode:'auto',bitrate:1.5,audioBitrate:128,mute:false,resolution:0};
 const next=smallerRetry(s,info,20e6,38e6);
 assert.ok(next.bitrate<.8 && next.bitrate>=.008);
 assert.equal(next.resolution,0);
 assert.equal(next.audioBitrate,128);
 assert.equal(smallerRetry({...s,rateMode:'size'},info,20e6,38e6),null);
 assert.equal(smallerRetry(s,info,20e6,19e6),null);
 assert.equal(shouldAutoDownload(s,20e6,38e6),false);
 assert.equal(shouldAutoDownload(s,20e6,19e6),true);
 assert.equal(shouldAutoDownload({...s,mode:'trim'},20e6,38e6),true);
});


test('restoration validates filters, dimensions, separate rate and download policy',async()=>{
  const {enhancementActive,enhancementFilters,enhancementDimensions,resolveRates,assessConversion,smallerRetry,shouldAutoDownload,conversionKey}=await import('../assets/settings.js');
  const info={duration:10,width:320,height:240,fps:24,hasAudio:true,audioKbps:96};
  const base={mode:'compress',format:'mp4',codec:'auto',start:0,end:10,resolution:0,fps:0,quality:'auto',rateMode:'auto',requestedAudio:96,mute:false};
  const s={...base,enhancement:{engine:'wasm',denoise:'light',sharpen:'light',color:'bright',upscale:2}};
  assert.equal(enhancementActive(s),true);
  assert.deepEqual(enhancementDimensions(info,s),{width:640,height:480});
  assert.deepEqual(enhancementDimensions({...info,width:2560,height:1440},s),{width:3840,height:2160});
  assert.deepEqual(enhancementFilters(info,s),['hqdn3d=2:1.5:3:2.25','scale=640:480:flags=lanczos','unsharp=5:5:0.45:5:5:0','eq=brightness=0.04:contrast=1.02']);
  const rates=resolveRates(info,1000000,s),job={...s,...rates};
  assert.ok(rates.bitrate>.8);
  assert.equal(assessConversion(job,info,1000000).compatibility,true);
  assert.equal(assessConversion(job,info,1000000).valid,true);
  assert.equal(assessConversion({...job,codec:'hevc'},info,1000000).valid,false);
  assert.equal(assessConversion({...job,enhancement:{...s.enhancement,denoise:'bad'}},info,1000000).valid,false);
  assert.equal(smallerRetry(job,info,1000000,2000000),null);
  assert.equal(shouldAutoDownload(job,1000000,2000000),true);
  assert.notEqual(conversionKey(job),conversionKey({...job,enhancement:{...s.enhancement,upscale:1}}));
  assert.equal(enhancementActive({...s,mode:'trim'}),false);
});

test('cross-engine duration differences preserve full-source intent and bounded partial cuts',async()=>{
 const {reconcileCompatibilityRange}=await import('../assets/settings.js');
 const source={duration:10.042,fps:24},target={duration:10,fps:24};
 const s={start:0,end:source.duration,format:'mp4'};
 assert.deepEqual(reconcileCompatibilityRange(s,source,target),{...s,end:10});
 assert.equal(reconcileCompatibilityRange(s,source,{duration:10.2}).end,10.2);
 assert.equal(reconcileCompatibilityRange({...s,start:1},source,target).end,10);
 assert.equal(reconcileCompatibilityRange({...s,start:1,end:9},source,target).end,9);
 assert.equal(reconcileCompatibilityRange({...s,start:1},source,{duration:9}),null);
 assert.equal(reconcileCompatibilityRange({...s,start:10.01},source,target),null);
 assert.equal(reconcileCompatibilityRange({...s,end:11},source,target),null);
 assert.equal(reconcileCompatibilityRange(s,source,{duration:NaN}),null);
});

test('GPU restoration uses native limits and codecs unless WASM is requested',async()=>{
 const {requiresCompatibility,assessConversion,minimumVideoRate}=await import('../assets/settings.js');
 const info={duration:10,width:1920,height:1080,hasAudio:false};
 const s={mode:'compress',format:'mp4',codec:'hevc',start:0,end:10,bitrate:2,mute:true,enhancement:{engine:'auto',denoise:'light',sharpen:'off',color:'off',upscale:1}};
 assert.equal(requiresCompatibility(info,s),false);
 assert.equal(assessConversion(s,info,300*1024**2).valid,true);
 assert.equal(minimumVideoRate(info,'mp4',s),.008);
 const wasm={...s,enhancement:{...s.enhancement,engine:'wasm'}};
 assert.equal(requiresCompatibility(info,wasm),true);
 assert.equal(assessConversion(wasm,info,300*1024**2).valid,false);
 assert.equal(requiresCompatibility({...info,compatibility:true},s),true);
});

test('restoration preserves audio when possible and budgets for high quality fallback',async()=>{
 const {mayCopyAudio,resolveRates}=await import('../assets/settings.js');
 const info={duration:10,width:1920,height:1080,fps:30,hasAudio:true,audioKbps:128};
 const s={mode:'compress',format:'webm',codec:'auto',start:0,end:10,resolution:0,fps:0,quality:'auto',rateMode:'auto',requestedAudio:128,mute:false,enhancement:{engine:'auto',denoise:'light',sharpen:'off',color:'off',upscale:1}};
 const rates=resolveRates(info,1e7,s);
 assert.ok(rates.audioBitrate>=192);assert.ok(rates.bitrate>=5.9);
 assert.equal(mayCopyAudio({...s,...rates},info),true);
 assert.equal(mayCopyAudio({...s,...rates,rateMode:'size'},info),false);
 assert.equal(mayCopyAudio({...s,...rates,start:1},info),false);
 assert.equal(mayCopyAudio({...s,...rates,mute:true},info),false);
});

test('anti-aliasing alone activates GPU restoration, never silently falls back to WASM',async()=>{
 const {enhancementActive,assessConversion}=await import('../assets/settings.js');
 const info={duration:10,width:640,height:360,hasAudio:false};
 const s={mode:'compress',format:'webm',codec:'auto',start:0,end:10,bitrate:2,mute:true,enhancement:{engine:'auto',aa:'strong',denoise:'off',sharpen:'off',color:'off',upscale:1}};
 assert.equal(enhancementActive(s),true);
 assert.equal(assessConversion(s,info,100000).valid,true);
 assert.equal(assessConversion({...s,format:'avi'},info,100000).valid,false);
 assert.equal(assessConversion({...s,enhancement:{...s.enhancement,aa:'640'}},info,100000).valid,true);
 assert.equal(assessConversion({...s,enhancement:{...s.enhancement,aa:'12345'}},info,100000).valid,false);
 assert.equal(assessConversion({...s,enhancement:{...s.enhancement,engine:'wasm'}},info,100000).valid,false);
});
