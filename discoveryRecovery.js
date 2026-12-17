// A carried tail gives the matcher context without making a stationary device
// submit the same fixes again on every interval.
export function discoveryWindow(samples, keepLast) {
  const tail = keepLast ? samples.slice(-3) : [];
  if (samples.length < 2 || samples.at(-1).context) return {tail};
  const first = samples[0], last = samples.at(-1);
  return {
    tail: tail.map(s => ({...s, context:true})),
    batch: {id: (first.rideId ?? 'free') + ':' + first.seconds + ':' + last.seconds, samples},
  };
}

function distanceToSegment(p,a,b) {
  const k=111195, x=k*Math.cos(p[1]*Math.PI/180);
  const dx=(b[0]-a[0])*x, dy=(b[1]-a[1])*k;
  const px=(p[0]-a[0])*x, py=(p[1]-a[1])*k;
  const t=Math.max(0, Math.min(1, (px*dx+py*dy)/(dx*dx+dy*dy || 1)));
  return Math.hypot(px-t*dx,py-t*dy);
}

// Use the returned road geometry, never a straight chord between GPS fixes.
export function uncovered(samples, matches) {
  const lines=matches.flatMap(m=>m.lines);
  let missing=0;
  for (const {point} of samples) {
    if (!lines.some(line=>line.some((p,i)=>i && distanceToSegment(point,line[i-1],p)<=22))) missing++;
  }
  for(let i=1;i<lines.length;i++){
    const tip=lines[i-1].at(-1);
    if(distanceToSegment(tip,lines[i][0],lines[i][0])>4) missing++;
  }
  return missing;
}

export function readyBatch(queue,now) {
  return queue.find(batch=>!batch.retryAt || batch.retryAt<=now);
}

// Retry a short/no match twice. Split the last attempt around a shared
// midpoint so one bad fix needn't invalidate the whole ride. Transport
// failures propagate to the persistent offline queue without consuming retries.
export async function resolveDiscovery(batch,request,now=Date.now) {
  const samples=batch.samples, tries=batch.tries || 0;
  const mid=Math.floor(samples.length/2);
  const chunks=tries===2 && samples.length>=5 ? [samples.slice(0,mid+1),samples.slice(mid)] : [samples];
  let result=[];
  for(const chunk of chunks) {
    try { result.push(...await request(chunk)); }
    catch(error) { if(!error.permanentBatchFailure) throw error; }
  }
  let missing=uncovered(samples,result);
  if(batch.best?.length && (!result.length || uncovered(samples,batch.best)<missing)) {
    result=batch.best;
    missing=uncovered(samples,result);
  }
  if(missing && tries<2) {
    return {retry:{...batch,tries:tries+1,best:result,retryAt:now()+(tries ? 30000 : 6000)}};
  }
  return {matched:result,rejected:missing>0};
}

// Cache keys per immutable segment so repeated overlap doesn't grow the map.
const keys=new WeakMap();
function key(line) {
  if(!keys.has(line)) {
    const a=JSON.stringify(line), b=JSON.stringify([...line].reverse());
    keys.set(line,a<b?a:b);
  }
  return keys.get(line);
}
export function appendUnique(lines, additions) {
  if(!additions.length)return lines;
  const known=new Set(lines.map(key)), fresh=[];
  for(const line of additions) {
    const id=key(line);
    if(known.has(id))continue;
    known.add(id);
    fresh.push(line);
  }
  return fresh.length ? lines.concat(fresh) : lines;
}
