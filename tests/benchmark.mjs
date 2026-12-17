// Diagnostic benchmark, never part of the installed application.
import { chromium } from 'playwright';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, statSync } from 'node:fs';
import { join, basename } from 'node:path';
import assert from 'node:assert/strict';

const [outDir, ...sources] = process.argv.slice(2);
if (!outDir || !sources.length) throw new Error('Usage: node tests/benchmark.mjs OUTPUT_DIR SOURCE...');
mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({ headless: true });
const rows = [];
function probe(file) {
  return JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-show_format','-of','json',file],{encoding:'utf8'}));
}
function ssim(source, output) {
  const result = spawnSync('ffmpeg',['-v','info','-i',source,'-i',output,'-lavfi','[0:v]setpts=PTS-STARTPTS[ref];[1:v]setpts=PTS-STARTPTS[dist];[ref][dist]ssim','-an','-f','null','-'],{encoding:'utf8'});
  const values = [...(result.stderr || '').matchAll(/All:([\d.]+)/g)];
  return result.status === 0 && values.length ? Number(values.at(-1)[1]) : null;
}
try {
  const page = await browser.newPage({acceptDownloads:true});
  await page.addInitScript(()=>{
    const info = console.info.bind(console);
    console.info = (...args)=>{
      if(args[0]==='Video conversion metrics') window.lastBenchmarkMetric=args[1];
      info(...args);
    };
  });
  await page.goto('http://127.0.0.1:8765/');
  await page.evaluate(async()=>{
    await navigator.serviceWorker.ready;
    if(!navigator.serviceWorker.controller) await new Promise(resolve=>navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true}));
  });
  for (const source of sources) {
    const coldStart = Date.now();
    await page.locator('#file').setInputFiles(source);
    await page.locator('#editor').waitFor({state:'visible',timeout:90000});
    const inspectMs=Date.now()-coldStart;
    await page.locator('#preset').selectOption('compress-auto');
    await page.locator('#auto-download').uncheck();
    if (!await page.locator('#advanced').evaluate(el=>el.open)) await page.locator('#advanced summary').click();
    await page.locator('#format').selectOption('webm');
    await page.locator('#rate-mode').selectOption('bitrate');
    await page.locator('#resolution').selectOption('0');
    await page.locator('#fps').selectOption('0');
    await page.locator('#bitrate').fill('0.5');
    const inputProbe=probe(source);
    const reference=inputProbe.streams.find(s=>s.codec_type==='video');
    const seconds=Number(inputProbe.format.duration);
    const cases=[['vp8','no-preference'],['vp9','no-preference'],['vp8','prefer-hardware'],['vp8','prefer-software']];
    for(const [codec,acceleration] of cases){
      for(let run=1;run<=2;run++){
        // Force a different output before each repeated identical-settings run.
        // The application otherwise correctly reuses the last result.
        await page.evaluate(()=>{window.lastBenchmarkMetric=null;});
        await page.locator('#acceleration').selectOption('no-preference');
        await page.locator('#format').selectOption('mkv');
        await page.locator('#codec').selectOption('vp8');
        await page.locator('#run').click();
        await page.waitForFunction(()=>!document.querySelector('#result').hidden||document.querySelector('#status').classList.contains('error'),null,{timeout:90000});
        assert.ok(await page.locator('#result').isVisible(),await page.locator('#status').textContent());
        await page.locator('#format').selectOption('webm');
        await page.locator('#codec').selectOption(codec);
        await page.locator('#acceleration').selectOption(acceleration);
        await page.evaluate(()=>{window.lastBenchmarkMetric=null;});
        await page.locator('#run').click();
        await page.waitForFunction(()=>!document.querySelector('#result').hidden||document.querySelector('#status').classList.contains('error'),null,{timeout:90000});
        if(!await page.locator('#result').isVisible()){
          const error=await page.locator('#status').textContent();
          rows.push({source:basename(source),codec,acceleration,run,error});
          if(acceleration==='no-preference') throw new Error(error);
          break;
        }
        const metrics=await page.evaluate(()=>window.lastBenchmarkMetric);
        assert.ok(metrics,'Missing benchmark metrics');
        const pending=page.waitForEvent('download',{timeout:30000});
        await page.locator('#download').click();
        const file=join(outDir,basename(source)+'-'+codec+'-'+acceleration+'-'+run+'.webm');
        await (await pending).saveAs(file);
        const actual=probe(file);
        const video=actual.streams.find(s=>s.codec_type==='video');
        assert.equal(video.codec_name,codec);
        assert.equal(video.width,reference.width);
        assert.equal(video.height,reference.height);
        assert.equal(actual.streams.some(s=>s.codec_type==='audio'),inputProbe.streams.some(s=>s.codec_type==='audio'));
        assert.ok(Math.abs(Number(actual.format.duration)-seconds)<.2);
        const bytes=statSync(file).size;
        rows.push({source:basename(source),codec,acceleration,run,inspectMs,inputBytes:statSync(source).size,outputBytes:bytes,estimatedBytes:metrics.estimatedBytes,estimateErrorPct:100*(bytes-metrics.estimatedBytes)/metrics.estimatedBytes,initMs:metrics.initMs,encodeMs:metrics.encodeMs,totalMs:metrics.totalMs,realtimeFactor:seconds/(metrics.encodeMs/1000),ssim:ssim(source,file),reused:metrics.reused});
      }
    }
  }
} finally {
  writeFileSync(join(outDir,'report.json'),JSON.stringify({browser:browser.version(),platform:process.platform,arch:process.arch,rows},null,2));
  console.table(rows.map(({source,codec,acceleration,run,encodeMs,outputBytes,ssim,error})=>({source,codec,acceleration,run,encodeMs,outputBytes,ssim,error})));
  await browser.close();
}
