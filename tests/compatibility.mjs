import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const browser = await chromium.launch();
const dir = mkdtempSync(join(tmpdir(),'compat-'));
try {
  const page = await browser.newPage({acceptDownloads:true});
  await page.goto('http://127.0.0.1:8765/');
  await page.evaluate(async()=>{await navigator.serviceWorker.ready;if(!navigator.serviceWorker.controller) await new Promise(resolve=>navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true}));});
  await page.locator('#storage-app').click();
  await page.waitForFunction(()=>!document.querySelector('#cache-compat').disabled);
  assert.equal(await page.locator('#cache-compat').isChecked(),false);
  assert.equal(await page.locator('#compat-usage').textContent(),'保存済み（概算）: 0 B / 30.85 MiB');
  // Cancel a pending real download request deterministically, then retry normally.
  await page.evaluate(()=>{
    const original=window.fetch;
    window.fetch=(url,options)=>String(url).endsWith('/ffmpeg-core.js') ? new Promise((resolve,reject)=>{
      if(options.signal.aborted) reject(options.signal.reason);
      else options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true});
    }) : original(url,options);
    window.restoreFetch=()=>{window.fetch=original;};
  });
  await page.locator('#cache-compat').check();
  await page.locator('#compat-progress-box').waitFor({state:'visible'});
  await page.locator('#compat-cancel').click();
  await page.waitForFunction(()=>!document.querySelector('#cache-compat').disabled);
  assert.equal(await page.locator('#cache-compat').isChecked(),false);
  assert.equal(await page.locator('#compat-usage').textContent(),'保存済み（概算）: 0 B / 30.85 MiB');
  await page.evaluate(()=>window.restoreFetch());
  await page.locator('#cache-compat').check();
  await page.waitForFunction(()=>!document.querySelector('#cache-compat').disabled,null,{timeout:120000});
  assert.equal(await page.locator('#compat-usage').textContent(),'保存済み（概算）: 30.85 MiB / 30.85 MiB');
  assert.ok(await page.locator('#cache-compat').isChecked());
  await page.locator('#storage-close').click();
  await page.context().setOffline(true);
  await page.locator('#file').setInputFiles(process.argv[2]);
  await page.waitForFunction(()=>!document.querySelector('#editor').hidden || document.querySelector('#status').classList.contains('error'),null,{timeout:120000});
  assert.ok(await page.locator('#editor').isVisible(),await page.locator('#status').textContent());
  assert.equal(await page.locator('#format').inputValue(),'avi');
  assert.equal(await page.locator('#aa').inputValue(),'off');
  assert.equal(await page.locator('#denoise').inputValue(),'light');
  await page.locator('#preset').selectOption('compress-auto');
  await page.locator('#auto-download').uncheck();
  for (const [format,expected] of [['avi','avi'],['mp4','mp4'],['flv','flv'],['wmv','asf']]) {
    await page.locator('#format').selectOption(format);
    await page.locator('#run').click();
    await page.waitForFunction(()=>!document.querySelector('#result').hidden || document.querySelector('#status').classList.contains('error'),null,{timeout:120000});
    assert.ok(await page.locator('#result').isVisible(),await page.locator('#status').textContent());
    const pending = page.waitForEvent('download');
    await page.locator('#download').click();
    const path = join(dir,'output.'+format);
    await (await pending).saveAs(path);
    const p = JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-show_format','-of','json',path],{encoding:'utf8'}));
    assert.ok(p.format.format_name.includes(expected),p.format.format_name);
    assert.ok(p.streams.some(s=>s.codec_type==='video'));
    assert.ok(p.streams.some(s=>s.codec_type==='audio'));
  }
  // Apply the actual filters while offline, using the already saved WASM.
  await page.locator('#format').selectOption('mp4');
  await page.locator('#enhance-row summary').click();
  await page.locator('#denoise').selectOption('light');
  await page.locator('#sharpen').selectOption('light');
  await page.locator('#color').selectOption('bright');
  await page.locator('#upscale').selectOption('2');
  await page.locator('#run').click();
  await page.waitForFunction(()=>!document.querySelector('#result').hidden || document.querySelector('#status').classList.contains('error'),null,{timeout:120000});
  assert.ok(await page.locator('#result').isVisible(),await page.locator('#status').textContent());
  const restoredPending=page.waitForEvent('download');
  await page.locator('#download').click();
  const restored=join(dir,'restored.mp4');
  await (await restoredPending).saveAs(restored);
  const inputVideo=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0','-show_streams','-of','json',process.argv[2]],{encoding:'utf8'})).streams[0];
  const restoredTracks=JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-of','json',restored],{encoding:'utf8'})).streams;
  const restoredVideo=restoredTracks.find(s=>s.codec_type==='video');
  assert.equal(restoredVideo.width,inputVideo.width*2);
  assert.equal(restoredVideo.height,inputVideo.height*2);
  assert.ok(restoredTracks.some(s=>s.codec_type==='audio'));
  // Native metadata followed by WASM conversion exercises the cross-engine path.
  if(process.argv[3]){
    await page.context().setOffline(false);
    await page.locator('#file').setInputFiles(process.argv[3]);
    await page.waitForFunction(()=>!document.querySelector('#editor').hidden || document.querySelector('#status').classList.contains('error'),null,{timeout:120000});
    assert.ok(await page.locator('#editor').isVisible(),await page.locator('#status').textContent());
    assert.equal(await page.locator('#format').inputValue(),'webm');
    await page.locator('#preset').selectOption('compress-auto');
    await page.locator('#format').selectOption('mp4');
    if(!await page.locator('#enhance-row').evaluate(el=>el.open))await page.locator('#enhance-row summary').click();
    await page.locator('#denoise').selectOption('light');
    await page.locator('#enhance-engine').selectOption('wasm');
    await page.context().setOffline(true);
    await page.locator('#run').click();
    await page.waitForFunction(()=>!document.querySelector('#result').hidden || document.querySelector('#status').classList.contains('error'),null,{timeout:120000});
    assert.ok(await page.locator('#result').isVisible(),await page.locator('#status').textContent());
    const pending=page.waitForEvent('download');
    await page.locator('#download').click();
    const cross=join(dir,'cross-engine.mp4');
    await (await pending).saveAs(cross);
    const p=JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-show_format','-of','json',cross],{encoding:'utf8'}));
    assert.ok(p.streams.some(s=>s.codec_type==='video'));
    assert.ok(p.streams.some(s=>s.codec_type==='audio'));
    assert.ok(Math.abs(Number(p.format.duration)-2)<.2);
  }
  const cacheName = await page.evaluate(async()=> (await caches.keys()).find(k=>k.startsWith('video-optimizer:') && k.includes(':compat-')));
  assert.ok(cacheName);
  assert.ok(await page.evaluate(async name=>(await (await caches.open(name)).keys()).some(req=>req.url.endsWith('.wasm')),cacheName));
  await page.locator('#storage-app').click();
  await page.waitForFunction(()=>!document.querySelector('#cache-compat').disabled && document.querySelector('#compat-usage').textContent==='保存済み（概算）: 30.85 MiB / 30.85 MiB');
  assert.equal(await page.locator('#compat-usage').textContent(),'保存済み（概算）: 30.85 MiB / 30.85 MiB');
  await page.locator('#cache-compat').uncheck();
  await page.waitForFunction(()=>!document.querySelector('#cache-compat').disabled);
  assert.equal(await page.evaluate(name=>caches.has(name),cacheName),false);
  assert.equal(await page.locator('#compat-usage').textContent(),'保存済み（概算）: 0 B / 30.85 MiB');
  await page.locator('#storage-close').click();
} finally {
  await browser.close();
  rmSync(dir,{recursive:true,force:true});
}
