export const PRESETS = {
  highest: { resolution: 0, factor: .95, fps: 0, audioBitrate: 256 },
  high: { resolution: 1920, factor: .75, fps: 0, audioBitrate: 192 },
  normal: { resolution: 1280, factor: .55, fps: 30, audioBitrate: 128 },
  low: { resolution: 854, factor: .35, fps: 24, audioBitrate: 96 },
  lowest: { resolution: 640, factor: .20, fps: 15, audioBitrate: 64 },
};

export const FORMATS = {
  mp4: { label: 'MP4', mime: 'video/mp4', codecs: ['avc','hevc','av1','vp9','vp8'] },
  m4v: { label: 'M4V', mime: 'video/mp4', codecs: ['avc','hevc','av1','vp9','vp8'] },
  mov: { label: 'MOV', mime: 'video/quicktime', codecs: ['avc','hevc','av1','vp9','vp8'] },
  mkv: { label: 'MKV', mime: 'video/x-matroska', codecs: ['avc','hevc','av1','vp9','vp8'] },
  webm: { label: 'WebM', mime: 'video/webm', codecs: ['vp9','vp8','av1'] },
  ts: { label: 'TS', mime: 'video/mp2t', codecs: ['avc','hevc'] },
  m2t: { label: 'M2T', mime: 'video/mp2t', codecs: ['avc','hevc'] },
  avi: { label: 'AVI', mime: 'video/x-msvideo', codecs: ['mpeg4','mjpeg'], compatibility: true },
  flv: { label: 'FLV', mime: 'video/x-flv', codecs: ['avc','flv1'], compatibility: true },
  wmv: { label: 'WMV', mime: 'video/x-ms-wmv', codecs: ['wmv2'], compatibility: true },
  asf: { label: 'ASF', mime: 'video/x-ms-asf', codecs: ['wmv2'], compatibility: true },
  mpg: { label: 'MPG', mime: 'video/mpeg', codecs: ['mpeg2video'], compatibility: true },
  mpeg: { label: 'MPEG', mime: 'video/mpeg', codecs: ['mpeg2video'], compatibility: true },
  '3gp': { label: '3GP', mime: 'video/3gpp', codecs: ['avc','mpeg4'], compatibility: true },
  '3g2': { label: '3G2', mime: 'video/3gpp2', codecs: ['avc','mpeg4'], compatibility: true },
  m2ts: { label: 'M2TS', mime: 'video/mp2t', codecs: ['avc'], compatibility: true },
  mts: { label: 'MTS', mime: 'video/mp2t', codecs: ['avc'], compatibility: true },
  ogv: { label: 'OGV', mime: 'video/ogg', codecs: ['theora'], compatibility: true },
};
export const CODEC_LABELS = { avc: 'H.264', hevc: 'H.265 / HEVC', av1: 'AV1', vp9: 'VP9', vp8: 'VP8（速度重視）', mpeg4: 'MPEG-4 Part 2', mjpeg: 'Motion JPEG', flv1: 'Sorenson Spark', wmv2: 'WMV 8', mpeg2video: 'MPEG-2', theora: 'Theora' };

export function defaultFormat(name, mime = '') {
  const ext = name.split('.').pop()?.toLowerCase();
  if (name.includes('.') && Object.hasOwn(FORMATS, ext)) return ext;
  if (ext === 'qt') return 'mov';
  const type = mime.split(';')[0].toLowerCase();
  return Object.keys(FORMATS).find(key => FORMATS[key].mime === type) || 'mp4';
}

export function accelerationPreference(value = 'no-preference') {
  if (!['no-preference','prefer-hardware','prefer-software'].includes(value)) throw new Error('アクセラレーション設定が正しくない。');
  return value;
}

export const AUDIO_RATES = [16,24,32,48,64,96,128,192,256];

// Application policy, not a guarantee that every device/codec supports this rate.
export const MIN_NATIVE_VIDEO_MBPS = .008;
export const MIN_COMPAT_VIDEO_MBPS = .1;
export function minimumVideoRate(info,format,s) {
  return info?.compatibility || FORMATS[format]?.compatibility || enhancementActive(s) ? MIN_COMPAT_VIDEO_MBPS : MIN_NATIVE_VIDEO_MBPS;
}

