// Keep the raw matcher count for retries and attribution only.
export function rideRoads(ride){
 if(!ride.junctionVerification)return ride.unlockCount;
 if(!Number.isFinite(ride.roadsStart)||!Number.isFinite(ride.roadsEnd))return null;
 return Math.max(0,ride.roadsEnd-ride.roadsStart);
}
const value = (n) => (Number.isFinite(n) && n > 0 ? n : 0);
const empty = () => ({ count: 0, metres: 0, seconds: 0, unlocks: 0 });
const monthIndex = (d) => d.getFullYear() * 12 + d.getMonth();
export function monthDate(index) {
  return new Date(Math.floor(index / 12), index % 12, 1);
}

export function summary(rides, owner, legacy, now = new Date()) {
  const total = empty(),
    months = new Map(),
    records = {},
    history = [];
  let older = 0;
  const current = monthIndex(now);
  const seen = new Set();
  for (const ride of rides) {
    if (!ride || (ride.owner != null && ride.owner !== owner)) continue;
    const date = new Date(ride.startedAt ?? ride.date);
    if (!Number.isFinite(date.getTime()) || seen.has(date.getTime())) continue;
    if (ride.owner == null) {
      older++;
      if (!legacy) continue;
    }
    seen.add(date.getTime());
    history.push(ride);
    const index = monthIndex(date);
    if (!months.has(index)) months.set(index, empty());
    const metrics = {
      metres: value(ride.meters),
      seconds: value(ride.seconds),
      unlocks: value(rideRoads(ride)),
    };
    for (const bucket of [total, months.get(index)]) {
      bucket.count++;
      for (const key of Object.keys(metrics)) bucket[key] += metrics[key];
    }
    for (const [key, number] of Object.entries({ ...metrics, top: value(ride.top) })) {
      if (number > (records[key]?.number ?? 0)) records[key] = { number, date };
    }
  }
  const periods = [...new Set([current, ...months.keys()])].sort((a, b) => b - a);
  return { total, months, periods, records, history, older };
}

// IDs are the published badge indices. Append only, even when display order changes.
const badges = [
  ['First ignition', 'Complete a ride', 'rides', 1, 50],
  ['Road scout', 'Unlock 100 sections', 'roads', 100, 100],
  ['Regular', 'Finish 10 rides', 'rides', 10, 150],
  ['Long way home', 'Ride 100 km in one trip', 'longest', 100, 200],
  ['Explorer', 'Unlock 1,000 sections', 'roads', 1000, 350],
  ['Saddle time', 'Ride for 24 hours in total', 'hours', 24, 300],
  ['Road trip', 'Travel 1,000 km', 'km', 1000, 350],
  ['All seasons', 'Ride in 12 different months', 'months', 12, 1000],
  ['Grid runner', 'Unlock 250 sections', 'roads', 250, 150],
  ['Local legend', 'Unlock 500 sections', 'roads', 500, 250],
  ['Wayfinder', 'Unlock 2,500 sections', 'roads', 2500, 500],
  ['Cartographer', 'Unlock 5,000 sections', 'roads', 5000, 750],
  ['World builder', 'Unlock 10,000 sections', 'roads', 10000, 1000],
  ['Getting rolling', 'Finish 3 rides', 'rides', 3, 75],
  ['Road habit', 'Finish 25 rides', 'rides', 25, 300],
  ['Fifty rides in', 'Finish 50 rides', 'rides', 50, 500],
  ['Centurion', 'Finish 100 rides', 'rides', 100, 900],
  ['In formation', 'Complete a group ride', 'groups', 1, 100],
  ['Pack rider', 'Complete 5 group rides', 'groups', 5, 250],
  ['Road crew', 'Complete 25 group rides', 'groups', 25, 750],
  ['Clocked in', 'Complete 5 commutes', 'commutes', 5, 125],
  ['Daily rider', 'Complete 50 commutes', 'commutes', 50, 600],
  ['Out of town', 'Travel 250 km', 'km', 250, 125],
  ['Open road', 'Travel 2,500 km', 'km', 2500, 600],
  ['Continental', 'Travel 10,000 km', 'km', 10000, 1000],
  ['Day tripper', 'Ride 200 km in one trip', 'longest', 200, 400],
  ['Beyond the horizon', 'Ride 400 km in one trip', 'longest', 400, 750],
  ['Time in the saddle', 'Ride for 10 hours in total', 'hours', 10, 150],
  ['Road veteran', 'Ride for 100 hours in total', 'hours', 100, 900],
  ['Trailblazer', 'Discover 100 sections in one ride', 'best', 100, 150],
  ['Uncharted', 'Discover 300 sections in one ride', 'best', 300, 400],
  ['Ten days of discovery', 'Find new roads on 10 different days', 'days', 10, 250],
  ['Five strong', 'Have 5 accepted friends', 'friends', 5, 150],
  ['Inner circle', 'Have 10 accepted friends', 'friends', 10, 300],
  ['Full house', 'Have 25 accepted friends', 'friends', 25, 750],
];

