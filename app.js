import {createEnhancer} from './assets/gpu-enhance.js';
import { formatBytes, outputName, clock, fileFormat, FORMATS, CODEC_LABELS, defaultFormat, estimatedOutputBytes, availableCodecs, conversionKey, qualityPreset, resolveRates, assessConversion, minimumVideoRate, smallerRetry, shouldAutoDownload, enhancementActive, requiresCompatibility, hasAntialias, enhancementDimensions, hasAI } from './assets/settings.js';
import { renderThumbnails, bindTrimHandle, normalizeTrim, adjustTrimBoundary, drawScrubThumbnail } from './assets/timeline.js';
import { createWorkerClient } from './assets/worker-client.js';
import { closeHelp } from './assets/help.js';
import { progressSample, remainingSeconds } from './assets/progress.js';

const $ = id => document.getElementById(id);
const workerClient = createWorkerClient(() => new Worker(new URL('./assets/media-worker.js', import.meta.url), { type: 'module' }));
let file, info, sourceUrl, resultUrl, tempName, resultTemp, started = 0;
let busy = false, thumbnailTask, thumbnailTimer, seekFrame, requestedSeek;
let thumbnailsReady = false, quality = 'auto', requestedAudio = 128;
let progressTimer, progressState = null;
let scrubbing = false, seekPointer = null;
let lastResult = null, retryCandidate = null, detailLimit = null, aiPreparing=null;
const nativeGroup = document.createElement('optgroup');
nativeGroup.label = '通常形式';
const compatGroup = document.createElement('optgroup');
compatGroup.label = '互換形式';
for (const [id,format] of Object.entries(FORMATS)) (format.compatibility?compatGroup:nativeGroup).append(new Option(format.label,id));
$('format').append(nativeGroup,compatGroup);
const trimIds = ['start','end','trim-start','trim-end','set-start','set-end','reset-trim','clear','seek'];
const removeTemp = async name => {
 if (!name || !navigator.storage?.getDirectory) return;
 try { await (await navigator.storage.getDirectory()).removeEntry(name); } catch {}
};

function status(message, error = false) {
 $('status').textContent = message;
 $('status').classList.toggle('error', error);
}

const stopWorker = workerClient.stop;

function releaseResult() {
 $('output-preview').removeAttribute('src');
 $('output-preview').load();
 $('download').removeAttribute('href');
 if (resultUrl) URL.revokeObjectURL(resultUrl);
 resultUrl = null;
 void removeTemp(resultTemp);
 resultTemp = null;
 lastResult = null;
 $('result').hidden = true;
 $('no-saving-note').hidden = true;
 $('retry-note').hidden = true;
 void removeTemp(retryCandidate?.message.tempName);
 retryCandidate = null;
}

function setBusy(value) {
 busy = value;
 $('controls').disabled = value;
 $('auto-download').disabled = !info;
 $('file').disabled = value;
 $('run').disabled = value || !info;
 $('run').hidden = value;
 for (const id of trimIds) $(id).disabled = value || !info;
 $('progress-box').hidden = !value;
 if (!value) {
  clearInterval(progressTimer);
  progressTimer = null;
  update();
 }
}

function resetOutputControls() {
 const values = {'enhance-engine':'auto',aa:'light',denoise:'light',sharpen:'off',color:'off',upscale:'1',format:'',preset:'auto',mode:'compress',codec:'auto',acceleration:'no-preference',resolution:'0',fps:'0','bitrate':'','audio-bitrate':'128','rate-mode':'auto','target-size':'10'};
 for (const [id,value] of Object.entries(values)) $(id).value = value;
 quality = 'auto';
 requestedAudio = 128;
 $('mute').checked = false;
 $('strip').checked = true;
 for (const id of ['compat-note','format-note','target-setting','enhancement-note','ai-note']) $(id).hidden = true;
 for (const id of ['quality-row','mute-row','acceleration-setting','compression','bitrate-setting','audio-setting','enhance-row']) $(id).hidden = false;
 for (const control of $('controls').querySelectorAll('select,input')) control.disabled = true;
 $('controls').disabled = false;
 $('estimate-label').textContent = '推定容量';
 $('estimate').textContent = '動画を選択すると表示';
 $('auto-download').disabled = $('compare-open').disabled = true;
 $('run').disabled = true;
 updateActionLabel();
}

