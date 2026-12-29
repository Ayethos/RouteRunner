import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
const src=await readFile(new URL('../riderStats.js',import.meta.url));
const {acceptedFriends,roadXP,summary,progression,rideRewards,awardDates}=await import('data:text/javascript;base64,'+src.toString('base64'));
const stats=rides=>summary(rides,'mine',false);
const first={owner:'mine',startedAt:1000,meters:4000,seconds:500,unlockCount:50};
test('backfill uses section counts once with half points carried between rides',()=>{
  assert.deepEqual([0,1,2,3,4,101,1000].map(roadXP),[0,1,3,4,6,151,1500]);
  const old=progression(stats([]),1000);
  assert.equal(old.roads,1000);
  assert.equal(old.bonus,850);
  assert.equal(old.xp,2350);
  assert.deepEqual(progression(stats([]),1000,[...old.ids,...old.ids]),old);
});
test('bonus XP does not unlock road badges, cross accounts or count duplicate rides',()=>{
  const other={...first,owner:'other',startedAt:2000,meters:500000};
  const rank=progression(stats([first,first,other]),99);
  assert.deepEqual(rank.ids,[0]);
  assert.equal(rank.xp,198);
  assert.equal(rank.list[1][2],99);
  assert.equal(progression(stats([]),99,rank.ids).xp,rank.xp);
});
test('old snapshots and new recaps give equal road XP and one-time bonuses',()=>{
  const prior=stats([]),after=stats([first]);
  const old=rideRewards({...first,xpStart:99,xpEnd:100},prior,after);
  assert.equal(old.roads,2);
  assert.equal(old.bonus,150);
  assert.equal(old.end,300);
  assert.deepEqual(rideRewards({...first,roadsStart:99,roadsEnd:100},prior,after),old);
  assert.equal(rideRewards({...first,roadsStart:99,roadsEnd:100,badgesStart:[0,1]},prior,after).bonus,0);
});
test('35 unique badges, original IDs stable, larger goals pay more',()=>{
  const list=progression(stats([]),0).list;
  assert.equal(new Set(list.map(a=>a[0])).size,35);
  assert.deepEqual(list.slice(0,8).map(a=>a[0]),['First ignition','Road scout','Regular','Long way home','Explorer','Saddle time','Road trip','All seasons']);
  for(const ids of [[1,8,9,4,10,11,12],[0,13,2,14,15,16],[17,18,19],[20,21],[22,6,23,24],[3,25,26],[27,5,28],[29,30],[32,33,34]]){
    for(let i=1;i<ids.length;i++)assert(list[ids[i]][4]>list[ids[i-1]][4]);
  }
});
test('the 32 riding achievements can be reconstructed, including group, commute and distinct days',()=>{
  const rides=Array.from({length:100},(_,i)=>({...first,startedAt:+new Date(2015,i,1),commute:true,
    sessions:[{},{}],seconds:3800,meters:401000,unlockCount:300,roadsStart:i*100,roadsEnd:(i+1)*100}));
  const rank=progression(stats(rides),10000);
  assert.equal(rank.ids.length,32);
  assert.equal(rank.list[17][2],100);
  assert.equal(Object.keys(awardDates(rides)).length,32);
  assert.equal(progression(stats([]),10000,rank.ids).xp,rank.xp);
});

test('friend quests count unique accepted friends and award each tier only once',()=>{
  const rows=Array.from({length:25},(_,i)=>({user_id:String(i),status:'friend'}));
  const pending=[{user_id:'waiting',status:'incoming'},{user_id:'sent',status:'outgoing'}];
  for(const [n,bonus] of [[0,0],[4,0],[5,150],[9,150],[10,450],[24,450],[25,1200]]){
    const friends=rows.slice(0,n);
    const count=acceptedFriends([...friends,...friends,...pending]);
    assert.equal(count,n);
    const rank=progression(stats([]),0,[],count);
    assert.equal(rank.bonus,bonus);
    assert.equal(progression(stats([]),0,rank.ids,0).xp,bonus);
    assert.equal(progression(stats([]),0,rank.ids,n).xp,bonus);
  }
});

const moduleUrl = source => 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
const ranks = moduleUrl(await readFile(new URL('../mapRiders.js', import.meta.url)));
const { rideRank, ROAD_RANKS } = await import(ranks);
const motion = await readFile(new URL('../xpMotion.js', import.meta.url), 'utf8');
const { xpMotion } = await import(moduleUrl(motion.replace('./mapRiders', ranks)));

test('the recap counts road and achievement XP once and fills the old bar before an exact promotion', () => {
  const reward = rideRewards({...first, roadsStart:99, roadsEnd:100}, stats([]), stats([first]));
  const { duration, frame } = xpMotion(reward.start, reward.end);
  assert.deepEqual(frame(0), rideRank(148));
  assert.equal(frame(duration * .9).progress, 1);
  assert.equal(frame(duration * .9).level, 2);
  assert.deepEqual(frame(duration), rideRank(300));
  assert.equal(frame(duration).xp - frame(0).xp, reward.roads + reward.bonus);
});

test('the new bar continues with overflow XP, and late credits can resume mid-fill', () => {
  const { duration, frame } = xpMotion(95, 135);
  assert.equal(frame(duration * .45).progress, 1);
  assert.deepEqual(frame(duration * .5), rideRank(100));
  const partial = frame(duration * .75);
  assert.ok(partial.progress > 0 && partial.progress < .175);
  assert.equal(partial.color, rideRank(100).color);
  const rest = xpMotion(partial.xp, 152);
  assert.equal(rest.frame(0).xp, partial.xp);
  assert.deepEqual(rest.frame(rest.duration), rideRank(152));
});

test('multiple promotions stay quick and monotonic including the top rank', () => {
  const { duration, frame } = xpMotion(0, 15100);
  assert.ok(duration <= 1400);
  const levels = new Set();
  let prev = 0;
  for (let time=0; time<=duration; time++) {
    const rank = frame(time);
    levels.add(rank.level);
    assert.ok(rank.progress >= 0 && rank.progress <= 1 && rank.xp >= prev);
    prev = rank.xp;
  }
  assert.equal(levels.size, ROAD_RANKS.length);
  assert.deepEqual(frame(duration + 1), rideRank(15100));
  assert.equal(xpMotion(15100, 15150).frame(400).progress, 1);
});

test('no animation on zero, invalid or negative gains', () => {
  for (const [from, to] of [[42,42],[11,10],[undefined,10],[-1,5],[1,NaN],[1,Infinity]]) {
    assert.equal(xpMotion(from,to), null);
  }
});
