// Deleted rides share the account's atomic archive and detail references.
// The deadline is absolute and is never extended by matching, restarts or retries.
export const recoveryWindow = 24 * 60 * 60 * 1000;

export function partitionRides(rows, now = Date.now()) {
  const history=[], deleted=[], expired=[];
  for (const ride of rows) {
    if (ride.deletedAt == null) history.push(ride);
    else if (Number.isFinite(ride.deletedAt) && ride.deletedAt + recoveryWindow > now) deleted.push(ride);
    else expired.push(ride);
  }
  deleted.sort((a,b)=>b.deletedAt-a.deletedAt);
  return {history, deleted, expired};
}

function sameRide(a,b) {
  return a.owner === b.owner && (a.startedAt != null ? a.startedAt === b.startedAt
    : b.startedAt == null && a.date === b.date);
}

export function deleteRecording(rows, target, now = Date.now()) {
  return rows.map(row => sameRide(row,target) && row.deletedAt == null ? {...row,deletedAt:now} : row);
}

export function restoreRecording(rows, target, now = Date.now()) {
  return rows.map(row => {
    if (!sameRide(row,target) || target.deletedAt !== row.deletedAt || !Number.isFinite(row.deletedAt) ||
        now >= row.deletedAt + recoveryWindow) return row;
    const {deletedAt,...ride} = row;
    return ride;
  });
}

export function addRecording(rows, summary, now = Date.now()) {
  if (rows.some(row=>sameRide(row,summary)) ||
      (summary.deletedAt != null && summary.deletedAt + recoveryWindow <= now)) return rows;
  return [summary,...rows];
}

// Every normal archive update must retain each pre-existing recording and
// deletion deadline. Only a specific user action can move a ride into or out
// of Deleted rides. Expiry is based exclusively on the explicit deletion time.
export function protectHistory(previous, next, owner, now, intent = {}) {
  const index = new Map();
  const id = row => row.startedAt == null ? 'saved:'+row.date : 'started:'+row.startedAt;
  for (const row of next) {
    if (!owner || row.owner !== owner) throw Error('Wrong rider');
    const key = id(row);
    if (!index.has(key)) index.set(key,[]);
    index.get(key).push(row);
  }
  for (const row of previous) {
    if (row.owner !== owner) throw Error('Wrong rider');
    if (row.deletedAt != null && !Number.isFinite(row.deletedAt)) throw Error('Invalid recovery time');
    if (row.deletedAt != null && row.deletedAt + recoveryWindow <= now) continue;
    const saved = index.get(id(row))?.pop();
    if (!saved) throw Error('A saved ride is missing from the update');
    if (saved.deletedAt === row.deletedAt) continue;
    if (intent.remove && sameRide(intent.remove,row) && row.deletedAt == null && Number.isFinite(saved.deletedAt)) continue;
    if (intent.restore && sameRide(intent.restore,row) && intent.restore.deletedAt === row.deletedAt && saved.deletedAt == null) continue;
    throw Error('Unexpected change to ride recovery status');
  }
}
