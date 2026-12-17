const install = document.getElementById('install-app');
const update = document.getElementById('update-app');
let promptEvent;
const settingsDialog = document.getElementById('storage-dialog');
const settingsButton = document.getElementById('storage-app');
const settingsClose = document.getElementById('storage-close');
settingsButton.addEventListener('click',()=>{if(!settingsDialog.open)settingsDialog.showModal();});
settingsClose.addEventListener('click',()=>{if(!settingsClose.disabled)settingsDialog.close();});
window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  promptEvent = event;
  install.hidden = false;
});
install.addEventListener('click', async () => {
  if (!promptEvent) return;
  const event = promptEvent;
  promptEvent = null;
  install.hidden = true;
  await event.prompt();
});
window.addEventListener('appinstalled', () => { install.hidden = true; promptEvent = null; });
if ('serviceWorker' in navigator && isSecureContext) {
  navigator.serviceWorker.register('./sw.js').then(reg => {
    configureStorage(reg);
    const showUpdate = () => { update.hidden = !reg.waiting; };
    showUpdate();
    reg.addEventListener('updatefound', () => {
      reg.installing?.addEventListener('statechange', showUpdate);
    });
    let reload = false;
    update.addEventListener('click', () => {
      if (!reg.waiting) return;
      if (!document.getElementById('editor').hidden && !confirm('現在の動画と編集内容を閉じて更新するか？')) return;
      reload = true;
      reg.waiting.postMessage('SKIP_WAITING');
    });
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (reload) location.reload(); });
    reg.update().catch(() => {});
  }).catch(error => console.warn('PWA registration failed', error));
}

function configureStorage(reg) {
  if (!('caches' in window)) return;
  const dialog = document.getElementById('storage-dialog');
  const button = document.getElementById('storage-app');
  const checkbox = document.getElementById('cache-compat');
  const status = document.getElementById('storage-status');
  const cacheName = 'video-compressor:' + reg.scope + ':compat-0.12.10';
  const usage = document.getElementById('compat-usage');
  // Published uncompressed ESM asset sizes for the pinned version.
  // https://unpkg.com/@ffmpeg/core@0.12.10/dist/esm/?meta
  const sizes = new Map([
    ['https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm/ffmpeg-core.js',111804],
    ['https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm/ffmpeg-core.wasm',32232419],
  ]);
  const total = [...sizes.values()].reduce((sum,size)=>sum+size,0);
  const mib = bytes => bytes ? (bytes / 1024 ** 2).toFixed(2) + ' MiB' : '0 B';
  const progress = document.getElementById('compat-progress');
  const progressText = document.getElementById('compat-progress-text');
  const progressBox = document.getElementById('compat-progress-box');
  const cancel = document.getElementById('compat-cancel');
  let pending, snapshot, changing = false, download;
  async function readStorage() {
    const enabled = await caches.has(cacheName);
    const urls = enabled ? new Set((await (await caches.open(cacheName)).keys()).map(req=>req.url)) : new Set();
    const stored = [...sizes].reduce((sum,[url,size])=>sum+(urls.has(url)?size:0),0);
    return {enabled,stored};
  }
  function showSnapshot(value) {
    snapshot = value;
    checkbox.checked = value.enabled && value.stored === total;
    checkbox.indeterminate = value.enabled && value.stored < total;
    usage.textContent = '保存済み（概算）: ' + mib(value.stored) + ' / ' + mib(total);
  }
  function refresh() {
    if (pending) return pending;
    checkbox.disabled = true;
    // Cache metadata may be delayed by the browser. Bound the wait; never read WASM bodies.
    let timer;
    pending = Promise.race([
      readStorage(),
      new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Cache lookup timed out')),2000);}),
    ]).then(value=>{
      showSnapshot(value);
      status.textContent = value.enabled && value.stored < total ? '保存が未完了。チェックすると不足分を取得する。' : '';
    }).catch(()=>{
      if (!snapshot) usage.textContent = '保存済み容量: 不明 / ' + mib(total);
      status.textContent = '保存状況を確認できない。開き直して再確認できる。';
      snapshot = null;
    }).finally(()=>{
      clearTimeout(timer);
      pending = null;
      checkbox.disabled = changing || !snapshot;
    });
    return pending;
  }
  void refresh();
  button.addEventListener('click', () => { if (!changing) void refresh(); });
  const close = document.getElementById('storage-close');
  dialog.addEventListener('cancel',event=>{if(changing) event.preventDefault();});
  cancel.addEventListener('click',()=>download?.abort());

  function showProgress(bytes) {
    const value = Math.min(total,bytes);
    progress.value = value;
    progressText.textContent = mib(value) + ' / ' + mib(total) + ' · ' + Math.floor(value/total*100) + '%';
  }

  async function saveRuntime(signal) {
    const cache = await caches.open(cacheName);
    let stored = 0;
    for (const [url,size] of sizes) {
      signal.throwIfAborted();
      if (await cache.match(url)) {
        stored += size;
        showProgress(stored);
        continue;
      }
      const response = await fetch(url,{cache:'no-store',signal});
      if (!response.ok || !response.body) throw new Error('ライブラリを取得できない（HTTP ' + response.status + '）。');
      let received = 0, last = 0;
      const stream = response.body.pipeThrough(new TransformStream({
        transform(chunk,controller) {
          received += chunk.byteLength;
          const now = performance.now();
          if (now-last >= 80) {
            showProgress(stored + Math.min(size,received));
            last = now;
          }
          controller.enqueue(chunk);
        },
      }),{signal});
      // Fetch exposes decoded bytes. Do not retain compressed transfer headers.
      const headers = new Headers(response.headers);
      headers.delete('content-encoding');
      headers.delete('content-length');
      await cache.put(url,new Response(stream,{status:response.status,statusText:response.statusText,headers}));
      signal.throwIfAborted();
      stored += size;
      showProgress(stored);
      showSnapshot({enabled:true,stored});
      checkbox.checked = true;
      checkbox.indeterminate = false;
    }
    return {enabled:true,stored};
  }
  checkbox.addEventListener('change', async () => {
    if (changing) return;
    const enabled = checkbox.checked;
    changing = true;
    checkbox.disabled = true;
    close.disabled = true;
    try {
      if (enabled) {
        download = new AbortController();
        checkbox.indeterminate = false;
        progress.max = total;
        showProgress(snapshot?.stored ?? 0);
        progressBox.hidden = false;
        cancel.disabled = false;
        status.textContent = 'ダウンロード中…';
        showSnapshot(await saveRuntime(download.signal));
        status.textContent = '保存完了。オフラインでも利用できる。';
      } else {
        await caches.delete(cacheName);
        showSnapshot({enabled:false,stored:0});
        status.textContent = '互換キャッシュを削除した。';
      }
    } catch (error) {
      const aborted = download?.signal.aborted;
      if (enabled) {
        // No partially saved runtime is advertised as offline-ready.
        try {
          await caches.delete(cacheName);
          showSnapshot({enabled:false,stored:0});
          status.textContent = aborted ? 'ダウンロードをキャンセルした。' : '保存に失敗した。ネット接続や空き容量を確認して再試行してほしい。';
        } catch {
          snapshot = null;
          usage.textContent = '保存済み容量: 不明 / ' + mib(total);
          status.textContent = '途中のキャッシュを削除できない。開き直して確認してほしい。';
        }
      } else {
        if (snapshot) showSnapshot(snapshot);
        status.textContent = 'ストレージ設定を変更できない。';
      }
    } finally {
      download = null;
      changing = false;
      progressBox.hidden = true;
      close.disabled = false;
      checkbox.disabled = !snapshot;
    }
  });
}
