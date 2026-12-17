import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const dir=mkdtempSync(join(tmpdir(),'restoration-'));
const browser=await chromium.launch({headless:true,args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try {
  const page=await browser.newPage({acceptDownloads:true});
  await page.goto('http://127.0.0.1:8765/');
  // Verify the real shader, including orientation and color correction.
  const pixels=await page.evaluate(async()=>{
    const {createEnhancer}=await import('./assets/gpu-enhance.js');
    const e=createEnhancer(16,16,{denoise:'off',sharpen:'off',color:'bright',upscale:2});
    const source=new OffscreenCanvas(8,8),ctx=source.getContext('2d');
    ctx.fillStyle='rgb(80,0,0)';ctx.fillRect(0,0,8,4);
    ctx.fillStyle='rgb(0,0,80)';ctx.fillRect(0,4,8,4);
    try{
      const frame={displayWidth:8,displayHeight:8,draw:(target,...args)=>target.drawImage(source,...args)};
      const canvas=e.process(frame);
      // Reuse the texture on another frame.
      e.process(frame);
      const out=new OffscreenCanvas(16,16),read=out.getContext('2d');
      read.drawImage(canvas,0,0);
      return [Array.from(read.getImageData(8,2,1,1).data),Array.from(read.getImageData(8,13,1,1).data)];
    }finally{e.dispose();}
  });
  assert.ok(pixels[0][0]>80 && pixels[0][0]>pixels[0][2],JSON.stringify(pixels));
  assert.ok(pixels[1][2]>80 && pixels[1][2]>pixels[1][0],JSON.stringify(pixels));
  const aa=await page.evaluate(async()=>{
    const {createEnhancer}=await import('./assets/gpu-enhance.js');
    const source=new OffscreenCanvas(32,32),ctx=source.getContext('2d');
    ctx.fillStyle='black';ctx.fillRect(0,0,32,32);
    ctx.fillStyle='white';
    for(let y=0;y<32;y++)ctx.fillRect(0,y,Math.floor(y/3)*3,1);
    const frame={displayWidth:32,displayHeight:32,draw:(target,...args)=>target.drawImage(source,...args)};
    return ['off','strong'].map(aa=>{
      const e=createEnhancer(32,32,{aa,denoise:'off',sharpen:'off',color:'off',upscale:1});
      try{
        const out=new OffscreenCanvas(32,32),read=out.getContext('2d');
        read.drawImage(e.process(frame),0,0);
        const data=read.getImageData(0,0,32,32).data;
        return {mixed:Array.from(data).filter((v,i)=>i%4===0&&v>5&&v<250).length,flat:data[(30*32+2)*4]};
      }finally{e.dispose();}
    });
  });
  assert.ok(aa[1].mixed>aa[0].mixed,JSON.stringify(aa));
  assert.equal(aa[1].flat,255);
  await page.locator('#file').setInputFiles(process.argv[2]);
  await page.waitForFunction(()=>!document.querySelector('#editor').hidden||document.querySelector('#status').classList.contains('error'),null,{timeout:60000});
  assert.ok(await page.locator('#editor').isVisible(),await page.locator('#status').textContent());
  await page.locator('#auto-download').uncheck();
  assert.equal(await page.locator('#aa').inputValue(),'light');
  assert.equal(await page.locator('#denoise').inputValue(),'light');
  assert.equal(await page.locator('#upscale').inputValue(),'1');
  await page.locator('#enhance-row summary').click();
  await page.locator('#aa').selectOption('strong');
  assert.equal(await page.locator('#preset').inputValue(),'custom');
  await page.locator('#denoise').selectOption('light');
  await page.locator('#sharpen').selectOption('light');
  await page.locator('#color').selectOption('bright');
  await page.locator('#upscale').selectOption('2');
  assert.equal(await page.locator('#enhance-engine').inputValue(),'auto');
  const start=performance.now();
  await page.locator('#run').click();
  await page.waitForFunction(()=>!document.querySelector('#result').hidden||document.querySelector('#status').classList.contains('error'),null,{timeout:120000});
  assert.ok(await page.locator('#result').isVisible(),await page.locator('#status').textContent());
  assert.equal(await page.locator('#engine-result').textContent(),'WebGL / WebCodecs');
  const pending=page.waitForEvent('download');
  await page.locator('#download').click();
  const output=join(dir,'restored.webm');
  await (await pending).saveAs(output);
  const probe=path=>JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-show_format','-of','json',path],{encoding:'utf8'}));
  const input=probe(process.argv[2]),result=probe(output);
  const v=input.streams.find(s=>s.codec_type==='video'),w=result.streams.find(s=>s.codec_type==='video');
  assert.equal(w.width,v.width*2);assert.equal(w.height,v.height*2);
  const audio=result.streams.find(s=>s.codec_type==='audio'),original=input.streams.find(s=>s.codec_type==='audio');
  assert.equal(audio.codec_name,original.codec_name);
  assert.equal(audio.channels,original.channels);
  const hashes=path=>JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','a:0','-show_packets','-show_data_hash','sha256','-show_entries','packet=data_hash','-of','json',path],{encoding:'utf8'})).packets.map(p=>p.data_hash);
  const srcHashes=hashes(process.argv[2]),outHashes=hashes(output);
  const originalHashes=new Set(srcHashes);
  assert.ok(outHashes.filter(h=>originalHashes.has(h)).length>=srcHashes.length-2,'audio payloads: '+outHashes.filter(h=>originalHashes.has(h)).length+'/'+srcHashes.length);
  assert.ok(Math.abs(Number(result.format.duration)-Number(input.format.duration))<.2);
  console.log('WebGL restoration passed (software GL CI, not a GPU performance benchmark):',Math.round(performance.now()-start),'ms');
}finally{await browser.close();rmSync(dir,{recursive:true,force:true});}
