// Sharing authority is intentionally memory-only. A cold task can record, never resume sharing.
export function groupChannel(owner, started, enabled) {
  let listener;
  return {
    subscribe(send) {
      listener = send;
      return () => { if (listener === send) listener = null; };
    },
    async deliver(session, locations) {
      if (!listener || !enabled() || session.owner !== owner || session.startedAt !== started()) return;
      const newest = locations.reduce((a,b) => b.timestamp > a.timestamp ? b : a);
      const { longitude, latitude, accuracy, speed, heading } = newest.coords || {};
      const age = Date.now() - newest.timestamp;
      if (!(age >= 0 && age < 5000)) return;
      const valid = accuracy > 0 && accuracy <= 35 && Number.isFinite(longitude) &&
        Number.isFinite(latitude) && Math.abs(longitude)<=180 && Math.abs(latitude)<=90;
      await listener(valid ? { point:[longitude, latitude], accuracy, speed, heading, timestamp:newest.timestamp } : null);
    },
  };
}

// Repeated high readings support a peak. Never make a single spike a personal record.
export function speedSample(state, loc) {
  const {speed, accuracy} = loc.coords;
  if (!Number.isFinite(speed) || speed<0 || speed>115 || !(accuracy>0 && accuracy<=30)) return null;
  const dt=(loc.timestamp-state.time)/1000;
  if (dt<=0) return null;
  const prior=state.value;
  state.time=loc.timestamp;
  state.value=speed;
  const consistent = dt<=5 && Math.abs(prior-speed)<=Math.max(4,Math.min(12,dt*7));
  return {speed, confirmed:consistent ? Math.max(prior,speed) : 0};
}

export function routeEvidence(state, fix, match, gap) {
  if (gap>8) state.count=0;
  const {accuracy,speed,heading}=fix;
  const diff=Math.abs((heading-match.bearing+540)%360-180);
  const diverging=speed>=5 && accuracy<=15 && Number.isFinite(heading) && heading>=0 && heading<360 && diff>55;
  const away = match.distance>Math.max(48,accuracy*2.4) ||
    (accuracy<=12 && speed>=5 && match.distance>Math.max(25,accuracy*2.5)) ||
    (diverging && match.distance>Math.max(17,accuracy*1.6));
  // Coarse fixes cannot prove an exit, but an obviously distant fix mustn't advance the route.
  if (!away || accuracy>25) state.count=0;
  else if (!state.count || fix.timestamp-state.at>=650) {
    state.count=(state.count||0)+1;
    state.at=fix.timestamp;
  }
  return {away, reroute:state.count>=3};
}

export function arrivalConfirmed(state,fix,progress,total,finishDistance,stops,loop) {
  if (finishDistance>60 && progress>30) state.left=true;
  const near=stops<=1 && fix.accuracy<=25 && progress>=total-30 && finishDistance<=30 &&
    (!loop || state.left);
  if (!near) { state.first=null; return false; }
  if (state.first==null || fix.timestamp-state.first>6000) state.first=fix.timestamp;
  return fix.timestamp-state.first>=800;
}

// Compare observed progress with the provider's time for the same stretch.
// Only a modest, bounded correction is carried into the upcoming legs.
export function paceFactor(state, time, scheduled) {
  if (!Number.isFinite(scheduled)) return 1;
  if (!state.start || time-state.last>12000 || scheduled>state.scheduled+8) {
    state.start=time;
    state.scheduled=scheduled;
  }
  state.last=time;
  const elapsed=(time-state.start)/1000;
  const covered=state.scheduled-scheduled;
  if (elapsed>=30 && (covered>=12 || elapsed>=90)) {
    if (covered>=12) {
      const ratio=Math.min(1.45,Math.max(.85,elapsed/covered));
      state.factor=.65*(state.factor||1)+.35*ratio;
    }
    state.start=time;
    state.scheduled=scheduled;
  }
  return state.factor||1;
}

export function interceptMeters(pin,match,total) {
  if (!pin.moving || match.distance>55 || !Number.isFinite(match.meters) || !(total>0)) return null;
  if (![pin.bearing,match.bearing].every(x=>Number.isFinite(x)&&x>=0&&x<360) ||
      !(match.distance>=0 && match.distance<=30) || match.meters<0 || match.meters>=total ||
      !Number.isFinite(total) ||
      Math.abs((pin.bearing-match.bearing+540)%360-180)>70) return null;
  return Math.min(total,match.meters+450);
}
