import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorkerClient} from '../assets/worker-client.js';

test('reuse, cancellation and stale completion',()=>{
  const workers=[], messages=[];
  const client=createWorkerClient(()=>{
    const worker={postMessage(data){this.data=data},terminate(){this.terminated=true}};
    workers.push(worker);return worker;
  });
  const receive=m=>messages.push(m.type);
  client.request({type:'inspect'},'file',receive);
  assert.equal(workers[0].data.file,'file');
  workers[0].onmessage({data:{type:'metadata'}});
  client.request({type:'convert'},'file',receive);
  assert.equal(workers.length,1);
  assert.equal(workers[0].data.file,undefined);
  const stale=workers[0].onmessage;
  client.stop();
  stale({data:{type:'done'}});
  assert.deepEqual(messages,['metadata']);
  assert.equal(workers[0].terminated,true);
  client.request({type:'convert'},'file',receive);
  assert.equal(workers[1].data.file,'file');
  workers[1].onmessageerror();
  assert.deepEqual(messages,['metadata','error']);
  assert.equal(workers[1].terminated,true);
});
test('worker initialization failure is reported rather than locking UI',()=>{
  const client=createWorkerClient(()=>{throw new Error('unavailable')});
  let error;
  client.request({type:'inspect'},'file',m=>error=m);
  assert.deepEqual(error,{type:'error',message:'unavailable'});
});