// Source-aware quality preset: preserve spatial/temporal resolution and aim for
// a modest reduction on already efficient inputs, a larger one on dense inputs.
// Bitrate density is a heuristic, not a perceptual-quality measurement.
export function sourceQuality(info, sourceBytes) {
  const total = sourceBytes * 8 / info.duration / 1e6;
  const audio = info.hasAudio
    ? Math.min(total * 1000, Number.isFinite(info.audioKbps) && info.audioKbps > 0 ? info.audioKbps : 128)
    : 0;
  const video = Math.max(0, total - audio / 1000);
  const density = video * 1e6 / Math.max(1, info.width * info.height * (info.fps > 0 ? info.fps : 30));
  const factor = .92 - .22 * Math.max(0, Math.min(1, (density - .04) / .20));
  const audioBitrate = info.hasAudio ? AUDIO_RATES.filter(rate => rate <= audio).at(-1) ?? AUDIO_RATES[0] : 0;
  return { resolution: 0, fps: 0, factor, audioBitrate };
}

export function qualityPreset(name, info, sourceBytes) {
  return name === 'auto' ? sourceQuality(info, sourceBytes) : PRESETS[name];
}

// Budget the entire container, not just the video track.
export function automaticRates(info, sourceBytes, resolution, fps, factor, requestedAudio = 0, minVideo = MIN_COMPAT_VIDEO_MBPS) {
  const d = dimensions(info.width, info.height, resolution);
  const pixels = (d.width || info.width) * (d.height || info.height);
  const originalPixels = Math.max(1, info.width * info.height);
  const sourceFPS = info.fps > 0 ? info.fps : 30;
  const frameRatio = fps ? Math.min(1, fps / sourceFPS) : 1;
  const sourceRate = sourceBytes * 8 / info.duration / 1e6;
  const ceiling = sourceRate * .95 * .96;
  const minimumAudio = requestedAudio > 0 ? AUDIO_RATES[0] : 0;
  const minimum = minVideo + minimumAudio / 1000;
  if (!Number.isFinite(ceiling) || ceiling < minimum) return { bitrate: NaN, audioBitrate: minimumAudio };
  const scale = Math.pow(pixels / originalPixels, .75) * Math.pow(frameRatio, .7);
  const budget = Math.min(ceiling, Math.max(minimum, sourceRate * .96 * factor * scale));
  const audioCap = Math.min(requestedAudio, (budget - minVideo) * 1000, Math.max(minimumAudio, budget * 300));
  const audioBitrate = requestedAudio > 0 ? AUDIO_RATES.filter(rate => rate <= audioCap + 1e-7).at(-1) ?? minimumAudio : 0;
  const bitrate = Math.min(100, Math.floor((budget - audioBitrate / 1000 + 1e-10) * 1e6) / 1e6);
  return { bitrate: bitrate >= minVideo ? bitrate : NaN, audioBitrate };
}

export function automaticBitrate(info, sourceBytes, resolution, fps, factor) {
  return automaticRates(info, sourceBytes, resolution, fps, factor).bitrate;
}

export function estimatedOutputBytes(seconds, videoMbps, audioKbps) {
  return Math.ceil(estimateBytes(seconds, videoMbps, audioKbps) / .96);
}

export function dimensions(width, height, limit) {
  if (!limit || !width || !height) return {};
  const shortLimit = Math.round(limit * 9 / 16);
  const scale = Math.min(1, limit / Math.max(width, height), shortLimit / Math.min(width, height));
  if (scale === 1) return {};
  const even = n => Math.max(2, Math.floor(n / 2) * 2);
  return { width: even(width * scale), height: even(height * scale), fit: 'contain' };
}

export function validRange(start, end, duration) {
  return [start, end, duration].every(Number.isFinite) && start >= 0 && end > start && end <= duration;
}

export function estimateBytes(seconds, videoMbps, audioKbps) {
  return Math.ceil(seconds * (videoMbps * 1e6 + audioKbps * 1000) / 8);
}

export function formatBytes(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 ** 2) return (bytes / 1024).toFixed(1) + ' KiB';
  if (bytes < 1024 ** 3) return (bytes / 1024 ** 2).toFixed(1) + ' MiB';
  return (bytes / 1024 ** 3).toFixed(2) + ' GiB';
}

export function outputName(name, format, mode) {
  return (name.replace(/\.[^.]+$/, '') || 'video') + (mode === 'trim' ? '-edited.' : '-compressed.') + format;
}

export function targetBitrate(targetMiB, seconds, audioKbps, minVideo = MIN_COMPAT_VIDEO_MBPS) {
  if (![targetMiB, seconds, audioKbps].every(Number.isFinite) || targetMiB < .01 || targetMiB > 1048576 || seconds <= 0 || audioKbps < 0) return NaN;
  const rate = (targetMiB * 1024 ** 2 * 8 * .96 / seconds - audioKbps * 1000) / 1e6;
  const rounded = Math.floor(rate * 1e6) / 1e6;
  return rounded >= minVideo && rounded <= 100 ? rounded : NaN;
}
export function clock(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const n = Math.floor(seconds), minutes = Math.floor(n / 60), tail = String(n % 60).padStart(2, '0');
  return minutes < 60 ? minutes + ':' + tail : Math.floor(minutes / 60) + ':' + String(minutes % 60).padStart(2, '0') + ':' + tail;
}

