import { dimensions, validRange, preferMemory, videoCodec, fileFormat, FORMATS, compatibilityInput, accelerationPreference, assessConversion, fastCodecOrder, mayCopyAudio, reconcileCompatibilityRange, enhancementActive, enhancementDimensions, hasAntialias, hasAI } from './settings.js';

let libraryPromise;
const library = () => libraryPromise ??= import('https://cdn.jsdelivr.net/npm/mediabunny@1.66.7/+esm');
let active = false, session, ai;
const aiModule=()=>import('./ai-enhance.js');
async function aiRuntime(){
 if(!ai)ai=await (await aiModule()).loadAI();
 return ai;
}
const compatibility = () => import('./compatibility.js');

async function openInput(m, file) {
 const input = new m.Input({ source: new m.BlobSource(file), formats: m.ALL_FORMATS.filter(format => format !== m.HLS) });
 try {
  return { input, file, fileSize: file.size, ...await metadata(input) };
 } catch (error) {
  input.dispose();
  throw error;
 }
}

async function metadata(input) {
 const video = await input.getPrimaryVideoTrack();
 if (!video) throw new Error('映像トラックが見つからない。');
 const audio = await input.getPrimaryAudioTrack();
 const tracks = audio ? [video, audio] : [video];
 const offset = Math.max(0, await input.getFirstTimestamp(tracks));
 const end = await input.computeDuration(tracks);
 const duration = end - offset;
 if (!Number.isFinite(duration) || duration <= 0) throw new Error('動画の長さを取得できない。');
 const [stats, audioStats, width, height] = await Promise.all([
  video.computePacketStats(32).catch(() => null),
  audio ? audio.computePacketStats(32).catch(() => null) : null,
  video.getDisplayWidth(), video.getDisplayHeight(),
 ]);
 if (![width,height].every(n => Number.isFinite(n) && n > 0)) throw new Error('動画の解像度を取得できない。');
 const audioKbps = audioStats?.averageBitrate / 1000;
 return { video, audio, info: { duration, offset, width, height, hasAudio: !!audio, fps: stats?.averagePacketRate || 0, audioKbps: Number.isFinite(audioKbps) && audioKbps > 0 ? audioKbps : null } };
}