export function acceptedFriends(rows) {
  return new Set(rows.filter(r=>r.status==='friend' && r.user_id).map(r=>r.user_id)).size;
}

const groupRide = r => r.sessions?.length || r.groupRides?.length;
const dayOf = r => new Date(r.startedAt ?? r.date).toDateString();

export function awards({total, records, months, history=[]}, roads, saved=[], friends=0) {
  const values = {
    rides: total.count, roads, friends, months: months.size,
    hours: Math.floor(total.seconds/3600), km: Math.floor(total.metres/1000),
    longest: Math.floor(value(records.metres?.number)/1000), best:value(records.unlocks?.number),
    groups: history.filter(groupRide).length, commutes: history.filter(r=>r.commute).length,
    days: new Set(history.filter(r=>rideRoads(r)>0).map(dayOf)).size,
  };
  return badges.map(([name,detail,key,goal,reward],id) => [
    name, detail, saved.includes(id) ? Math.max(goal,values[key] || 0) : values[key] || 0, goal, reward,
  ]);
}

// Round once across all sections. The carried half point pays out on the next road.
export const roadXP = roads => Math.floor(value(roads)*3/2);
export function progression(stats, roads, saved=[], friends=0) {
  const list=awards(stats,roads,saved,friends);
  const ids=list.flatMap(([, , n, goal],i)=> n>=goal ? [i] : []);
  const bonus=ids.reduce((sum,i)=>sum+list[i][4],0);
  return {roads, ids, bonus, xp:roadXP(roads)+bonus, list};
}

// Pre-upgrade xpStart/xpEnd stored section counts, never bonus XP.
export function creditVerified(ride, entries) {
  const receipts=new Set(ride.verifiedLater??[]);
  let count=ride.roadsEnd??ride.roadsStart, adjustment=ride.roadAdjustment??0;
  for(const [id,xp] of entries) {
    if(receipts.has(id)) continue;
    receipts.add(id);
    adjustment+=xp-(roadXP(count+1)-roadXP(count));
    count++;
  }
  return {...ride,roadsEnd:count,roadAdjustment:adjustment,verifiedLater:[...receipts]};
}

export function rideRewards(ride, prior, after) {
  const startRoads = ride.roadsStart ?? ride.xpStart;
  const endRoads = ride.roadsEnd ?? ride.xpEnd;
  const start = progression(prior, startRoads ?? 0, ride.badgesStart);
  const end = progression(after, endRoads ?? startRoads ?? 0, start.ids);
  const earned=end.ids.filter(i=>!start.ids.includes(i)).map(i=>end.list[i]);
  const roads = Number.isFinite(startRoads) && Number.isFinite(endRoads)
    ? Math.max(0,roadXP(endRoads)-roadXP(startRoads)+(ride.roadAdjustment??0)) : 0;
  const bonus=end.bonus-start.bonus;
  return {start:start.xp, end:start.xp+roads+bonus, earned, roads, bonus};
}

export function awardDates(sorted) {
  const dates={}, months=new Set(), days=new Set();
  let metres=0, seconds=0;
  const v={rides:0,groups:0,commutes:0,longest:0,best:0};
  for (const r of sorted) {
    const date=new Date(r.startedAt??r.date);
    months.add(monthIndex(date));
    if (rideRoads(r)>0) days.add(dayOf(r));
    metres+=value(r.meters); seconds+=value(r.seconds);
    v.rides++;
    if (groupRide(r)) v.groups++;
    if (r.commute) v.commutes++;
    v.months=months.size; v.days=days.size;
    v.longest=Math.max(v.longest,value(r.meters)/1000);
    v.best=Math.max(v.best,value(rideRoads(r)));
    v.km=metres/1000; v.hours=seconds/3600;
    v.roads=r.roadsEnd??r.xpEnd;
    badges.forEach(([, , key, goal],i)=>{
      if(!dates[i] && v[key]>=goal && (key!=='roads'||(r.roadsStart??r.xpStart)<goal))
        dates[i]=date.toLocaleDateString();
    });
  }
  return dates;
}
