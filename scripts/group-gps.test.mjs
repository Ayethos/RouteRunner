import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { freshGroupFix, waitForGroupGps } from '../groupGps.js';

const fix = { point: [153,-27], accuracy: 12, timestamp: 50000 };
function scenario(patch = {}) {
  let time = 50000;
  const events = [];
  return { events, now: () => time,
    services: async () => { events.push('services'); return true; },
    permission: async () => { events.push('permission'); return true; },
    cancelled: () => false,
    boost: () => events.push('boost'),
    sleep: async ms => { time += ms; },
    read: () => null, ...patch };
}
test('a current fix skips the high-power wait but still checks permissions', async () => {
  const job = scenario({read: () => fix});
  assert.equal(await waitForGroupGps(job),'ready');
  assert.deepEqual(job.events, ['services','permission']);
});
test('joining while parked waits for a new precise sample at the same coordinates', async () => {
  const job = scenario();
  job.read = () => job.now() < 50500 ? {...fix, timestamp: 1000} :
    {...fix, timestamp: job.now(), accuracy: job.now() < 51000 ? 60 : 10};
  assert.equal(await waitForGroupGps(job),'ready');
  assert.equal(job.now(), 51000);
  assert.deepEqual(job.events, ['services','permission','boost']);
});
test('inaccurate, malformed, stale or future locations cannot join', () => {
  for (const change of [{accuracy:0},{accuracy:36},{accuracy:NaN},{timestamp:50001},{timestamp:39999},
    {point:[181,0]}, {point:[50,-91]}, {point:[NaN,50]}, {point:null}, {timestamp:null}])
    assert.equal(freshGroupFix({...fix,...change},50000),false);
  assert.equal(freshGroupFix({...fix,point:[0,0],timestamp:40000,accuracy:35},50000),true);
});
test('services off, permission denied and provider errors do not use an old location', async () => {
  for (const [key, result, value] of [['services','disabled',false], ['permission','denied',false],
    ['services','unavailable',null]]) {
    const job = scenario({read: () => fix, [key]: async () => { if(value===null) throw Error(); return value; }});
    assert.equal(await waitForGroupGps(job),result);
    assert(!job.events.includes('boost'));
    if(key === 'services') assert(!job.events.includes('permission'));
  }
});
test('stationary cold start times out in 15 seconds and a retry can succeed',async () => {
  const job = scenario();
  assert.equal(await waitForGroupGps(job),'timeout');
  assert.equal(job.now(),65000);
  job.read = () => ({...fix,timestamp:job.now()});
  assert.equal(await waitForGroupGps(job),'ready');
});
test('leaving during the prompt or search cancels without starting a ride', async () => {
  const job = scenario();
  job.cancelled = () => job.now() >= 50400;
  job.read = () => job.cancelled() ? fix : null;
  assert.equal(await waitForGroupGps(job),'cancelled');
  assert.equal(job.now(),50400);
  let left = false;
  const prompt = scenario({ cancelled: () => left, permission: async () => { left = true; return true; } });
  assert.equal(await waitForGroupGps(prompt),'cancelled');
  assert(!prompt.events.includes('boost'));
});