self.onmessage = async ({ data }) => {
 if (active) return;
 active = true;
 let output, conversion, writable, tempRoot, tempFile, keepTemp = false, reply, enhancer;
 try {
  const reused = !!session && data.type === 'convert';
  if (data.type === 'inspect' || !session) {
   session?.input?.dispose();
   session = undefined;
   if (!data.file) throw new Error('動画ファイルを再選択してほしい。');
   if (compatibilityInput(data.file.name)) {
    const info = await (await compatibility()).inspectCompatibility(data.file);
    session = { file: data.file, fileSize: data.file.size, info };
   } else session = await openInput(await library(), data.file);
  }
  const { input, video, audio, info, fileSize } = session;
  if (data.type === 'inspect') {
   reply = { type: 'metadata', info };
   return;
  }
  if(data.type==='prepare-ai'){
   const runtime=await aiRuntime();
   reply={type:'ai-ready',provider:runtime.provider};
   return;
  }
  if(data.type==='compare-ai'){
   const {width,height,settings:s,frame}=data;
   const source=new OffscreenCanvas(frame.width,frame.height);
   source.getContext('2d').putImageData(frame,0,0);
   enhancer=(await aiModule()).createAIEnhancer(width,height,s.enhancement,await aiRuntime());
   const result=await enhancer.process({displayWidth:frame.width,displayHeight:frame.height,draw:(ctx,...args)=>ctx.drawImage(source,...args)});
   reply={type:'ai-preview',bitmap:await createImageBitmap(result)};
   return;
  }
  if (data.type !== 'convert') throw new Error('不明な処理。');
  const s = data.settings;
  if (!validRange(s.start, s.end, info.duration)) throw new Error('切り取り範囲が正しくない。');
  const assessment = assessConversion(s, info, fileSize);
  if (!assessment.valid) throw new Error(assessment.oversized ? '互換処理の容量上限を超えている。' : '出力設定が正しくない。');
  let codec = videoCodec(s.format, s.codec);
  let useWasm=assessment.compatibility;
  if(hasAI(s)){
   self.postMessage({type:'ai-loading'});
   const d=enhancementDimensions(info,s);
   enhancer=(await aiModule()).createAIEnhancer(d.width,d.height,s.enhancement,await aiRuntime());
  }else if(enhancementActive(s)&&!useWasm){
   try{
    const d=enhancementDimensions(info,s);
    enhancer=(await import('./gpu-enhance.js')).createEnhancer(d.width,d.height,s.enhancement);
   }catch(error){
    if(hasAntialias(s))throw Error('輪郭平滑化にはWebGL 2が必要。');
    const fallback={...s,enhancement:{...s.enhancement,engine:'wasm'}};
    if(!assessConversion(fallback,info,fileSize).valid)throw Error('GPU処理不可。WASM方式の容量・コーデック制限を確認してほしい。');
    useWasm=true;
    self.postMessage({type:'progress',value:0,engine:'compatibility'});
   }
  }
  if (useWasm) {
   const start = performance.now();
   const engine = await compatibility();
   const details = info.compatibility ? info : (session.compatDetails ??= await engine.inspectCompatibility(session.file));
   const adjusted = reconcileCompatibilityRange(s,info,details);
   if (!adjusted) throw new Error('互換処理で取得した動画の長さ（'+details.duration.toFixed(3)+' 秒）と切り取り範囲が一致しない。終了位置を確認してほしい。');
   const result = await engine.convertCompatibility(session.file,details,adjusted,value=>self.postMessage({type:'progress',value}));
   reply = {type:'done',blob:result.blob,mime:FORMATS[s.format].mime,metrics:{reused,encodeMs:performance.now()-start,storage:'memory',codec:result.codec,engine:'compatibility'}};
   return;
  }
  const m = await library();

  if (!preferMemory(fileSize, s, !!audio) && data.tempName && navigator.storage?.getDirectory) {
   try {
    tempRoot = await navigator.storage.getDirectory();
    tempFile = await tempRoot.getFileHandle(data.tempName, { create: true });
    writable = await tempFile.createWritable();
   } catch {
    if (tempRoot) await tempRoot.removeEntry(data.tempName).catch(() => {});
    tempFile = null;
   }
  }
  const target = writable ? new m.StreamTarget(writable, { chunked: true }) : new m.BufferTarget();
  const format = fileFormat(s.format);
  const outputFormats = {
   mp4: () => new m.Mp4OutputFormat({ fastStart: false }),
   m4v: () => new m.Mp4OutputFormat({ fastStart: false }),
   mov: () => new m.MovOutputFormat({ fastStart: false }),
   mkv: () => new m.MkvOutputFormat(),
   webm: () => new m.WebMOutputFormat(),
   ts: () => new m.MpegTsOutputFormat(),
   m2t: () => new m.MpegTsOutputFormat(),
  };
  const container = outputFormats[format]();
  if (codec && !container.getSupportedVideoCodecs().includes(codec)) throw new Error('この形式では選択したコーデックを利用できない。');
  output = new m.Output({ format: container, target });
  const trim = {};
  if (s.start > 0) trim.start = info.offset + s.start;
  if (s.end < info.duration) trim.end = info.offset + s.end;
  const compress = s.mode === 'compress';
  const initStart = performance.now();
  const acceleration = accelerationPreference(s.acceleration);
  const resized = enhancer ? {...enhancementDimensions(info,s),fit:'contain'} : dimensions(info.width, info.height, s.resolution);
  if (compress && s.codec === 'fast') {
   const supported = fastCodecOrder(container.getSupportedVideoCodecs());
   const options = {width:resized.width ?? info.width,height:resized.height ?? info.height,bitrate:Math.round(s.bitrate*1e6)};
   codec = await m.getFirstEncodableVideoCodec(supported,options) ?? undefined;
  }
  const v = { ...(codec ? { codec } : {}), hardwareAcceleration: acceleration };
  const a = s.mute || !audio ? { discard: true } : {};
  let audioCopyEligible = false;
  if (compress) {
   Object.assign(v, enhancer&&(hasAI(s)||s.enhancement.upscale===2||Number(s.enhancement.aa)>0)?{}:resized, { bitrate: Math.round(s.bitrate * 1e6), forceTranscode: true });
   if(enhancer) Object.assign(v,{process:enhancer.process,processedWidth:resized.width,processedHeight:resized.height,allowTransformationMetadata:false});
   if (s.fps) v.frameRate = s.fps;
   if (!s.mute && audio) {
    audioCopyEligible = mayCopyAudio(s,info) && container.getSupportedAudioCodecs().includes(await audio.getCodec());
    if (!audioCopyEligible) Object.assign(a, { bitrate: s.audioBitrate * 1000, forceTranscode: true });
   }
  }
  conversion = await m.Conversion.init({
   input, output, tracks: 'primary', video: v, audio: a, trim,
   ...(s.strip ? { tags: {} } : {}),
   copy: audioCopyEligible&&enhancementActive(s)?{boundaryTolerance:.1,shiftTolerance:.1}:{boundaryTolerance:0,shiftTolerance:0},
  });
  if (!conversion.isValid || !conversion.utilizedTracks.includes(video) || (audio && !s.mute && !conversion.utilizedTracks.includes(audio))) {
   const reasons = conversion.discardedTracks.map(t => t.reason).join(', ');
   throw new Error('このブラウザでは選択した映像・音声コーデックを処理できない。別の形式を試してほしい。' + (reasons ? ' (' + reasons + ')' : ''));
  }
  let last = -Infinity;
  conversion.onProgress = value => {
   const now = performance.now();
   if (now - last >= 100) {
    last = now;
    self.postMessage({ type: 'progress', value });
   }
  };
  self.postMessage({ type: 'progress', value: 0, disk: !!writable });
  const encodeStart = performance.now();
  await conversion.execute();
  self.postMessage({type:'progress',value:1});
  const metrics = { reused, initMs: encodeStart-initStart, encodeMs: performance.now() - encodeStart, storage: writable ? 'disk' : 'memory', requestedCodec: s.codec, selectedCodec: codec ?? 'auto', audioCopyEligible, acceleration, engine:enhancer?.engine||(enhancer?'webgl':'native') };
  const mime = FORMATS[format].mime;
  if (tempFile) {
   const file = await tempFile.getFile();
   reply = { type: 'done', blob: file, tempName: data.tempName, mime, metrics };
   keepTemp = true;
  } else {
   reply = { type: 'done', blob: new Blob([target.buffer], { type: mime }), mime, metrics };
  }
 } catch (error) {
  if (conversion) await conversion.cancel().catch(() => {});
  else if (output) await output.cancel().catch(() => {});
  if (writable) await writable.abort().catch(() => {});
  session?.input?.dispose();
  session = undefined;
  reply = { type: 'error', message: error?.message || String(error) };
 } finally {
  enhancer?.dispose();
  if (tempRoot && !keepTemp) await tempRoot.removeEntry(data.tempName).catch(() => {});
  active = false;
  if (reply) self.postMessage(reply,reply.bitmap?[reply.bitmap]:[]);
 }
};
