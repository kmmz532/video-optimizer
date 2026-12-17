import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'video-optimizer-'));
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ acceptDownloads: true });
  page.on('pageerror', error => console.error(error));
  await page.addInitScript(() => {
    window.workerStarts = 0;
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      constructor(...args) { super(...args); window.workerStarts++; }
      postMessage(data,...args) { if(data.type==='convert') window.convertCalls=(window.convertCalls||0)+1; return super.postMessage(data,...args); }
      set onmessage(handler) {
        super.onmessage = event => {
          if(window.forceOversizeCount>0&&event.data.type==='done'){
            window.forceOversizeCount--;
            const data=event.data;
            event=new MessageEvent('message',{data:{...data,blob:new Blob([data.blob,new Uint8Array(1024**2)],{type:data.mime})}});
          }
          if (window.holdDone && event.data.type === 'done') window.releaseDone = () => handler(event);
          else handler(event);
        };
      }
    };
  });
  page.on('console', async message => {
    if (message.text().startsWith('Video conversion metrics')) console.log(await Promise.all(message.args().map(arg=>arg.jsonValue())));
  });
  await page.goto('http://127.0.0.1:8765/', { waitUntil: 'domcontentloaded' });
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) await new Promise(resolve => navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true}));
  });
  const manifest = await page.evaluate(async () => {
    const manifest = await (await fetch('./manifest.webmanifest')).json();
    for (const icon of manifest.icons) {
      const image = new Image();
      image.src = icon.src;
      await image.decode();
      if (image.naturalWidth + 'x' + image.naturalHeight !== icon.sizes) throw new Error('Invalid icon: '+icon.src);
    }
    const meta = selector => document.querySelector(selector)?.content;
    const canonical = document.querySelector('link[rel="canonical"]').href;
    const icon = document.querySelector('link[rel="icon"][type="image/png"]');
    const expected = new URL(icon.getAttribute('href'),canonical).href;
    if (meta('meta[name="twitter:card"]') !== 'summary' ||
        meta('meta[property="og:image"]') !== expected ||
        meta('meta[name="twitter:image"]') !== expected ||
        meta('meta[property="og:image:width"]') !== '512' ||
        meta('meta[property="og:image:height"]') !== '512' ||
        document.querySelector('meta[property="og:image:alt"],meta[name="twitter:image:alt"]')) throw new Error('Invalid social icon metadata');
    const ogp = new Image();
    ogp.src = icon.href;
    await ogp.decode();
    if (ogp.naturalWidth !== 512 || ogp.naturalHeight !== 512) throw new Error('Invalid social icon');
    return manifest;
  });
  assert.equal(manifest.display,'standalone');
  await page.emulateMedia({colorScheme:'light'});
  await page.locator('#storage-app').click();
  await page.locator('#theme-preference').selectOption('dark');
  assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).colorScheme),'dark');
  assert.equal(await page.evaluate(()=>getComputedStyle(document.body).backgroundColor),'rgb(17, 19, 24)');
  async function checkTooltipTheme(dark) {
    await page.locator('[data-help="help-cache"]').hover();
    const tip = page.locator('#help-cache');
    await tip.waitFor({state:'visible'});
    const colors = await tip.evaluate(el=>{
      const style = getComputedStyle(el);
      return [style.backgroundColor,style.color];
    });
    assert.deepEqual(colors,dark ? ['rgb(41, 44, 53)','rgb(227, 226, 233)'] : ['rgb(255, 255, 255)','rgb(26, 27, 33)']);
    await page.keyboard.press('Escape');
    await tip.waitFor({state:'hidden'});
  }
  await checkTooltipTheme(true);
  await page.locator('#storage-close').click();
  await page.reload();
  assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),'dark');
  await page.locator('#storage-app').click();
  await page.locator('#theme-preference').selectOption('light');
  await page.emulateMedia({colorScheme:'dark'});
  assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).colorScheme),'light');
  await checkTooltipTheme(false);
  await page.locator('#theme-preference').selectOption('auto');
  assert.equal(await page.evaluate(()=>getComputedStyle(document.body).backgroundColor),'rgb(17, 19, 24)');
  await page.emulateMedia({colorScheme:'light'});
  await page.waitForFunction(()=>getComputedStyle(document.body).backgroundColor==='rgb(250, 249, 255)');
  await page.locator('#storage-close').click();
  assert.ok((await page.locator('header').boundingBox()).height<=60);
  assert.equal(await page.evaluate(async()=> (await caches.keys()).some(k=>k.startsWith('video-optimizer:') && k.includes(':compat-'))),false);
  assert.equal(await page.evaluate(async()=>{const name=(await caches.keys()).find(k=>k.includes(':shell-'));const keys=await (await caches.open(name)).keys();return keys.filter(k=>new URL(k.url).pathname==='/' || new URL(k.url).pathname==='/index.html').length;}),1);
  // Empty workspace exposes output controls, but only contextual help is interactive.
  assert.equal(await page.locator('#settings').isVisible(),true);
  assert.equal(await page.locator('#drop').isVisible(),true);
  for (const id of ['format','preset','mute','auto-download','run']) assert.equal(await page.locator('#'+id).isDisabled(),true,id);
  await page.locator('#advanced summary').click();
  assert.equal(await page.locator('#resolution').isVisible(),true);
  assert.equal(await page.locator('#resolution').isDisabled(),true);
  assert.equal(await page.locator('.help-chip').count(),6);
  const chipStyle = await page.locator('[data-help="help-quality"]').evaluate(el=>({
    width:getComputedStyle(el,'::before').width,
    height:getComputedStyle(el,'::before').height,
    color:getComputedStyle(el).color,
    muted:getComputedStyle(document.querySelector('.muted')).color
  }));
  assert.equal(chipStyle.width,'16px');
  assert.equal(chipStyle.height,'16px');
  assert.equal(chipStyle.color,chipStyle.muted);
  await page.locator('[data-help="help-quality"]').hover();
  await page.locator('#help-quality').waitFor({state:'visible'});
  await page.keyboard.press('Escape');
  await page.locator('[data-help="help-estimate"]').hover();
  await page.locator('#help-estimate').waitFor({state:'visible'});
  assert.equal(await page.locator('#help-estimate').evaluate(el=>getComputedStyle(el).fontWeight),'400');
  await page.keyboard.press('Escape');
  await page.locator('#advanced summary').click();
  await page.locator('#file').setInputFiles(process.argv[2]);
  await page.waitForFunction(() => !document.querySelector('#editor').hidden || document.querySelector('#status').classList.contains('error'), null, { timeout: 60000 });
  assert.equal(await page.locator('#editor').isVisible(), true, await page.locator('#status').textContent());
  assert.equal(await page.locator('#format').inputValue(),'webm');
  assert.equal(await page.locator('#preset').inputValue(),'auto');
  assert.equal(await page.locator('#resolution').inputValue(),'0');
  assert.equal(await page.locator('#fps').inputValue(),'0');
  assert.equal(await page.locator('#aa').inputValue(),'light');
  assert.equal(await page.locator('#denoise').inputValue(),'light');
  assert.equal(await page.locator('#sharpen').inputValue(),'off');
  await page.locator('#preset').selectOption('compress-auto');
  assert.equal(await page.locator('#aa').inputValue(),'off');
  assert.ok((await page.locator('#estimate').textContent()).includes('削減'));
  assert.equal(await page.locator('#advanced').evaluate(el=>el.open),false);
  assert.equal(await page.locator('#auto-download').isChecked(),true);
  assert.ok((await page.locator('#run').textContent()).includes('ダウンロード'));
  // Direct handles synchronize numeric fields and cannot cross.
  for (const selector of ['#timeline','#thumbnails','.timeline-shade','#selection','#trim-start','#trim-end']) {
    assert.equal(await page.locator(selector).evaluate(el=>getComputedStyle(el).borderRadius),'0px',selector);
  }
  const timeline = await page.locator('#timeline').boundingBox();
  const selection = await page.locator('#selection').boundingBox();
  assert.ok(Math.abs(selection.x-timeline.x)<1 && Math.abs(selection.width-timeline.width)<1 && Math.abs(selection.height-timeline.height)<1,'full range fills the timeline');
  assert.ok(await page.locator('#selection').evaluate(el=>getComputedStyle(el).boxShadow.includes('inset')),'selection outline is drawn inside the range');
  const left = await page.locator('#trim-start').boundingBox();
  const right = await page.locator('#trim-end').boundingBox();
  await page.mouse.move(left.x+left.width/2,left.y+left.height/2);
  await page.mouse.down();
  await page.mouse.move(left.x+left.width/2+timeline.width*.25,left.y+left.height/2,{steps:5});
  assert.ok(await page.locator('#scrub-preview').isVisible());
  assert.equal(await page.locator('#preview').evaluate(v=>v.currentTime),0,'dragging must not seek the video');
  await page.mouse.up();
  assert.equal(await page.locator('#scrub-preview').isVisible(),false);
  const start = Number(await page.locator('#start').inputValue());
  const duration = Number(await page.locator('#end').inputValue());
  assert.ok(Math.abs(start-duration*.25)<.05);
  await page.mouse.move(right.x+right.width/2,right.y+right.height/2);
  await page.mouse.down();
  await page.mouse.move(right.x+right.width/2-timeline.width*.25,right.y+right.height/2,{steps:5});
  await page.mouse.up();
  assert.ok(Math.abs(Number(await page.locator('#end').inputValue())-duration*.75)<.05);
  await page.locator('#trim-start').focus();
  await page.keyboard.press('Home');
  assert.equal(Number(await page.locator('#start').inputValue()),0);
  await page.locator('#trim-end').focus();
  await page.keyboard.press('End');
  assert.equal(Number(await page.locator('#end').inputValue()),duration);
  await page.locator('#reset-trim').click();
  await page.locator('#preset').selectOption('highest');
  const highest = await page.locator('#estimate').textContent();
  assert.ok(highest.includes('削減'),highest);
  await page.locator('#preset').selectOption('lowest');
  assert.notEqual(await page.locator('#estimate').textContent(),highest);
  await page.locator('#preset').selectOption('compress-auto');
  await page.locator('#auto-download').uncheck();
  await page.locator('#run').click();
  await page.waitForFunction(()=>!document.querySelector('#result').hidden||document.querySelector('#status').classList.contains('error'),null,{timeout:90000});
  assert.ok(await page.locator('#result').isVisible(),await page.locator('#status').textContent());
  const autoPending = page.waitForEvent('download');
  await page.locator('#download').click();
  const autoFile = join(dir,'auto.webm');
  await (await autoPending).saveAs(autoFile);
  const sourceVideo = JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0','-show_streams','-of','json',process.argv[2]],{encoding:'utf8'})).streams[0];
  const autoVideo = JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0','-show_streams','-of','json',autoFile],{encoding:'utf8'})).streams[0];
  assert.equal(autoVideo.width,sourceVideo.width);
  assert.equal(autoVideo.height,sourceVideo.height);
  assert.equal(autoVideo.r_frame_rate,sourceVideo.r_frame_rate);
  const retainedUrl = await page.locator('#download').getAttribute('href');
  const retainedRange = await page.locator('#end').inputValue();
  const emptyPicker = page.waitForEvent('filechooser');
  await page.locator('#clear').click();
  const emptySelection = await emptyPicker;
  assert.equal(await page.locator('#editor').isVisible(),true);
  assert.equal(await page.locator('#drop').isVisible(),false);
  await emptySelection.setFiles([]);
  assert.equal(await page.locator('#editor').isVisible(),true);
  assert.equal(await page.locator('#result').isVisible(),true);
  assert.equal(await page.locator('#download').getAttribute('href'),retainedUrl);
  assert.equal(await page.locator('#end').inputValue(),retainedRange);
  assert.equal(await page.locator('#preset').inputValue(),'compress-auto');
  assert.equal(await page.evaluate(()=>window.workerStarts),1);
  await page.locator('#auto-download').check();
  await page.locator('#preset').selectOption('normal');
  await page.locator('#advanced summary').click();
  assert.equal(await page.locator('#acceleration').inputValue(),'no-preference');
  await page.locator('#format').selectOption('avi');
  assert.equal(await page.locator('#acceleration').isVisible(),false);
  await page.locator('#format').selectOption('webm');
  assert.equal(await page.locator('#acceleration').isVisible(),true);
  await page.locator('#codec').selectOption('vp9');
  await page.locator('#start').fill('0.25');
  await page.locator('#end').fill('1.25');
  await page.locator('#rate-mode').selectOption('size');
  await page.locator('#target-size').fill('0.1');
  assert.ok((await page.locator('#estimate').textContent()).includes('Mbps'));
  await page.locator('#target-size').fill('0.01');
  // A one-second native clip can fit the new 8 kbps floor; a longer clip cannot.
  assert.equal(await page.locator('#run').isDisabled(),false);
  await page.locator('#start').fill('0');
  await page.locator('#end').fill(String(duration));
  assert.equal(await page.locator('#run').isDisabled(),true);
  await page.locator('#start').fill('0.25');
  await page.locator('#end').fill('1.25');
  await page.locator('#rate-mode').selectOption('bitrate');
  await page.locator('#bitrate').fill('0.3');
  const help = page.locator('[data-help="help-estimate"]');
  const tip = page.locator('#help-estimate');
  await help.hover();
  await tip.waitFor({state:'visible'});
  const triggerBox = await help.boundingBox(), tipBox = await tip.boundingBox();
  const expectedLeft = Math.max(8, Math.min(triggerBox.x + triggerBox.width/2 - tipBox.width/2, await page.evaluate(() => document.documentElement.clientWidth) - tipBox.width - 8));
  assert.ok(Math.abs(tipBox.x - expectedLeft) < 2);
  await page.locator('#bitrate').hover();
  await tip.waitFor({state:'hidden'});
  await help.click();
  await tip.waitFor({state:'visible'});
  await page.keyboard.press('Escape');
  await tip.waitFor({state:'hidden'});
  await help.focus();
  await page.keyboard.press('Enter');
  await tip.waitFor({state:'visible'});
  await page.keyboard.press('Escape');
  await tip.waitFor({state:'hidden'});
  await page.locator('#auto-download').uncheck();
  await page.evaluate(()=>{window.holdDone=true;});
  const pending = page.waitForEvent('download',{timeout:90000});
  await page.locator('#run').click();
  await page.locator('#progress-box').waitFor({state:'visible'});
  assert.equal(await page.locator('#auto-download').isEnabled(),true);
  assert.equal(await page.locator('#format').isDisabled(),true);
  assert.equal(await page.locator('#trim-start').isDisabled(),true);
  assert.equal(await page.locator('#trim-end').isDisabled(),true);
  await page.locator('#auto-download').check();
  await page.waitForFunction(()=>typeof window.releaseDone==='function');
  await page.evaluate(()=>{window.holdDone=false;window.releaseDone();window.releaseDone=null;});
  await page.waitForFunction(() => !document.querySelector('#result').hidden || document.querySelector('#status').classList.contains('error'), null, { timeout: 90000 });
  assert.equal(await page.locator('#result').isVisible(), true, await page.locator('#status').textContent());
  assert.ok(await page.locator('#settings #result').isVisible());
  for (const id of ['preview','output-preview']) assert.equal(await page.locator('#'+id).evaluate(el=>getComputedStyle(el).borderRadius),'0px');
  const download = await pending;
  const path = join(dir, 'output.webm');
  await download.saveAs(path);
  const probe = JSON.parse(execFileSync('ffprobe', ['-v','error','-show_streams','-show_format','-of','json',path], { encoding: 'utf8' }));
  assert.ok(Math.abs(Number(probe.format.duration) - 1) < .2, probe.format.duration);
  assert.ok(probe.streams.some(t => t.codec_type === 'video' && t.codec_name === 'vp9' && t.width === 320 && t.height === 240));
  assert.ok(probe.streams.some(t => t.codec_type === 'audio' && t.codec_name === 'opus'));
  assert.equal(await page.evaluate(()=>window.workerStarts),1,'inspection and first conversion reuse the worker');
  assert.equal(await page.locator('#estimate-label').textContent(),'処理後の容量');
  assert.ok(!(await page.locator('#estimate').textContent()).includes('約'));
  const calls = await page.evaluate(()=>window.convertCalls);
  assert.equal(await page.locator('#run').isVisible(),false,'only the result download remains');
  const repeated = page.waitForEvent('download',{timeout:30000});
  await page.locator('#download').click();
  await repeated;
  assert.equal(await page.evaluate(()=>window.convertCalls),calls,'same settings must reuse the existing output');
  await page.locator('#auto-download').uncheck();
  assert.ok(!(await page.locator('#run').textContent()).includes('ダウンロード'));
  await page.locator('#auto-download').check();
  let manualDownloads = 0;
  const countDownloads = () => manualDownloads++;
  page.on('download', countDownloads);
  await page.locator('#mode').selectOption('trim');
  assert.equal(await page.locator('#run').isVisible(),true,'changed settings restore the processing action');
  assert.equal(await page.locator('#estimate-label').textContent(),'推定容量');
  assert.equal(await page.locator('#result-heading').textContent(),'前回の処理結果');
  await page.locator('#reset-trim').click();
  await page.locator('#mute').check();
  await page.evaluate(()=>{window.holdDone=true;window.downloadClicks=0;document.querySelector('#download').addEventListener('click',()=>window.downloadClicks++);});
  await page.locator('#run').click();
  await page.locator('#progress-box').waitFor({state:'visible'});
  await page.locator('#auto-download').uncheck();
  await page.waitForFunction(()=>typeof window.releaseDone==='function');
  await page.evaluate(()=>{window.holdDone=false;window.releaseDone();window.releaseDone=null;});
  await page.waitForFunction(() => !document.querySelector('#result').hidden || document.querySelector('#status').classList.contains('error'), null, { timeout: 90000 });
  assert.equal(await page.locator('#result').isVisible(), true, await page.locator('#status').textContent());
  assert.equal(manualDownloads,0,'disabled auto-download must not initiate a download');
  assert.equal(await page.evaluate(()=>window.downloadClicks),0,'latest disabled state must suppress automatic link activation');
  page.off('download',countDownloads);
  const next = page.waitForEvent('download');
  await page.locator('#download').click();
  const muted = join(dir, 'muted.webm');
  await (await next).saveAs(muted);
  const tracks = JSON.parse(execFileSync('ffprobe', ['-v','error','-show_streams','-of','json',muted], {encoding:'utf8'})).streams;
  assert.ok(tracks.some(t => t.codec_type === 'video'));
  assert.ok(!tracks.some(t => t.codec_type === 'audio'));
  assert.equal(await page.evaluate(()=>window.workerStarts),1,'repeat conversion reuses the input worker');
  await page.locator('#mode').selectOption('compress');
  await page.locator('#codec').selectOption('fast');
  await page.locator('#run').click();
  await page.waitForFunction(() => !document.querySelector('#result').hidden || document.querySelector('#status').classList.contains('error'), null, {timeout:90000});
  assert.equal(await page.locator('#result').isVisible(),true,await page.locator('#status').textContent());
  const fastDownload = page.waitForEvent('download');
  await page.locator('#download').click();
  const fast = join(dir,'fast.webm');
  await (await fastDownload).saveAs(fast);
  assert.equal(JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0','-show_entries','stream=codec_name','-of','json',fast],{encoding:'utf8'})).streams[0].codec_name,'vp8');
  assert.equal(await page.evaluate(()=>window.workerStarts),1);
  await page.locator('#format').selectOption('mkv');
  await page.locator('#codec').selectOption('vp8');
  await page.locator('#run').click();
  await page.waitForFunction(() => !document.querySelector('#result').hidden || document.querySelector('#status').classList.contains('error'), null, {timeout:90000});
  assert.equal(await page.locator('#result').isVisible(),true,await page.locator('#status').textContent());
  const mkvDownload = page.waitForEvent('download');
  await page.locator('#download').click();
  const mkv = join(dir,'output.mkv');
  await (await mkvDownload).saveAs(mkv);
  assert.ok(JSON.parse(execFileSync('ffprobe',['-v','error','-show_format','-of','json',mkv],{encoding:'utf8'})).format.format_name.includes('matroska'));
  // Hold a real completion, cancel, then deliver the stale callback. No result may reappear.
  await page.locator('#format').selectOption('webm');
  await page.evaluate(()=>{window.holdDone=true;});
  await page.locator('#run').click();
  await page.waitForFunction(()=>typeof window.releaseDone==='function');
  await page.locator('#cancel').click();
  await page.evaluate(()=>{window.holdDone=false;window.releaseDone();window.releaseDone=null;});
  assert.equal(await page.locator('#result').isVisible(),false);
  assert.equal(await page.locator('#run').isEnabled(),true);
  const nextPicker = page.waitForEvent('filechooser');
  await page.locator('#clear').click();
  await (await nextPicker).setFiles(process.argv[2]);
  await page.locator('#editor').waitFor({state:'visible',timeout:60000});
  assert.equal(await page.locator('#preset').inputValue(),'auto');
  assert.equal(await page.locator('#start').inputValue(),'0');
  assert.equal(await page.locator('#result').isVisible(),false);
  // Simulate encoder overshoot, then exercise a real lower-rate retry.
  await page.locator('#preset').selectOption('compress-auto');
  await page.locator('#auto-download').uncheck();
  const beforeRetry=await page.evaluate(()=>window.convertCalls||0);
  await page.evaluate(()=>{window.forceOversizeCount=1;});
  await page.locator('#run').click();
  await page.locator('#result').waitFor({state:'visible',timeout:90000});
  assert.equal(await page.evaluate(()=>window.convertCalls),beforeRetry+2);
  assert.ok(await page.locator('#retry-note').isVisible());
  // Repeated overshoot must not initiate an automatic download.
  await page.locator('#preset').selectOption('high');
  await page.locator('#auto-download').check();
  await page.evaluate(()=>{window.forceOversizeCount=2;window.oversizeDownloads=0;document.querySelector('#download').addEventListener('click',()=>window.oversizeDownloads++);});
  await page.locator('#run').click();
  await page.waitForFunction(()=>document.querySelector('#result-heading').textContent==='処理結果'&&!document.querySelector('#result').hidden,null,{timeout:90000});
  assert.ok(await page.locator('#no-saving-note').isVisible());
  assert.equal(await page.evaluate(()=>window.oversizeDownloads),0);
  await page.context().setOffline(true);
  await page.reload({waitUntil:'domcontentloaded'});
  await page.locator('#file').setInputFiles(process.argv[2]);
  await page.waitForFunction(() => !document.querySelector('#editor').hidden || document.querySelector('#status').classList.contains('error'), null, { timeout: 60000 });
  assert.equal(await page.locator('#editor').isVisible(),true,await page.locator('#status').textContent());
  await page.locator('#preset').selectOption('compress-auto');
  await page.locator('#advanced summary').click();
  await page.locator('#format').selectOption('webm');
  await page.locator('#codec').selectOption('vp9');
  await page.locator('#rate-mode').selectOption('size');
  await page.locator('#target-size').fill('0.2');
  await page.locator('#auto-download').uncheck();
  await page.locator('#run').click();
  await page.waitForFunction(() => !document.querySelector('#result').hidden || document.querySelector('#status').classList.contains('error'), null, {timeout:90000});
  assert.equal(await page.locator('#result').isVisible(),true,await page.locator('#status').textContent());
  assert.ok(await page.locator('#target-result').isVisible());
  const offlineDownload = page.waitForEvent('download',{timeout:90000});
  await page.locator('#download').click();
  await offlineDownload;
  console.log('Browser conversion, trimming, download, audio removal, PWA icons and offline target-size conversion passed.');
} finally {
  await browser.close();
  rmSync(dir, { recursive: true, force: true });
}