export function videoCodec(format, codec = 'auto') {
  if (!Object.hasOwn(FORMATS, format)) throw new Error('出力形式が正しくない。');
  if (codec === 'auto' || (codec === 'fast' && !FORMATS[format].compatibility)) return undefined;
  if (!FORMATS[format].codecs.includes(codec)) throw new Error('出力形式とコーデックの組み合わせが正しくない。');
  return codec;
}

export function fileFormat(format) {
  if (!Object.hasOwn(FORMATS, format)) throw new Error('出力形式が正しくない。');
  return format;
}

// Avoid disk setup for small jobs; keep large/uncertain jobs streaming.
export function preferMemory(sourceBytes, settings, hasAudio) {
  const limit = 8 * 1024 ** 2;
  return settings.mode === 'compress' && sourceBytes <= limit &&
    estimateBytes(settings.end - settings.start, settings.bitrate,
      settings.mute || !hasAudio ? 0 : settings.audioBitrate) <= limit;
}

export const COMPAT_LIMIT = 256 * 1024 ** 2;
export const COMPAT_OUTPUT_LIMIT = 128 * 1024 ** 2;
export function compatibilityInput(name) {
  return /\.(avi|flv|f4v|wmv|asf|mpg|mpeg|mpe|vob|ogv|rm|rmvb|dv|mxf)$/i.test(name);
}
const COMPAT_CODECS = new Set(['avc','vp8','vp9','mpeg4','mjpeg','flv1','wmv2','mpeg2video','theora']);
export function availableCodecs(format, compatibility = false) {
  return FORMATS[format].codecs.filter(codec => !compatibility || COMPAT_CODECS.has(codec));
}

export function conversionKey(s) {
  return JSON.stringify([s.start,s.end,s.mode,s.format,s.codec,s.acceleration,s.resolution,s.fps,s.bitrate,s.audioBitrate,s.mute,s.strip,s.rateMode,enhancementActive(s)?s.enhancement:null]);
}


export function resolveRates(info, sourceBytes, s) {
  const audio = info.hasAudio && !s.mute;
  const minVideo = minimumVideoRate(info,s.format,s);
  if (s.rateMode === 'auto') {
    if(enhancementActive(s))return enhancementRates(info,sourceBytes,s,audio);
    return automaticRates(info, sourceBytes, s.resolution, s.fps,
      qualityPreset(s.quality, info, sourceBytes).factor, audio ? s.requestedAudio : 0, minVideo);
  }
  const audioBitrate = audio ? s.audioBitrate : 0;
  return { audioBitrate, bitrate: s.rateMode === 'size'
    ? targetBitrate(s.target, s.end-s.start, audioBitrate, minVideo) : s.bitrate };
}

export function assessConversion(s, info, sourceBytes) {
  const range = validRange(s.start,s.end,info.duration);
  const format = Object.hasOwn(FORMATS,s.format) ? FORMATS[s.format] : null;
  const compatibility = !!(info.compatibility || format?.compatibility || enhancementActive(s));
  const compress = s.mode === 'compress';
  const modeValid = compress || s.mode === 'trim';
  const codecValid = !!format && (s.codec === 'auto' || (s.codec === 'fast' && !compatibility) || availableCodecs(s.format,compatibility).includes(s.codec));
  const audioRequired = info.hasAudio && !s.mute;
  const audioRate = audioRequired ? s.audioBitrate : 0;
  const rateValid = !compress || (Number.isFinite(s.bitrate) && s.bitrate >= minimumVideoRate(info,s.format,s) && s.bitrate <= 100
    && (!audioRequired || AUDIO_RATES.includes(audioRate)));
  const bytes = range && compress && rateValid ? estimatedOutputBytes(s.end-s.start,s.bitrate,audioRate) : null;
  const oversized = compatibility && (sourceBytes > COMPAT_LIMIT || (bytes !== null && bytes > COMPAT_OUTPUT_LIMIT));
  return {validRange:range,bytes,compatibility,oversized,valid:range && modeValid && validEnhancement(s.enhancement) && codecValid && rateValid && !oversized};
}

// Prefer established fast encoders, but let the device capability check decide.
export function fastCodecOrder(supported) {
  return ['avc','vp8','hevc','vp9','av1'].filter(codec=>supported.includes(codec));
}

