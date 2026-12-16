import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const src = await readFile(new URL('../signature.js', import.meta.url));
const { signatureAt, writeTime } = await import('data:text/javascript;base64,' + src.toString('base64'));
test('Signature traces both lanes then the curl without broken or invalid paths', () => {
  assert.deepEqual(signatureAt(0).paths, []);
  let previous = 0;
  for (let ms = 0; ms <= writeTime; ms += 8) {
    const { paths, tips, glow } = signatureAt(ms);
    for (const p of [...paths, ...tips]) assert.match(p, /^M[0-9.,L ]+Z$/);
    const length = paths.join('').length;
    assert.ok(length >= previous);
    previous = length;
    assert.ok(glow >= 0 && glow <= 1);
  }
  assert.equal(signatureAt(450).tips.length, 2);
  assert.equal(signatureAt(750).tips.length, 1);
});
test('Completed mark stays still while a slow session loads', () => {
  const end = signatureAt(writeTime);
  assert.equal(end.glow, 1);
  assert.equal(end.paths.length, 4);
  assert.deepEqual(end.tips, []);
  const idle = signatureAt(writeTime + 200);
  assert.equal(idle.glow, 0);
  assert.deepEqual(idle.paths, end.paths);
  assert.deepEqual(signatureAt(15000), idle);
});
