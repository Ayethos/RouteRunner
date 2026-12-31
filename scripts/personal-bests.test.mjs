import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const source = name => readFile(new URL('../'+name+'.js', import.meta.url),'utf8');
const {summary, rideRewards, rideRoads, creditVerified} =
  await import('data:text/javascript;base64,'+Buffer.from(await source('riderStats')).toString('base64'));
const experience = await source('Experience');
const rewards = Function('useMemo','summary','rideRewards','rideRoads',
  experience.slice(experience.indexOf('function useRideRewards('), experience.indexOf('export function Rewards('))+
  'return useRideRewards;')(fn=>fn(), summary, rideRewards, rideRoads);
const previous = {owner:'me',startedAt:1,meters:12000,seconds:800,unlockCount:4,top:1};
const current = {...previous,startedAt:2,top:50};
const bests = (ride,history=[previous]) => rewards(ride,[ride,...history],'me',false,()=>({level:1})).records;

test('only improvements over the rider’s own earlier rides count, never speed', () => {
  assert.deepEqual(bests(current,[]), []);
  assert.deepEqual(bests(current,[{...previous,owner:'other',meters:1}]), []);
  assert.deepEqual(bests(current), []);
  const longer = {...current,meters:14000,seconds:900,unlockCount:6};
  const result = bests(longer,[previous,{...longer,startedAt:4}]);
  assert.equal(result.length,3);
  assert.match(result[0],/distance/i);
  assert.match(result[1],/duration|ride|time/i);
  assert.match(result[2],/sections|roads/i);
  assert.deepEqual(bests({...longer,meters:0,unlockCount:0}),[result[1]]);
});

test('raw matches do not claim a record before verified road credit arrives', () => {
  const pending = {...current,junctionVerification:true,roadsStart:100,roadsEnd:104,unlockCount:200};
  assert.deepEqual(bests(pending),[]);
  const verified = creditVerified(pending,[['junction',1]]);
  assert.deepEqual(bests(verified),bests({...current,unlockCount:5}));
  assert.equal(bests(verified).length,1);
});

// Exercise the presentation using the app's JSX transform and native stand-ins.
const progress = await source('RideProgress');
const {code} = require('@babel/core').transformSync(progress.slice(progress.indexOf('function PersonalBests('),
  progress.indexOf('export function RankUp(')),{
  configFile:false, babelrc:false, plugins:['@babel/plugin-transform-react-jsx'],
});
function banner(reduced) {
  const announcements = [], pulses = [], refs = [];
  let run, clean, index;
  const info = {
    isReduceMotionEnabled:async()=>reduced,
    addEventListener:()=>({remove(){}}),
    announceForAccessibilityWithOptions:text=>announcements.push(text),
  };
  const animated = {
    View:'View', Value:class { interpolate(){} stopAnimation(){} setValue(){} },
    timing:(_,options)=>({start:()=>pulses.push(options)}),
  };
  const render = Function('React','View','Text','s','useRef','useEffect','Animated','AccessibilityInfo','AppState',
    code+'\nreturn PersonalBests;')(require('react'),'View','Text',{}, value=>refs[index++]??={current:value},
      effect=>{run=effect},animated,info,{currentState:'active'});
  return {announcements,pulses,async update(records,waiting=false) {
    clean?.();
    index=0;
    const row = render({records,waiting});
    clean=run();
    await new Promise(resolve=>setImmediate(resolve));
    return row.props.accessibilityLabel;
  }};
}
test('a rank-up holds the pulse and announcement, then only newly verified records replay', async () => {
  const view=banner(false);
  await view.update(['Distance'],true);
  assert.equal(view.pulses.length,0);
  assert.deepEqual(view.announcements,[]);
  await view.update(['Distance']);
  await view.update(['Distance']);
  const label=await view.update(['Distance','Roads']);
  assert.equal(view.pulses.length,2);
  assert.deepEqual(view.announcements,['Personal best. Distance','Personal best. Roads']);
  assert.equal(label,'2 personal bests. Distance. Roads');
});
test('Reduce Motion preserves the accessible record description without a pulse', async () => {
  const view=banner(true);
  assert.equal(await view.update(['Distance']),'Personal best. Distance');
  assert.equal(view.pulses.length,0);
  assert.deepEqual(view.announcements,['Personal best. Distance']);
});