const groups = await readFile(new URL('../RidingGroups.js',import.meta.url),'utf8');
const start = groups.slice(groups.indexOf('  const start = async (viaMeetup'),groups.indexOf('  const chooseRoute ='));
async function join({ changed=false, cancel=false, target=null, via=false, timeout=false }={}) {
  const events=[], joinRequest={current:null};
  const ctx = {
    joinRequest, writing:{current:false}, roomId:'g', revision:'r', share:false,
    act:async (action,args,run)=>run(), setStarting:x=>events.push(x),
    rideTools:{
      withGps:async (fn, signal)=>{events.push('gps');if(!timeout) await fn(()=>signal.aborted);},
      catchUp:(id,plan,share,pin)=>events.push([id,plan.my_status,share,pin]),
    },
    request:async action=>{events.push(action); if(cancel)joinRequest.current.abort();
      return {my_status:'riding',revision:changed?'new':'r'};},
    setDetails:()=>{}, setError:()=>events.push('changed'),
    onStart:(id,plan,share,via)=>events.push([id,plan.my_status,share,via]),
  };
  const run=Function(...Object.keys(ctx),start+'return start;')(...Object.values(ctx));
  await Promise.all([run(via,target),run(via,target)]);
  assert.equal(joinRequest.current,null);
  return events;
}
test('one tap acquires GPS before reading the latest plan and keeps share-off for meetup, rejoin and catch-up', async () => {
  for(const options of [{},{via:true},{target:'pin'}]){
    assert.deepEqual(await join(options),[true,'gps','room:dashboard',['g','riding',false,options.target??!!options.via],false]);
  }
});
test('no group start after cancellation, location timeout or plan replacement',async()=>{
  assert.deepEqual(await join({cancel:true}),[true,'gps','room:dashboard',false]);
  assert.deepEqual(await join({changed:true}),[true,'gps','room:dashboard','changed',false]);
  assert.deepEqual(await join({timeout:true}),[true,'gps',false]);
});

const app = await readFile(new URL('../App.js', import.meta.url), 'utf8');
const wrapper = app.slice(app.indexOf('  const withGroupGps ='), app.indexOf('  const preciseGps ='));
async function simulateWatch(kind) {
  const changes=[], groupGpsRequest={current:null}, navigationFix={current:null};
  const context={
    AppState:{currentState:'active'}, navigationRevision:{current:0}, idlePanel:true,
    groupGpsRequest, navigationFix, gpsFailed:{current:false},
    ensureForegroundLocation:async()=>true, Location:{hasServicesEnabledAsync:async()=>true},
    setGroupGpsBoost:value=>changes.push(value?'navigation':'idle'),
    setFindingGroupGps:()=>{}, gpsHelp:{timeout:'timeout'},
    Alert:{alert:(_,message)=>changes.push(message)},
    waitForGroupGps:args=>{
      let time=50000;
      return waitForGroupGps({...args,now:()=>time,sleep:async ms=>{
        time+=ms;
        if(kind==='abort')groupGpsRequest.current.abort();
        if(kind==='success')navigationFix.current=fix;
      }});
    },
  };
  const withGps=Function(...Object.keys(context),wrapper+'return withGroupGps;')(...Object.values(context));
  await Promise.all([withGps(()=>changes.push('started')),withGps(()=>changes.push('duplicate'))]);
  assert.equal(groupGpsRequest.current,null);
  return changes;
}
test('the app releases the temporary GPS mode on success, timeout and background cancellation',async()=>{
  const success=await simulateWatch('success');
  assert.equal(success[0],'navigation');
  assert.deepEqual(success.slice(-2),['started','idle']);
  assert.deepEqual(await simulateWatch('timeout'),['navigation','timeout','idle']);
  assert.deepEqual(await simulateWatch('abort'),['navigation','idle']);
});

test('idle group panels use a stationary navigation watcher only while joining',()=>{
  const source=app.slice(app.indexOf('  const preciseGps ='),app.indexOf('  const drainBackground ='));
  const options=source.slice(source.indexOf('Location.watchPositionAsync(')+'Location.watchPositionAsync('.length,source.indexOf(',\n          (location) =>'));
  const readOptions=Function('groupGpsBoost','Location','libraryView',
    'const riding=false,navigating=false,roomMeetup=null,drawing=false,addressPlanner=false,prefs={power:true};'+
    source.slice(0,source.indexOf('// location watcher'))+'return '+options.trim());
  const loc={Accuracy:{BestForNavigation:'precise',Balanced:'balanced',High:'high'}};
  assert.deepEqual(readOptions(true,loc,'friends'),{accuracy:'precise',distanceInterval:0,timeInterval:500});
  assert.deepEqual(readOptions(false,loc,'friends'),{accuracy:'balanced',distanceInterval:25,timeInterval:10000});
  assert.deepEqual(readOptions(false,loc,null),{accuracy:'high',distanceInterval:8,timeInterval:4000});
});
