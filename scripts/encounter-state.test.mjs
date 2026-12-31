import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';

const read = file => readFile(new URL('../'+file,import.meta.url),'utf8');
const {friendPin} = await import('data:text/javascript;base64,'+Buffer.from(await read('friendPin.js')).toString('base64'));
const friends = await read('Friends.js');
const source = friends.slice(friends.indexOf('export function useFriendSharing('),friends.indexOf('export function FriendsPanel('))
  .replaceAll('export function','function');
const require = createRequire(import.meta.url);
const {code} = require('@babel/core').transformSync(source, {
  configFile:false, babelrc:false, plugins:['@babel/plugin-transform-react-jsx'],
});
const settle = () => new Promise(resolve => setImmediate(resolve));
const rider = {user_id:'rider-id',handle:'rider'};
const ride = {current:Date.now()-60000};

// Run the actual hooks with stable refs, explicit effect teardown and a manual timer.
function fixture(requestSocial) {
  const slots=[], timers=new Set(), alerts=[];
  let index, changed, result, render;
  const ref = current => slots[index++] ??= {current};
  const useState = init => {
    const state=ref();
    if (!('value' in state)) state.value = typeof init === 'function' ? init() : init;
    return [state.value, next => {state.value=typeof next==='function' ? next(state.value) : next}];
  };
  const updated = (r,deps) => deps.some((v,i) => !Object.is(r.current?.[i],v));
  const useEffect = (run,deps) => {
    const r=ref();
    if (updated(r,deps)) changed.push(()=>{r.close?.();r.current=deps;r.close=run()});
  };
  const useCallback = (fn,deps) => {
    const r=ref();
    if(updated(r,deps)) {r.current=deps;r.value=fn}
    return r.value;
  };
  const register=(fn,ms)=>{const timer={fn,ms};timers.add(timer);return timer};
  const cancel=t=>timers.delete(t);
  const location={current:{point:[1,2],timestamp:Date.now(),accuracy:5},blocked:false};
  const env={
    friendPin, useEffect, useCallback, useState, useRef:ref, React:require('react'),
    AppState:{currentState:'active',addEventListener:()=>({remove(){}})},
    setTimeout:register, setInterval:register, clearInterval:cancel, clearTimeout:cancel,
    AsyncStorage:{getItem:async()=>'yes'}, pinPhotos:()=>({versions:()=>[],resolve:()=>[]}),
    Alert:{alert:(...args)=>alerts.push(args)}, styles:{}, ui:{}, ink:{},
    Pressable:'Pressable',Text:'Text',View:'View',FriendAction:'FriendAction',
  };
  const {useFriendSharing,RideEncounters}=Function(...Object.keys(env),code+';return {useFriendSharing,RideEncounters}')(...Object.values(env));
  const update=()=>{
    index=0;changed=[];
    result=render();
    for (const run of changed) run();
    return result;
  };
  const flush=async()=>{await settle();update();await settle();return update()};
  return {
    location,alerts,app:env.AppState,
    async sharing(consent=true) {
      render=()=>useFriendSharing('me',true,location,requestSocial,consent,ride);
      update();
      return flush();
    },
    async start() {
      const off=await this.sharing();
      off.toggle();
      return flush();
    },
    async tick(ms=1000){
      for(const t of [...timers]) if(t.ms===ms) {if(ms===3500)cancel(t);t.fn()}
      return flush();
    },
    async recap(compact=true,fresh=true){
      render=()=>RideEncounters({requestSocial,ride:ride.current,compact,fresh});
      update();
      return flush();
    },
    flush,
    close(){for (const s of slots) s.close?.()},
  };
}

test('a delayed disable cannot undo a subsequent opt-in for the same live pin',async()=>{
  const ops=[];
  let release;
  const f=fixture(async name=>{
    if(name==='start') return 'pin';
    if(name.startsWith('encounter:'))ops.push(name.slice(10));
    if(name==='encounter:disable')await new Promise(resolve=>{release=resolve});
    return true;
  });
  assert.equal((await f.start()).encounterState,'matching');
  assert.equal((await f.sharing(false)).encounterState,'off');
  assert.equal((await f.sharing(true)).encounterState,'connecting');
  assert.deepEqual(ops,['enable','sample','disable']);
  release();
  assert.equal((await f.flush()).encounterState,'matching');
  assert.deepEqual(ops,['enable','sample','disable','enable','sample']);
});

test('opting out before enable resolves disables that ride without submitting a fix', async()=>{
  const ops=[];
  let release;
  const f=fixture(async(name,args)=>{
    if(name==='start')return 'pin';
    if(name.startsWith('encounter:'))ops.push([name,args.share_id]);
    if(name==='encounter:enable')await new Promise(resolve=>{release=resolve});
    return true;
  });
  await f.start();
  await f.sharing(false);
  release();
  await f.tick();
  assert.deepEqual(ops,[['encounter:enable','pin'],['encounter:disable','pin']]);
});

test('a rejected sample reconnects before a new sample, GPS and privacy pauses take precedence',async()=>{
  let enabled=0,samples=0;
  const f=fixture(async name=>{
    if(name==='start')return 'pin';
    if(name==='encounter:enable')enabled++;
    if(name==='encounter:sample')return ++samples>1;
    return true;
  });
  f.location.current.accuracy=27;
  assert.equal((await f.start()).encounterState,'gps');
  assert.equal(samples,0);
  f.location.current.accuracy=5;
  assert.equal((await f.tick()).encounterState,'retry');
  f.location.current.timestamp++;
  assert.equal((await f.tick()).encounterState,'matching');
  assert.equal(enabled,2);
  f.location.current.timestamp=Date.now()-3000;
  assert.equal((await f.tick()).encounterState,'gps');
  f.location.blocked=true;
  f.location.reason='zone';
  assert.equal((await f.tick()).encounterState,'zone');
  assert.equal(samples,2);
});

const all=node=>Array.isArray(node)?node.flatMap(all):node?.props?[node,...all(node.props.children)]:[];
test('fresh compact recap retries once, ignores empty matches and expands on demand',async()=>{
  let calls=0;
  const f=fixture(async()=>++calls===1?[]:[rider]);
  assert.equal(await f.recap(),null);
  await f.recap(true,false);
  const row=all(await f.tick(3500));
  assert.equal(calls,2);
  assert(row.some(node=>node.props.children?.[0]==='@rider'));
  assert(!row.find(node=>node.type==='FriendAction'));
  row.find(node=>node.type==='Pressable').props.onPress();
  const expanded=all(await f.tick(3500));
  assert.equal(calls,2);
  assert.deepEqual(expanded.filter(n=>n.type==='FriendAction').map(n=>n.props.label),['Add friend','Block']);
});

test('a stale encounter refresh cannot undo blocking',async()=>{
  let release, calls=0;
  const f=fixture(async action=>{
    if(action==='block')return true;
    if(++calls===1)return [rider];
    return new Promise(resolve=>{release=resolve});
  });
  all(await f.recap()).find(node=>node.type==='Pressable').props.onPress();
  all(await f.tick(3500)).find(node=>node.props.label==='Block').props.onPress();
  await f.alerts[0][2][1].onPress();
  release([rider]);
  assert.equal(await f.flush(),null);
});

test('compact refresh respects unmount, backgrounding and historical recaps',async()=>{
  for(const mode of ['unmount','background','history']){
    let calls=0;
    const f=fixture(async()=>{calls++;return []});
    await f.recap(true,mode!=='history');
    if(mode==='unmount')f.close();
    if(mode==='background')f.app.currentState='background';
    await f.tick(3500);
    assert.equal(calls,1);
  }
});
