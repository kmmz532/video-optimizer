import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync,statSync } from 'node:fs';

test('PWA shell stays below 128 KiB uncompressed and excludes large media dependencies',()=>{
  const source = readFileSync(new URL('../sw.js',import.meta.url),'utf8');
  const files = [...source.match(/const files = \[([^\]]+)\]/)[1].matchAll(/'([^']+)'/g)].map(m=>m[1]);
  assert.equal(files.length,new Set(files).size);
  assert.ok(!files.includes('./'),'avoid duplicate index cache entries');
  let bytes = 0;
  for (const file of files) {
    assert.ok(!/\.wasm$|ogp\.png$|^https?:/.test(file),file);
    bytes += statSync(new URL('../'+file.replace(/^\.\//,''),import.meta.url)).size;
  }
  console.log('PWA precache payload:',bytes,'bytes');
  assert.ok(bytes <= 128*1024,'PWA shell exceeds its 128 KiB budget: '+bytes);
});