function currentResult(s = settings()) {
 return !!lastResult && !!resultUrl && lastResult.key === conversionKey(s);
}

function enhancementSettings(){return {engine:$('enhance-engine').value,aa:$('aa').value,denoise:$('denoise').value,sharpen:$('sharpen').value,color:$('color').value,upscale:+$('upscale').value};}
function enhancementSelected(){return enhancementActive({mode:$('mode').value,enhancement:enhancementSettings()});}
function updateActionLabel() {
 const same = !!info && currentResult();
 $('run').hidden = busy || same;
 if (same) $('run').disabled = true;
 $('run').textContent = (enhancementSelected()?'画質を補正':$('mode').value === 'compress' ? '動画を圧縮' : '動画を切り取り・変換') + ($('auto-download').checked ? 'してダウンロード' : '');
}

function revealResult() {
 $('result').hidden = false;
 $('result-heading').focus({preventScroll:true});
 $('result').scrollIntoView({block:'nearest',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
 if ($('auto-download').checked && lastResult?.autoDownload) $('download').click();
}

function updateProgressTime() {
 const now = performance.now();
 let text = '経過 ' + clock((now-started)/1000);
 const remaining = remainingSeconds(progressState,now);
 if (remaining !== null) text += ' · 残り約 ' + clock(remaining);
 $('progress-time').textContent = text;
}

function showProgress(value) {
 if (!Number.isFinite(value)) return;
 progressState = progressSample(progressState,value,performance.now());
 $('progress').value = progressState.value;
 $('progress-percent').textContent = Math.floor(progressState.value*100) + '%';
 const label = progressState.value >= 1 ? '仕上げ中…' : retryCandidate ? '容量を再調整中…' : '処理中…';
 if ($('progress-text').textContent !== label) $('progress-text').textContent = label;
 updateProgressTime();
}

function settings() {
 const start = $('start').valueAsNumber, end = $('end').valueAsNumber;
 const target = $('rate-mode').value === 'size' ? $('target-size').valueAsNumber : null;
 const enhancement=enhancementSettings();
 const mode=$('mode').value;
 const resolution = enhancementActive({mode,enhancement})&&enhancement.upscale===2?0:+$('resolution').value, fps = +$('fps').value;
 const { bitrate, audioBitrate } = resolveRates(info, file.size, {
  start, end, resolution, fps, target, quality, mode, enhancement, format: $('format').value,
  rateMode: $('rate-mode').value, bitrate: $('bitrate').valueAsNumber,
  audioBitrate: +$('audio-bitrate').value, requestedAudio, mute: $('mute').checked,
 });
 return {
  start, end,
  mode, enhancement, format: $('format').value, codec: $('codec').value,
  acceleration: $('acceleration').value,
  resolution, fps,
  bitrate, audioBitrate, target, rateMode: $('rate-mode').value,
  mute: $('mute').checked, strip: $('strip').checked,
 };
}

function update() {
 if (!info) return;
 const s = settings();
 const { validRange: valid, bytes, compatibility: compat, oversized, valid: canRun } = assessConversion(s, info, file.size);
 $('compression').hidden = s.mode !== 'compress';
 for (const el of $('compression').querySelectorAll('input,select')) el.disabled = s.mode !== 'compress' || busy;
 const targetMode = $('rate-mode').value === 'size';
 const auto = $('rate-mode').value === 'auto';
 const enhancing=enhancementActive(s);
 $('enhance-row').hidden=s.mode!=='compress';
 $('enhancement-note').hidden=!enhancing;
 $('ai-note').hidden=!hasAI(s);
 $('compare-open').disabled=busy||compat||!enhancing||$('preview').readyState<2;
 $('resolution').disabled=busy||s.mode!=='compress'||(enhancing&&s.enhancement.upscale===2);
 $('quality-row').hidden = s.mode !== 'compress';
 $('detail-hint').hidden = !detailLimit || s.mode!=='compress' || (enhancing?(compat||+$('aa').value===detailLimit||!Array.from($('aa').options).some(o=>+o.value===detailLimit)):(s.resolution>0&&s.resolution<=detailLimit));
 $('apply-detail').disabled = busy;
 $('preset').disabled = busy || s.mode !== 'compress';
 $('mute-row').hidden = !info.hasAudio;
 if (auto) {
  $('bitrate').value = Number.isFinite(s.bitrate) ? s.bitrate : '';
  if (!s.mute && info.hasAudio) $('audio-bitrate').value = s.audioBitrate;
 }
 $('bitrate').min = minimumVideoRate(info,s.format,s);
 $('bitrate-setting').hidden = targetMode;
 $('target-setting').hidden = !targetMode;
 $('bitrate').disabled = busy || s.mode !== 'compress' || targetMode || auto;
 $('target-size').disabled = busy || s.mode !== 'compress' || !targetMode;
 $('seek').disabled = busy || $('preview').readyState < 1;
 $('mute').disabled = !info.hasAudio || busy;
 $('audio-setting').hidden = s.mute || !info.hasAudio;
 $('audio-bitrate').disabled = busy || s.mode !== 'compress' || s.mute || !info.hasAudio;
 $('set-start').disabled = $('set-end').disabled = busy || $('preview').readyState < 1;
 $('run').disabled = busy || !canRun;
 updateActionLabel();
 $('clip-info').textContent = valid ? '切り取り後: ' + (s.end - s.start).toFixed(2) + ' 秒' : '開始・終了時刻を確認してほしい。';
 updateTrimHandles(s.start,s.end);
 $('acceleration-setting').hidden = compat;
 $('acceleration').disabled = busy || compat;
 $('compat-note').hidden = !compat&&!enhancing;
 $('compat-note').textContent = compat&&hasAI(s)?'Real-ESRGANは通常形式のみ対応。':hasAI(s)?'画質補正 · Real-ESRGAN':compat&&hasAntialias(s)?'ギザギザ除去はWebGL方式・通常形式のみ対応。':oversized ? '互換処理の容量上限を超えている' : enhancing?(compat?'画質補正 · WASM（入力256 MiB・出力128 MiBまで）':'画質補正 · WebGL / WebCodecs'):'互換処理 · 通常より時間がかかる場合がある';
 const same = currentResult(s);
 $('result-heading').textContent = same ? '処理結果' : '前回の処理結果';
 const displayBytes = same ? lastResult.bytes : bytes;
 const measured = same;
 if (same) showTargetResult(s, lastResult.bytes);
 $('estimate-label').textContent = measured ? '処理後の容量' : '推定容量';
 $('estimate').textContent = !valid ? '範囲を確認'
  : displayBytes != null ? formatBytes(file.size) + ' → ' + (measured ? '' : '約 ') + formatBytes(displayBytes) + '（' + Math.abs(Math.round((1-displayBytes/file.size)*100)) + '% ' + (displayBytes <= file.size ? '削減' : '増加') + '）' + (targetMode && !measured ? ' · ' + s.bitrate.toFixed(2) + ' Mbps' : '')
  : s.mode !== 'compress' ? '再圧縮の有無により変動'
  : auto ? 'これ以上の圧縮は困難' : '指定容量が対応範囲外';

}

function updateTrimHandles(start,end) {
 const duration = info.duration;
 const range = normalizeTrim(start,end,duration);
 $('selection').style.left = 100 * range.start/duration + '%';
 $('selection').style.width = 100 * (range.end-range.start)/duration + '%';
 for (const side of ['start','end']) {
  const handle = $('trim-'+side), value = range[side];
  handle.style.left = 100*value/duration+'%';
  handle.setAttribute('aria-valuemin', side==='start'?0:range.start+range.gap);
  handle.setAttribute('aria-valuemax', side==='start'?range.end-range.gap:duration);
  handle.setAttribute('aria-valuenow',value);
  handle.setAttribute('aria-valuetext',value.toFixed(3)+' 秒');
 }
}

function setRange(start, end) {
 $('start').value = start;
 $('end').value = end;
 update();
}

function moveTrim(side,value,commit=true) {
 if (!info || busy) return;
 const next = adjustTrimBoundary($('start').valueAsNumber,$('end').valueAsNumber,info.duration,side,value);
 setRange(next.start,next.end);
 previewAt(next[side],commit);
}

function endScrub() {
 scrubbing = false;
 seekPointer = null;
 $('scrub-preview').hidden = true;
}
function previewAt(time,commit) {
 if (!info || busy) return;
 if (commit) {
  endScrub();
  if ($('preview').readyState >= 1) seekPreview(time);
  return;
 }
 scrubbing = true;
 const ratio = Math.min(1,Math.max(0,time/info.duration));
 const bubble = $('scrub-preview');
 bubble.style.left = 'clamp(64px,'+ratio*100+'%,calc(100% - 64px))';
 $('scrub-time').textContent = time.toFixed(2)+' 秒';
 const canvas = $('scrub-thumbnail');
 canvas.hidden = $('thumbnails').dataset.ready !== 'true';
 if (!canvas.hidden) drawScrubThumbnail($('thumbnails'),canvas,time,info.duration);
 bubble.hidden = false;
 paintPlayhead(time);
}

function stopThumbnails() {
 clearTimeout(thumbnailTimer);
 thumbnailTimer = null;
 thumbnailTask?.abort();
 thumbnailTask = null;
}
function startThumbnails() {
 if (!file || !info || busy || thumbnailsReady || thumbnailTask || thumbnailTimer) return;
 thumbnailTimer = setTimeout(() => {
  thumbnailTimer = null;
  if (!file || !info || busy || thumbnailTask) return;
  const task = new AbortController();
  thumbnailTask = task;
  renderThumbnails(file, $('thumbnails'), info.duration, task.signal)
   .then(limit=>{if(!task.signal.aborted && thumbnailTask===task) {
    $('thumbnails').dataset.ready='true';
    detailLimit=limit;
    if(limit) $('apply-detail').textContent=(limit===854?'480':limit===640?'360':limit*9/16)+'p相当を試す';
    update();
   }})
   .catch(() => {})
   .finally(() => {
    if (!task.signal.aborted) thumbnailsReady = true;
    if (thumbnailTask === task) thumbnailTask = null;
   });
 }, 450);
}
function updatePlayhead() {
 if (!info || scrubbing) return;
 const time = Math.min(info.duration, $('preview').currentTime || 0);
 $('seek').value = time;
 paintPlayhead(time);
}
function paintPlayhead(time) {
 $('playhead').style.left = `clamp(0px, ${100 * time / info.duration}%, calc(100% - 2px))`;
 $('timeline-time').textContent = clock(time);
}
function clearSource() {
 closeHelp();
 cancelAnimationFrame(seekFrame);
 seekFrame = null;
 requestedSeek = null;
 stopThumbnails();
 thumbnailsReady = false;
 detailLimit = null;
 $('detail-hint').hidden = true;
 delete $('thumbnails').dataset.ready;
 endScrub();
 $('thumbnails').getContext('2d').clearRect(0,0,$('thumbnails').width,$('thumbnails').height);
 stopWorker();
 releaseResult();
 $('preview').removeAttribute('src');
 $('preview').load();
 if (sourceUrl) URL.revokeObjectURL(sourceUrl);
 sourceUrl = null;
 file = info = null;
 $('file').value = '';
 $('editor').hidden = true;
 $('drop').hidden = false;
 $('drop').after($('status'));
 setBusy(false);
 resetOutputControls();
}

function launch(data, handler) {
 workerClient.request(data, file, handler);
}

function seekPreview(time) {
 requestedSeek = time;
 if (seekFrame != null) return;
 seekFrame = requestAnimationFrame(() => {
  seekFrame = null;
  if (!busy && $('preview').readyState >= 1) $('preview').currentTime = requestedSeek;
 });
}

function openFile(selected) {
 if (!selected || busy) return;
 clearSource();
 file = selected;
 status('動画情報を読み込み中…');
 launch({ type: 'inspect', file }, message => {
  if (message.type === 'error') {
   clearSource(); status(message.message, true); return;
  }
  if (message.type !== 'metadata') return;
  info = message.info;
  for (const control of $('controls').querySelectorAll('select,input')) control.disabled = false;
  for (const id of trimIds) $(id).disabled = false;
  $('auto-download').disabled = false;
  $('source-info').textContent = file.name + ' · ' + formatBytes(file.size) + ' · ' + info.width + ' × ' + info.height + ' · ' + info.duration.toFixed(2) + ' 秒';
  for (const id of ['start','end']) $(id).max = info.duration;
  $('mute').checked = false;
  $('mode').value = 'compress';
  $('format').value = defaultFormat(file.name, file.type);
  $('codec').value = 'auto';
  $('acceleration').value = 'no-preference';
  updateCodecs();
  const ext = file.name.split('.').pop().toLowerCase();
  $('format-note').hidden = ext === $('format').value || !file.name.includes('.');
  $('format-note').textContent = '元の拡張子では出力できないため ' + FORMATS[$('format').value].label + ' を選択した。';
  $('strip').checked = true;
  applyPreset('auto');
  $('preview-note').hidden = true;
  sourceUrl = URL.createObjectURL(file);
  $('preview').src = sourceUrl;
  $('editor').hidden = false;
  $('drop').hidden = true;
  $('action-status').append($('status'));
  $('seek').max = info.duration;
  $('timeline-end').textContent = clock(info.duration);
  setRange(0, info.duration);
  updatePlayhead();
  startThumbnails();
  status('');
 });
}

$('file').addEventListener('change', e => openFile(e.target.files[0]));
$('drop').addEventListener('dragover', e => { e.preventDefault(); if (!busy) $('drop').classList.add('drag'); });
$('drop').addEventListener('dragleave', () => $('drop').classList.remove('drag'));
$('drop').addEventListener('drop', e => { e.preventDefault(); $('drop').classList.remove('drag'); openFile(e.dataTransfer.files[0]); });
$('clear').onclick = () => { if (!busy) $('file').click(); };
$('preview').addEventListener('error', () => { $('preview-note').hidden = !sourceUrl; update(); });
$('preview').addEventListener('loadedmetadata', update);
$('preview').addEventListener('loadeddata', update);
$('preview').addEventListener('timeupdate', updatePlayhead);
$('seek').addEventListener('pointerdown',event=>{
 if (busy || $('seek').disabled || !event.isPrimary || event.button!==0) return;
 seekPointer=event.pointerId;
 $('preview').pause();
 previewAt(+$('seek').value,false);
});
$('seek').addEventListener('input', () => {
 if (!busy && $('preview').readyState >= 1) previewAt(+$('seek').value,seekPointer===null);
});
for (const name of ['pointerup','pointercancel']) window.addEventListener(name,event=>{
 if (seekPointer===event.pointerId) previewAt(+$('seek').value,true);
});
$('reset-trim').onclick = () => setRange(0, info.duration);
$('set-start').onclick = () => moveTrim('start',$('preview').currentTime);
$('set-end').onclick = () => moveTrim('end',$('preview').currentTime);
for (const id of ['start','end']) $(id).addEventListener('input', update);
for (const side of ['start','end']) {
 bindTrimHandle($('trim-'+side),$('timeline'),side,
  () => info && !busy ? {...normalizeTrim($('start').valueAsNumber,$('end').valueAsNumber,info.duration),duration:info.duration} : null,
  (value,commit) => moveTrim(side,value,commit),
  () => $('preview').pause());
}
function updateCodecs() {
 const old = $('codec').value;
 const compat = requiresCompatibility(info,{format:$('format').value,mode:$('mode').value,enhancement:enhancementSettings()});
 const codecs = availableCodecs($('format').value, compat);
 const options = [new Option('自動','auto')];
 if (!compat) options.push(new Option('自動（速度優先）','fast'));
 $('codec').replaceChildren(...options, ...codecs.map(codec => new Option(CODEC_LABELS[codec], codec)));
 if (codecs.includes(old) || (!compat && old === 'fast')) $('codec').value = old;
}
function recommendedFilters(name) {
 if($('enhance-engine').value==='ai')stopWorker();
 $('enhance-engine').value='auto';
 $('aa').value=name==='auto'&&!requiresCompatibility(info,{format:$('format').value})?'light':'off';
 $('denoise').value=name==='auto'?'light':'off';
 $('sharpen').value=$('color').value='off';
 $('upscale').value='1';
}
function applyPreset(name) {
 if (!info || !file) return;
 const preset = qualityPreset(name==='compress-auto'?'auto':name, info, file.size);
 if (!preset) return;
 quality = name==='compress-auto'?'auto':name;
 $('preset').value = name;
 recommendedFilters(name);
 updateCodecs();
 $('rate-mode').value = 'auto';
 $('codec').value = 'auto';
 $('resolution').value = preset.resolution;
 $('fps').value = preset.fps && info?.fps > 0 && info.fps <= preset.fps ? 0 : preset.fps;
 requestedAudio = preset.audioBitrate;
 $('audio-bitrate').value = requestedAudio || 128;
 update();
}
$('preset').addEventListener('change', () => applyPreset($('preset').value));
$('apply-detail').onclick=()=>{
 if(!info||busy||!detailLimit)return;
 if(enhancementSelected())$('aa').value=String(detailLimit);
 else $('resolution').value=String(detailLimit);
 $('preset').value='custom';
 update();
};
for (const id of ['resolution','bitrate','fps','audio-bitrate','rate-mode','target-size','codec']) $(id).addEventListener('input', () => {
 if (id === 'audio-bitrate') requestedAudio = +$('audio-bitrate').value;
 $('preset').value = 'custom'; update();
});
$('format').addEventListener('change', () => { if($('preset').value==='auto')recommendedFilters('auto'); updateCodecs(); $('format-note').hidden = true; update(); });
for (const id of ['mode','aa','denoise','sharpen','color','upscale','enhance-engine']) $(id).addEventListener('change',()=>{
 if(!info||busy)return;
 if(id!=='mode')$('preset').value='custom';
 if(id==='enhance-engine'){
  if($('enhance-engine').value==='ai'){
   aiPreparing={aa:$('aa').value,denoise:$('denoise').value};
   if(!Number($('aa').value))$('aa').value='1280';
   $('denoise').value='off';
  }else stopWorker();
 }
 if(enhancementSelected()&&$('upscale').value==='2')$('resolution').value='0';
 updateCodecs();update();
 if(id==='enhance-engine'&&$('enhance-engine').value==='ai'){
  if(!requiresCompatibility(info,settings()))prepareAI();
  else aiPreparing=null;
 }
});
for (const id of ['mute','strip','acceleration']) $(id).addEventListener('change', update);
$('auto-download').addEventListener('change', updateActionLabel);
function startAIWork(label){
 stopThumbnails();$('preview').pause();setBusy(true);status('');
 $('progress').removeAttribute('value');$('progress-percent').textContent='';
 $('progress-text').textContent=label;progressState=null;started=performance.now();
 updateProgressTime();progressTimer=setInterval(updateProgressTime,500);
}
function undoAIPreparation(){
 if(!aiPreparing)return;
 $('enhance-engine').value='auto';
 $('aa').value=aiPreparing.aa;$('denoise').value=aiPreparing.denoise;
 aiPreparing=null;
}
function prepareAI(){
 startAIWork('AIモデルを準備中…');
 launch({type:'prepare-ai'},message=>{
  if(message.type==='error'){undoAIPreparation();status(message.message,true);}
  else if(message.type==='ai-ready'){aiPreparing=null;status('Real-ESRGANを準備した（'+message.provider+'）。');}
  setBusy(false);startThumbnails();
 });
}
$('compare-open').onclick=()=>{
 const v=$('preview'),s=settings(),a=$('before'),b=$('after');
 if(v.readyState<2||v.seeking||busy)return;
 v.pause();
 a.width=v.videoWidth;a.height=v.videoHeight;
 a.getContext('2d').drawImage(v,0,0);
 const d=enhancementDimensions(info,s);
 if(hasAI(s)){
  const frame=a.getContext('2d').getImageData(0,0,a.width,a.height);
  startAIWork('AI補正プレビューを作成中…');
  launch({type:'compare-ai',width:d.width,height:d.height,settings:s,frame},message=>{
   if(message.type==='ai-preview'){
    b.width=d.width;b.height=d.height;
    b.getContext('2d').drawImage(message.bitmap,0,0);message.bitmap.close();
    $('original').checked=false;$('compare').showModal();
   }else status(message.message,true);
   setBusy(false);startThumbnails();
  });
  return;
 }
 let g;
 try{
  g=createEnhancer(d.width,d.height,s.enhancement);
  b.width=d.width;b.height=d.height;
  b.getContext('2d').drawImage(g.process({displayWidth:a.width,displayHeight:a.height,draw:(c,...args)=>c.drawImage(a,...args)}),0,0);
  $('original').checked=false;$('compare').showModal();
 }catch{status('補正プレビュー非対応',true);}
 finally{g?.dispose();}
};
$('compare').onclose=()=>{for(const id of ['before','after'])$(id).width=$(id).height=1;};

$('settings').addEventListener('submit', event => {
 event.preventDefault();
 if (busy || !file || !info || $('run').disabled) return;
 const s = settings();
 if (currentResult(s)) { revealResult(); return; }
 if (!assessConversion(s,info,file.size).valid) return;
 closeHelp();
 endScrub();
 releaseResult();
 stopThumbnails();
 $('preview').pause();
 setBusy(true);
 status('');
 $('progress').removeAttribute('value');
 $('progress-text').textContent = '処理の準備中…';
 $('progress-percent').textContent = '';
 progressState = null;
 started = performance.now();
 updateProgressTime();
 progressTimer = setInterval(updateProgressTime, 500);
 tempName = 'video-optimizer-' + crypto.randomUUID() + '.' + fileFormat(s.format);
 let effective=s, retried=false;
 function handle(message) {
  if(message.type==='ai-loading'){$('progress-text').textContent='AIモデルを準備中…';return;}
  if (message.type === 'progress') {
   if(message.engine==='compatibility') $('compat-note').textContent='画質補正 · WASM';
   showProgress(message.value);
   return;
  }
  if (message.type !== 'error' && message.type !== 'done') return;
  if (message.type==='done' && !retried) {
   const next=smallerRetry(s,info,file.size,message.blob.size);
   if(next){
    retried=true;
    retryCandidate={message,settings:s};
    effective=next;
    progressState=null;
    $('progress').removeAttribute('value');
    $('progress-percent').textContent='';
    $('progress-text').textContent='容量を再調整中…';
    tempName='video-optimizer-'+crypto.randomUUID()+'.'+fileFormat(s.format);
    launch({type:'convert',settings:effective,tempName},handle);
    return;
   }
  }
  if(retryCandidate){
   const first=retryCandidate;
   retryCandidate=null;
   if(message.type==='error'||message.blob.size>=first.message.blob.size){
    void removeTemp(message.tempName||tempName);
    message=first.message;
    effective=first.settings;
   }else void removeTemp(first.message.tempName);
  }
  if (message.type === 'error') {
   stopWorker();
   void removeTemp(tempName);
   status(message.message, true);
  } else {
   const blob = message.blob.type === message.mime ? message.blob : message.blob.slice(0, message.blob.size, message.mime);
   resultTemp = message.tempName;
   resultUrl = URL.createObjectURL(blob);
   lastResult = {key:conversionKey(s),bytes:blob.size,autoDownload:shouldAutoDownload(s,file.size,blob.size)};
   $('download').href = resultUrl;
   $('download').download = outputName(file.name,fileFormat(s.format),s.mode);
   $('output-preview-note').hidden = true;
   $('output-preview').src = resultUrl;
   const reduction = (1 - blob.size / file.size) * 100;
   $('engine-result').hidden=!enhancementActive(s);
   $('engine-result').textContent=message.metrics?.engine?.startsWith('real-esrgan/')?'Real-ESRGAN / '+message.metrics.engine.split('/')[1]:message.metrics?.engine==='webgl'?'WebGL / WebCodecs':'FFmpeg.wasm';
   $('result-info').textContent = formatBytes(file.size) + ' → ' + formatBytes(blob.size) + ' · ' + (reduction >= 0 ? reduction.toFixed(1) + '% 削減' : (-reduction).toFixed(1) + '% 増加') + ' · ' + ((performance.now()-started)/1000).toFixed(1) + ' 秒';
   $('no-saving-note').hidden = lastResult.autoDownload;
   $('retry-note').hidden = !retried;
   $('retry-note').textContent = effective.bitrate<s.bitrate?'容量を減らすためビットレートを再調整した。画質を確認してほしい。':'ビットレートを再調整したが、最初の結果の方が小さかったため保持した。';
   showTargetResult(s,blob.size);
   $('result').hidden = false;
   console.info('Video conversion metrics', { ...message.metrics, totalMs: performance.now()-started, inputBytes: file.size, outputBytes: blob.size, format:s.format, quality, rateMode:s.rateMode, videoMbps:effective.bitrate, audioKbps:effective.audioBitrate, retried, sourceAudioKbps:info.audioKbps, resolution:s.resolution, fps:s.fps, duration:s.end-s.start, estimatedBytes: s.mode === 'compress' ? estimatedOutputBytes(s.end-s.start,s.bitrate,s.mute || !info.hasAudio ? 0 : s.audioBitrate) : null });
   status('');
  }
  tempName = null;
  setBusy(false);
  if (message.type === 'done') {
   revealResult();
  }
  startThumbnails();
 }
 launch({type:'convert',settings:effective,tempName},handle);
});

function showTargetResult(s, bytes) {
 $('target-result').hidden = s.mode !== 'compress' || s.target === null;
 if ($('target-result').hidden) return;
 const targetBytes = s.target * 1024 ** 2;
 $('target-result').textContent = '目標: ' + formatBytes(targetBytes) + (bytes <= targetBytes ? ' · 目標以内' : ' · ' + formatBytes(bytes-targetBytes) + ' 超過');
}
$('output-preview').addEventListener('error', () => { $('output-preview-note').hidden = !resultUrl; });
$('output-preview').addEventListener('loadedmetadata', () => { $('output-preview-note').hidden = true; });

$('cancel').onclick = () => {
 undoAIPreparation();
 stopWorker();
 void removeTemp(retryCandidate?.message.tempName);
 retryCandidate=null;
 void removeTemp(tempName);
 tempName = null;
 setBusy(false);
 status('処理をキャンセルした。');
 startThumbnails();
};
window.addEventListener('pagehide', e => {
 if (e.persisted) return;
 clearInterval(progressTimer);
 stopThumbnails();
 stopWorker();
 void removeTemp(tempName);
 void removeTemp(resultTemp);
 void removeTemp(retryCandidate?.message.tempName);
});
resetOutputControls();
if (!window.isSecureContext || !('Worker' in window)) status('HTTPSとWeb Workerに対応したブラウザが必要である。', true);
