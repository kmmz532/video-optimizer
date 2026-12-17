import { COMPAT_LIMIT, COMPAT_OUTPUT_LIMIT, FORMATS, validRange, estimatedOutputBytes, availableCodecs, enhancementActive, enhancementFilters, mayCopyAudio } from './settings.js';

const BASE = 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm/';
let corePromise;
const inputPath = '/video-input/source';
const probePath = '/video-probe.json';
const outputPath = '/video-output';

async function getCore() {
  return corePromise ??= (async () => {
    const { default: createFFmpegCore } = await import(BASE + 'ffmpeg-core.js');
    const core = await createFFmpegCore({
      mainScriptUrlOrBlob: BASE + 'ffmpeg-core.js#' + btoa(JSON.stringify({ wasmURL: BASE + 'ffmpeg-core.wasm' })),
    });
    core.FS.mkdir('/video-input');
    return core;
  })();
}

function clean(core, path) {
  try { core.FS.unlink(path); } catch {}
}

function run(core, command, args) {
  try {
    const code = core[command](...args);
    // core 0.12.10 reports -1 even when ffprobe writes valid JSON (upstream #817).
    // Only accept that probe result after parsing and validating its output below.
    if (code !== 0 && !(command === 'ffprobe' && code === -1 && core.FS.analyzePath(probePath).exists)) throw new Error('互換処理に失敗した（' + code + '）。');
  } finally {
    core.reset();
  }
}

async function withInput(file, action) {
  if (file.size > COMPAT_LIMIT) throw new Error('互換処理の入力上限は256 MiBである。');
  const core = await getCore();
  core.FS.mount(core.FS.filesystems.WORKERFS, { blobs: [{ name: 'source', data: file }] }, '/video-input');
  try { return await action(core); }
  finally {
    core.setProgress(() => {});
    core.setLogger(() => {});
    clean(core, probePath);
    clean(core, outputPath);
    core.FS.unmount('/video-input');
  }
}

function fraction(value) {
  const [a,b] = String(value || '').split('/').map(Number);
  return b && Number.isFinite(a/b) ? a/b : 0;
}

export async function inspectCompatibility(file) {
  return withInput(file, core => {
    run(core, 'ffprobe', ['-v','error','-show_streams','-show_format','-of','json','-o',probePath,inputPath]);
    const probe = JSON.parse(core.FS.readFile(probePath, { encoding: 'utf8' }));
    const video = probe.streams.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic);
    const audio = probe.streams.find(s => s.codec_type === 'audio');
    if (!video) throw new Error('映像トラックが見つからない。');
    const duration = Number(probe.format?.duration || video.duration);
    const width = Number(video.width), height = Number(video.height);
    if (![duration,width,height].every(n => Number.isFinite(n) && n > 0)) throw new Error('動画情報を取得できない。');
    const rotation = Number(video.side_data_list?.find(x => x.rotation !== undefined)?.rotation || video.tags?.rotate || 0);
    return { duration, offset: 0, width: Math.abs(rotation)%180===90?height:width, height: Math.abs(rotation)%180===90?width:height, fps: fraction(video.avg_frame_rate) || fraction(video.r_frame_rate), hasAudio: !!audio, videoIndex: video.index, audioIndex: audio?.index, audioCodec: audio?.codec_name, audioKbps: Number(audio?.bit_rate)/1000 || 128, videoMbps: Number(video.bit_rate)/1e6 || file.size*8/duration/1e6, compatibility: true };
  });
}

