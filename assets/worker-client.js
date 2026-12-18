// One worker per source, one active request. Ignore callbacks from retired workers.
export function createWorkerClient(createWorker) {
  let worker = null, generation = 0;
  function stop() {
    generation++;
    worker?.terminate();
    worker = null;
  }
  function request(data, file, onMessage) {
    const id = ++generation;
    const deliver = message => {
      if (id !== generation) return;
      if (message.type === 'error') stop();
      else if (['metadata','done','ai-ready','ai-preview'].includes(message.type)) generation++;
      onMessage(message);
    };
    const fail = error => deliver({
      type: 'error',
      message: error?.message || '動画処理を開始できない。ブラウザの対応状況を確認してほしい。',
    });
    try {
      if (!worker) {
        worker = createWorker();
        data = { ...data, file };
      }
      worker.onmessage = event => deliver(event.data);
      worker.onerror = fail;
      worker.onmessageerror = () => fail(new Error('動画処理の結果を受信できない。'));
      worker.postMessage(data);
    } catch (error) {
      fail(error);
    }
  }
  return { request, stop };
}
