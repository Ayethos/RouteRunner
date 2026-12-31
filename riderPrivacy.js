// App instances are keyed by the same owner as the existing trail and ride records.
export function localKeys(owner) {
  if (!owner) throw Error('Missing rider');
  return {
    RIDES_KEY: 'rides:v2:' + owner,
    ROUTES_KEY: 'routes:v2:' + owner,
    QUICK_PLACES_KEY: 'quick-places:v2:' + owner,
    DISCOVERY_PERMISSION_KEY: 'discovery-permission:v2:' + owner,
  };
}

export function ownedRides(raw, owner) {
  const rows = JSON.parse(raw ?? '[]');
  if (!Array.isArray(rows)) throw Error('Unreadable ride archive');
  return rows.filter((r) => r && r.owner === owner);
}

// A per-account archive must never be filtered and written back with fewer
// rows if a future release changes the owner format. Keep the original intact.
export function readRiderArchive(raw, owner) {
  const rows = JSON.parse(raw ?? '[]');
  if (!owner || !Array.isArray(rows) || rows.some(row=>row?.owner!==owner || (row.deletedAt != null && !Number.isFinite(row.deletedAt)))) {
    throw Error('Cannot verify ride history for this account');
  }
  return rows;
}

// Serialize account switches and deletion. Commit the new copy before removing
// the old one. A crash between the two writes must never duplicate a ride.
let migration = Promise.resolve();
export function migrateRides(store, owner) {
  const job = migration.then(async () => {
    const key = localKeys(owner).RIDES_KEY;
    const raw = await store.getItem('rides:v1');
    if (!raw) return;
    const mine = ownedRides(raw, owner);
    if (!mine.length) return;
    const current = readRiderArchive(await store.getItem(key), owner);
    const identity = (r) =>
      r.startedAt == null ? 'saved:' + r.date : 'started:' + r.startedAt;
    const seen = new Set(current.map(identity));
    const merged = current.concat(mine.filter((r) => !seen.has(identity(r))));
    const encoded = JSON.stringify(merged);
    await store.setItem(key, encoded);
    if (await store.getItem(key) !== encoded) throw Error('History migration could not be verified');
    await store.setItem(
      'rides:v1',
      JSON.stringify(JSON.parse(raw).filter((r) => r?.owner !== owner)),
    );
  });
  migration = job.catch(() => {});
  return job;
}

export function consentSince(raw) {
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

export function permittedFix(fix, since, start) {
  return (
    since != null &&
    Number.isFinite(start) &&
    fix.timestamp >= Math.max(start, since) &&
    fix.discoveryEnabled !== false
  );
}

export function rideBatches(pending) {
  return pending.filter((batch) => {
    const id = batch?.samples?.[0]?.rideId;
    return (
      Number.isFinite(id) &&
      id > 0 &&
      batch.samples.every((s) => s.rideId === id)
    );
  });
}

export async function purgeRider(store, secure, files, id) {
  if (!id) throw Error('Missing rider');
  const owner = 'trail:account:v1:' + id;
  await migrateRides(store, owner);
  const keys = localKeys(owner);
  const rides = ownedRides(await store.getItem(keys.RIDES_KEY), owner);
  const profileKey = 'rider-profile:v1:' + id;
  const profile = JSON.parse((await store.getItem(profileKey)) || '{}');
  const remove = [
    owner,
    profileKey,
    ...Object.values(keys),
    ...(await store.getAllKeys()).filter(k=>k.startsWith(keys.RIDES_KEY+':detail:')),
    ...[
      'experience:v1:',
      'recent-places:v1:',
      'navigation:v1:',
      'ride-diagnostics:v1:',
      'voice:',
      'tolls:',
      'rideCard:',
    ].map((k) => k + owner),
    ...[
      'joyryde.route-push:',
      'verified-handle:v1:',
      'joyryde.safety:',
      'joyryde.skipFriendPrompt:v1:',
      'joyryde.encounters:',
      'rider-dashboard:v1:',
      'drawer:awards:',
    ].map((k) => k + id),
  ];
  for(const key of ['active-ride:v1','pending-ride-save:v1']){
    for(const slot of [key,key+':parked:'+owner]){
      const entry=JSON.parse(await store.getItem(slot)??'null');
      if(entry?.owner!==owner)continue;
      const prefix='active-ride:v1:'+entry.startedAt;
      remove.push(slot,...(await store.getAllKeys()).filter(k=>k===prefix||k.startsWith(prefix+':')));
    }
  }
  const claim = JSON.parse(
    (await store.getItem('trail:legacy-claim:v1')) || 'null',
  );
  if (claim?.accountId === id)
    remove.push('trail:legacy-claim:v1', 'trail:matched:v1');
  const paths = rides
    .map((r) => r.photoFile)
    .filter(
      (f) =>
        typeof f === 'string' &&
        /^ride-memory-(?:started|saved)-\d+-\d+\.jpg$/.test(f),
    );
  if (/^rider-avatar-\d+\.(jpg|png|webp|heic)$/.test(profile?.photo))
    paths.push(profile.photo);
  for (const path of paths)
    await files.deleteAsync(files.documentDirectory + path, {
      idempotent: true,
    });
  for (const suffix of ['', '.overlay'])
    await secure.deleteItemAsync('privacy.v1.' + id + suffix);
  await store.multiRemove(remove);
}
