// Durable batch rows are the journal. A new JS runtime rebuilds its pending
// index once, including rows from older versions or an interrupted write.
export function batchJournal(storage) {
  let current;
  function session(prefix) {
    if (!current || current.prefix !== prefix) {
      current = {prefix, pending:new Set(), scan:null};
    }
    return current;
  }
  return {
    async append(prefix, key, samples) {
      await storage.setItem(key, JSON.stringify(samples));
      session(prefix).pending.add(key);
    },
    async pending(prefix, consumed) {
      const state=session(prefix);
      if (!state.scan) state.scan=storage.getAllKeys().then(keys=>{
        for (const key of keys)
          if (key===prefix||key.startsWith(prefix+':batch:')) state.pending.add(key);
      }).catch(error=>{state.scan=null;throw error});
      await state.scan;
      const keys=[];
      for(const key of state.pending) {
        if(consumed.has(key)) state.pending.delete(key);
        else keys.push(key);
      }
      return keys;
    },
    invalidate(){current=null}
  };
}

const fields=['line','telemetry','unlockLines','recordingBreaks','discoveryBreaks','appliedMatchBatches','verifiedLater'];
// The summary list is the commit point. No old detail is overwritten before
// committing it. Inline v2 rows remain readable and migrate on the next save.
export function rideArchive(storage,key,owner) {
  const prefix=key+':detail:';
  const cache=new WeakMap();
  let generation=0;
  function remember(row,ref) {
    if(row.line && typeof row.line==='object')
      cache.set(row.line,{ref,values:fields.map(f=>row[f])});
  }
  async function read(summaries) {
    const rides=[];
    for(let i=0;i<summaries.length;i+=16){
      const page=summaries.slice(i,i+16);
      const keys=page.map(r=>r.detailKey).filter(Boolean);
      if(keys.some(k=>typeof k!=='string'||!k.startsWith(prefix))) throw Error('Invalid detail reference');
      const values=new Map(keys.length?await storage.multiGet(keys):[]);
      for (const summary of page) {
        if(summary.owner!==owner) throw Error('Wrong owner');
        const {detailKey,...ride}=summary;
        if(detailKey){
          const data=JSON.parse(values.get(detailKey)||'null');
          if(!data||data.owner!==owner||data.id!==(ride.startedAt??ride.date))throw Error('Missing ride detail');
          for(const field of fields)if(field in data)ride[field]=data[field];
          remember(ride,detailKey);
        }
        rides.push(ride);
      }
    }
    return rides;
  }
  async function save(rows,previous) {
    const summaries=[], live=new Set();
    const nonce=Date.now()+'-'+(++generation)+'-'+Math.random().toString(36).slice(2);
    const remove=new Set(previous.map(r=>r.detailKey).filter(k=>k?.startsWith(prefix)));
    let batch=[];
    for(const row of rows) {
      if(row.owner!==owner)throw Error('Wrong owner');
      const meta={...row};
      for(const field of fields)delete meta[field];
      const old=cache.get(row.line);
      if(old && remove.has(old.ref) && fields.every((field,i)=>row[field]===old.values[i]) && !live.has(old.ref)){
        meta.detailKey=old.ref;
      }else{
        const data={owner,id:row.startedAt??row.date};
        for(const field of fields)data[field]=row[field];
        meta.detailKey=prefix+nonce+'-'+summaries.length;
        batch.push([meta.detailKey,JSON.stringify(data)]);
      }
      summaries.push(meta);
      live.add(meta.detailKey);
      if(batch.length===16){await storage.multiSet(batch);batch=[]}
    }
    if(batch.length)await storage.multiSet(batch);
    const serialized=JSON.stringify(summaries);
    await storage.setItem(key,serialized);
    // Keep the previous detail files until the new index can be read back.
    if ((await storage.multiGet([key]))[0]?.[1] !== serialized) throw Error('Could not verify ride index');
    rows.forEach((r,i)=>remember(r,summaries[i].detailKey));
    const stale=[...remove].filter(k=>!live.has(k));
    if(stale.length)await storage.multiRemove(stale).catch(()=>{});
  }
  // A maintenance downgrade writes a complete inline v2 list first. The
  // split representation stays recoverable if serialization or storage fails.
  async function restoreInline(summaries) {
    const rows=await read(summaries);
    await storage.setItem(key,JSON.stringify(rows));
    const keys=summaries.map(r=>r.detailKey).filter(Boolean);
    if(keys.length)await storage.multiRemove(keys);
  }
  return {read,save,restoreInline};
}

// Canonical orientation makes replay safe across devices and interrupted sync.
function shape(line) {
  const a=JSON.stringify(line), b=JSON.stringify([...line].reverse());
  return a<b?a:b;
}
export function* backupChanges(local,remote,limit=160) {
  const ids=new Set(remote.road_ids), shapes=new Set(remote.lines.map(shape));
  let lines=[], keys=[], bytes=0;
  for (const line of local.lines) {
    const value=shape(line);
    if(shapes.has(value))continue;
    shapes.add(value);
    if(lines.length&&(lines.length>=limit||bytes+value.length>256000)){
      yield {in_lines:lines,in_road_ids:[]};lines=[];bytes=0;
    }
    lines.push(JSON.parse(value));bytes+=value.length;
  }
  for(const id of local.roadIds) {
    if(ids.has(id))continue;
    keys.push(id);ids.add(id);
    if(keys.length>=limit){yield {in_lines:lines,in_road_ids:keys};lines=[];keys=[]}
  }
  if(keys.length||lines.length)yield {in_lines:lines,in_road_ids:keys};
}
export async function readBackup(fetchPage) {
  const data={lines:[],road_ids:[]};
  let stamp;
  for(let offset=0;;offset+=160){
    const page=await fetchPage(offset);
    if(!page && !offset)return null;
    if(!page?.stamp||(offset && stamp!==page.stamp))throw Error('Backup changed. Retry sync.');
    stamp=page.stamp;
    data.lines.push(...page.lines);data.road_ids.push(...page.road_ids);
    if(!page.more)return data;
    if(page.lines.length+page.road_ids.length===0)throw Error('No progress');
  }
}
