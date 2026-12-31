import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const read = name => readFile(new URL('../'+name+'.js', import.meta.url), 'utf8');
const {rideDiagnostics, diagnosticsPreview} = await import(
  'data:text/javascript;base64,' + Buffer.from(await read('rideDiagnostics')).toString('base64')
);

test('only the last allowed save stage is retained and account-scoped', async () => {
  const rows = new Map();
  const store = {getItem:key=>rows.get(key), setItem:(key,value)=>rows.set(key,value)};
  const a = rideDiagnostics(store,'a');
  for (const stage of ['finishing','stopped','prepared','saved','shown','deleted']) {
    await a.record(stage);
    assert.equal(await rideDiagnostics(store,'a').read(),stage);
  }
  for (const invalid of ['toString','__proto__','GPS sample',{stage:'saved'},null]) await a.record(invalid);
  assert.deepEqual([...rows],[['ride-diagnostics:v1:a','deleted']]);
  assert.equal(await rideDiagnostics(store,'b').read(),null);
  rows.set('ride-diagnostics:v1:b','private data');
  assert.equal(await rideDiagnostics(store,'b').read(),null);
});

test('diagnostics never block the ride or throw if storage fails', async () => {
  for (const fail of [() => {throw Error('disk');}, async () => {throw Error('storage');}]) {
    const log = rideDiagnostics({getItem:fail, setItem:fail},'a');
    assert.equal(await log.read(),null);
    await log.record('saved');
    assert.equal(await log.read(),'saved');
  }
  const events = [];
  let release;
  const waiting = new Promise(resolve=>{release=resolve});
  const log = rideDiagnostics({setItem:async (key,value)=>{
    if (value==='saved') await waiting;
    events.push(value);
  }},'a');
  log.record('saved');
  const finished = log.record('shown');
  assert.equal(await log.read(),'shown');
  release();
  await finished;
  assert.deepEqual(events,['saved','shown']);
});

test('diagnostic preview only includes approved states and distinguishes save from display', () => {
  const info = {version:'0.1.0',build:'53',os:'ios',system:'27.1',gps:'ready',recording:'idle',
    stage:'saved',owner:'private',route:'private',error:'private'};
  assert.equal(diagnosticsPreview(info),
    'JOYRYDE 0.1.0 (build 53)\niOS 27.1\nGPS · Ready\nRecording · Idle\nLast save · Saved to History\nRecap · Unconfirmed');
  assert.match(diagnosticsPreview({...info,stage:'shown'}), /Recap · Shown/);
  assert.match(diagnosticsPreview({...info,stage:'deleted'}), /Recap · Not applicable/);
  const unsafe = Object.fromEntries(Object.keys(info).map(k => [k,'private']));
  assert.doesNotMatch(diagnosticsPreview(unsafe), /private/);
});

test('the draft uses the reviewed text and offers sharing only if email is unavailable', async () => {
  const source = await read('ReportProblem');
  const section = source.slice(source.indexOf('const subject ='),source.indexOf('export default'));
  const mail = [], shares = [];
  const open = Function('Linking','Share', section+'return openDraft;')(
    {openURL: async url=>{ mail.push(url); if (mail.length > 1) throw Error('No mail'); }},
    {share:async payload=>shares.push(payload.message)},
  );
  const address = 'support@example.com';
  await open(address,'');
  assert.equal(shares.length,0);
  assert.doesNotMatch(mail[0], /GPS|Recap/);
  const preview = diagnosticsPreview({stage:'saved',gps:'ready'});
  await open(address,preview);
  assert(new URL(mail[1]).searchParams.get('body').endsWith(preview));
  assert(shares[0].endsWith(preview));
});