// Sampling is approximate: leave headroom, never alter fixed/target-rate or trim behavior.
export function mayCopyAudio(s, info) {
  return s.mode === 'compress' && s.rateMode === 'auto' && !s.mute && info.hasAudio
    && s.start === 0 && s.end === info.duration
    && Number.isFinite(info.audioKbps) && info.audioKbps > 0
    && info.audioKbps <= s.audioBitrate * .8;
}

// One bounded retry for an oversized automatic compression result. Preserve all other settings.
export function smallerRetry(s,info,sourceBytes,outputBytes) {
  if(s.mode!=='compress'||enhancementActive(s)||s.rateMode!=='auto'||outputBytes<sourceBytes||sourceBytes<=0||!Number.isFinite(outputBytes))return null;
  const factor=Math.max(.35,Math.min(.8,.85*sourceBytes/outputBytes));
  const bitrate=Math.max(minimumVideoRate(info,s.format),Math.floor(s.bitrate*factor*1e6)/1e6);
  const next={...s,bitrate};
  return bitrate<s.bitrate*.95&&assessConversion(next,info,sourceBytes).valid?next:null;
}
export function shouldAutoDownload(s,sourceBytes,outputBytes) {
  return s.mode!=='compress'||enhancementActive(s)||outputBytes<sourceBytes;
}

// Restoration is opt-in and independent of size reduction.
export function validEnhancement(e) {
  return !e || (['off','light','strong'].includes(e.denoise)&&['off','light','strong'].includes(e.sharpen)&&['off','bright','color'].includes(e.color)&&[1,2].includes(e.upscale));
}
export function enhancementActive(s) {
  const e=s?.enhancement;
  return !!(s?.mode==='compress'&&e&&(e.denoise!=='off'||e.sharpen!=='off'||e.color!=='off'||e.upscale===2));
}
export function enhancementDimensions(info,s) {
  if(enhancementActive(s)&&s.enhancement.upscale===2){
    const scale=Math.max(1,Math.min(2,3840/Math.max(info.width,info.height),2160/Math.min(info.width,info.height)));
    return {width:Math.max(2,Math.floor(info.width*scale/2)*2),height:Math.max(2,Math.floor(info.height*scale/2)*2)};
  }
  const d=dimensions(info.width,info.height,s.resolution);
  return {width:Math.max(2,Math.floor((d.width||info.width)/2)*2),height:Math.max(2,Math.floor((d.height||info.height)/2)*2)};
}
export function enhancementFilters(info,s){
  const filters=[], e=enhancementActive(s)?s.enhancement:null;
  if(!validEnhancement(e))throw Error('画質補正設定が正しくない。');
  const d=enhancementDimensions(info,s);
  if(e?.denoise==='light')filters.push('hqdn3d=2:1.5:3:2.25');
  if(e?.denoise==='strong')filters.push('hqdn3d=4:3:6:4.5');
  if(d.width!==info.width||d.height!==info.height)filters.push('scale='+d.width+':'+d.height+(e?':flags=lanczos':''));
  if(e?.sharpen==='light')filters.push('unsharp=5:5:0.45:5:5:0');
  if(e?.sharpen==='strong')filters.push('unsharp=5:5:0.8:5:5:0');
  if(e?.color==='bright')filters.push('eq=brightness=0.04:contrast=1.02');
  if(e?.color==='color')filters.push('eq=contrast=1.06:saturation=1.08');
  return filters;
}
function enhancementRates(info,sourceBytes,s,audio) {
  const audioBitrate=audio?s.requestedAudio||128:0;
  const sourceVideo=Math.max(.1,sourceBytes*8/info.duration/1e6-(info.audioKbps||0)/1000);
  const d=enhancementDimensions(info,s);
  const fps=s.fps||info.fps||30;
  const factor=s.quality==='auto'?1:(PRESETS[s.quality]?.factor??1);
  const bitrate=Math.min(100,Math.max(.1,Math.max(sourceVideo*1.15,d.width*d.height*fps*.055/1e6)*factor));
  return {bitrate:Math.floor(bitrate*1e6)/1e6,audioBitrate};
}

// The UI range belongs to the inspecting engine. A full-source request remains
// full-source when the other demuxer reports a different duration. Partial cuts
// never extend beyond the requested end; clamp only small end discrepancies.
export function reconcileCompatibilityRange(s, source, target) {
  if(!validRange(s.start,s.end,source.duration)||!Number.isFinite(target.duration)||target.duration<=0)return null;
  const full=s.start===0&&s.end===source.duration;
  const fps=target.fps||source.fps||30;
  const tolerance=Math.min(.1,Math.max(.05,1/fps));
  if(full)return {...s,end:target.duration};
  if(s.end-target.duration>tolerance)return null;
  const end=Math.min(s.end,target.duration);
  return validRange(s.start,end,target.duration)?{...s,end}:null;
}