const muxers = {
  mp4:['mp4','avc','aac'], m4v:['mp4','avc','aac'], mov:['mov','avc','aac'],
  mkv:['matroska','avc','aac'], webm:['webm','vp8','libopus'],
  ts:['mpegts','avc','aac'], m2t:['mpegts','avc','aac'], mts:['mpegts','avc','aac'], m2ts:['mpegts','avc','aac'],
  avi:['avi','mpeg4','libmp3lame'], flv:['flv','avc','aac'], wmv:['asf','wmv2','wmav2'], asf:['asf','wmv2','wmav2'],
  mpg:['mpeg','mpeg2video','mp2'], mpeg:['mpeg','mpeg2video','mp2'],
  '3gp':['3gp','avc','aac'], '3g2':['3g2','avc','aac'], ogv:['ogg','theora','libvorbis'],
};
const encoders = { avc:'libx264', vp8:'libvpx', vp9:'libvpx-vp9', mpeg4:'mpeg4', mjpeg:'mjpeg', flv1:'flv', wmv2:'wmv2', mpeg2video:'mpeg2video', theora:'libtheora' };

export async function convertCompatibility(file, info, s, progress) {
  if (!validRange(s.start,s.end,info.duration)) throw new Error('切り取り範囲が正しくない。');
  const [mux, defaultCodec, audioCodec] = muxers[s.format];
  const enhance=enhancementActive(s);
  const codec = s.codec === 'auto' ? (enhance&&s.format==='webm'?'vp9':defaultCodec) : s.codec;
  if (!availableCodecs(s.format,true).includes(codec)) throw new Error('互換処理ではこのコーデックを利用できない。');
  const compress = s.mode === 'compress';
  const duration = s.end - s.start;
  const rate = compress ? s.bitrate : Math.min(100, Math.max(.1, info.videoMbps));
  const audioRate = s.mute || !info.hasAudio ? 0 : compress ? s.audioBitrate : Math.max(64,Math.min(256,info.audioKbps));
  if (!Number.isFinite(rate) || rate < .1 || rate > 100 || estimatedOutputBytes(duration,rate,audioRate) > COMPAT_OUTPUT_LIMIT) throw new Error('互換処理の推定出力上限は128 MiBである。');
  const args = ['-hide_banner','-ss',String(s.start),'-i',inputPath,'-t',String(duration),'-map','0:'+info.videoIndex];
  const sameCodec=({libmp3lame:'mp3',libopus:'opus',libvorbis:'vorbis'}[audioCodec]||audioCodec)===info.audioCodec;
  const copyAudio=enhance&&mayCopyAudio(s,info)&&sameCodec;
  if (audioRate) {
    args.push('-map','0:'+info.audioIndex,'-c:a',copyAudio?'copy':audioCodec);
    if(!copyAudio)args.push('-b:a',Math.round(audioRate)+'k');
  }
  else args.push('-an');
  const filters=enhancementFilters(info,compress?s:{...s,resolution:0});
  if(filters.length)args.push('-vf',filters.join(','));
  if (compress && s.fps) args.push('-r',String(s.fps));
  args.push('-c:v',encoders[codec],'-b:v',Math.round(rate*1e6).toString(),'-pix_fmt',codec==='mjpeg'?'yuvj420p':'yuv420p');
  if (codec === 'avc') args.push('-preset',enhance?'veryfast':'ultrafast');
  if (codec === 'vp8' || codec === 'vp9') args.push('-deadline','realtime','-cpu-used','5');
  if (codec === 'mpeg2video') args.push('-r','25');
  if (s.format === 'mts' || s.format === 'm2ts') args.push('-mpegts_m2ts_mode','1');
  if (s.strip) args.push('-map_metadata','-1','-map_chapters','-1');
  args.push('-f',mux,'-y',outputPath);
  return withInput(file, core => {
    let last = 0;
    core.setProgress(({time}) => {
      const now = performance.now();
      if (now-last > 100) {
        last = now;
        progress(Math.max(0,Math.min(.99,time/1e6/duration)));
      }
    });
    run(core,'exec',args);
    const stat = core.FS.stat(outputPath);
    if (!stat.size || stat.size > COMPAT_OUTPUT_LIMIT) throw new Error('互換処理の出力が空、または128 MiBを超えた。');
    return { blob: new Blob([core.FS.readFile(outputPath)],{type:FORMATS[s.format].mime}), codec };
  });
}
