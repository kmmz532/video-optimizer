// Compare baseline and candidate within one browser/device. Never ship this lab code.
import {chromium} from 'playwright';
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdirSync,readFileSync,statSync,writeFileSync} from 'node:fs';
import {basename,join} from 'node:path';
import assert from 'node:assert/strict';
import {sourceQuality,automaticRates,assessConversion,defaultFormat,minimumVideoRate} from '../assets/settings.js';
import {sampleComplexity,candidateFactor} from './quality-analysis.mjs';

const [outDir,...sources]=process.argv.slice(2);
if(!outDir||!sources.length) throw Error('Usage: node tests/quality-benchmark.mjs OUTPUT_DIR SOURCE...');
mkdirSync(outDir,{recursive:true});
const rows=[];
const browser=await chromium.launch({headless:true});
function probe(file){
  return JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-show_format','-show_packets','-show_entries','stream=index,codec_name,codec_type,width,height,avg_frame_rate:format=duration:packet=stream_index,size','-of','json',file],{encoding:'utf8',maxBuffer:16*1024**2}));
}
function tracks(p){
  return p.streams.map(s=>({...s,bytes:p.packets.filter(x=>x.stream_index===s.index).reduce((sum,x)=>sum+Number(x.size),0),packets:p.packets.filter(x=>x.stream_index===s.index).length}));
}
function score(source,output,metric){
  const result=spawnSync('ffmpeg',['-v','info','-i',source,'-i',output,'-lavfi',`[0:v]setpts=PTS-STARTPTS[ref];[1:v]setpts=PTS-STARTPTS[dist];[ref][dist]${metric}`,'-an','-f','null','-'],{encoding:'utf8',maxBuffer:8*1024**2});
  const pattern=metric==='ssim'?/All:([\d.]+)/g:/average:([\d.]+|inf)/g;
  const value=[...(result.stderr||'').matchAll(pattern)].at(-1)?.[1];
  return result.status===0&&value?value==='inf'?'inf':Number(value):null;
}
try {
  const page=await browser.newPage({acceptDownloads:true});
  await page.goto('http://127.0.0.1:8765/');
  for(const source of sources){
    const input=probe(source),sourceTracks=tracks(input),ref=sourceTracks.find(s=>s.codec_type==='video');
    const seconds=Number(input.format.duration),inputBytes=statSync(source).size,format=defaultFormat(basename(source));
    let features=null;
    try{features=sampleComplexity(source,seconds);}catch(error){console.warn('Sample unavailable:',basename(source),error.message);}
    // Input fixture is small and synthetic; no user media or test code enters the app shell.
    await page.evaluate(({name,base64})=>{
      window.labWorker?.terminate();
      window.labWorker=new Worker('./assets/media-worker.js',{type:'module'});
      window.labFile=new File([Uint8Array.from(atob(base64),c=>c.charCodeAt(0))],name);
      window.labRequest=(data)=>new Promise((resolve,reject)=>{
        const worker=window.labWorker;
        const timer=setTimeout(()=>{worker.terminate();reject(Error('Worker timeout'));},90000);
        worker.onerror=e=>{clearTimeout(timer);reject(Error(e.message));};
        worker.onmessage=({data:message})=>{
          if(message.type==='progress')return;
          clearTimeout(timer);
          if(message.type==='done'){
            if(window.labUrl)URL.revokeObjectURL(window.labUrl);
            window.labUrl=URL.createObjectURL(message.blob);
            resolve({type:'done',metrics:message.metrics,bytes:message.blob.size});
          }else resolve(message);
        };
        worker.postMessage({...data,file:window.labFile});
      });
    },{name:basename(source),base64:readFileSync(source).toString('base64')});
    const metadata=await page.evaluate(()=>window.labRequest({type:'inspect'}));
    assert.equal(metadata.type,'metadata',metadata.message);
    const info=metadata.info,preset=sourceQuality(info,inputBytes);
    const candidate=candidateFactor(features);
    for(const [variant,multiplier] of [['baseline',1],['content-candidate',candidate],['rate-80pct',.8]]){
      const rates=automaticRates(info,inputBytes,0,0,preset.factor*multiplier,preset.audioBitrate,minimumVideoRate(info,format));
      const s={start:0,end:info.duration,mode:'compress',format,codec:'auto',acceleration:'no-preference',resolution:0,fps:0,...rates,mute:false,strip:true,rateMode:'auto'};
      const assessment=assessConversion(s,info,inputBytes);
      const row={source:basename(source),variant,format,features,rateFactor:preset.factor*multiplier,inputBytes,inputVideoBytes:ref.bytes,sourceTracks,estimatedBytes:assessment.bytes,videoMbps:rates.bitrate,audioKbps:rates.audioBitrate};
      if(!assessment.valid){rows.push({...row,skipped:'infeasible bitrate budget'});continue;}
      const start=performance.now();
      const result=await page.evaluate(settings=>window.labRequest({type:'convert',settings}),s);
      const totalMs=performance.now()-start;
      if(result.type!=='done'){
        rows.push({...row,error:result.message});
        // MP4 browser support varies; retain the diagnostic without substituting codecs silently.
        if(format==='webm'&&variant==='baseline')throw Error(result.message);
        continue;
      }
      const download=page.waitForEvent('download',{timeout:30000});
      const name=basename(source)+'-'+variant+'.'+format;
      await page.evaluate(name=>{
        const a=document.createElement('a');a.href=window.labUrl;a.download=name;a.click();
      },name);
      const output=join(outDir,name);
      await (await download).saveAs(output);
      const p=probe(output),outputTracks=tracks(p),v=outputTracks.find(s=>s.codec_type==='video');
      assert.equal(v.width,ref.width);
      assert.equal(v.height,ref.height);
      assert.equal(outputTracks.some(s=>s.codec_type==='audio'),sourceTracks.some(s=>s.codec_type==='audio'));
      assert.ok(Math.abs(Number(p.format.duration)-seconds)<.25);
      assert.ok(Math.abs(v.packets-ref.packets)<=1,'native frame count changed');
      const bytes=statSync(output).size;
      rows.push({...row,outputBytes:bytes,outputTracks,videoCodec:v.codec_name,audioBytes:outputTracks.find(s=>s.codec_type==='audio')?.bytes??0,reductionPct:100*(1-bytes/inputBytes),estimateErrorPct:100*(bytes-assessment.bytes)/assessment.bytes,ssim:score(source,output,'ssim'),psnr:score(source,output,'psnr'),encodeMs:result.metrics.encodeMs,initMs:result.metrics.initMs,totalMs,audioCopyEligible:result.metrics.audioCopyEligible});
    }
  }
}finally{
  writeFileSync(join(outDir,'quality-report.json'),JSON.stringify({browser:browser.version(),platform:process.platform,arch:process.arch,rows},null,2));
  console.table(rows.map(({source,variant,videoCodec,outputBytes,audioBytes,reductionPct,ssim,psnr,encodeMs,skipped,error})=>({source,variant,videoCodec,outputBytes,audioBytes,reductionPct,ssim,psnr,encodeMs,skipped,error})));
  await browser.close();
}
