// One version identifies the exact notice and the bundled Terms in this release.
// For a material change, allow the new version on the server before shipping it.
export const noticeVersion = '2026-12-29.2';
export const safetyRules = [
  ['Stay in control', 'A crash can cause serious injury or death. You alone are responsible for safe control of your vehicle. Obey road rules, speed limits and licence conditions.'],
  ['Park before using your phone', 'Set up before leaving. Don’t touch your phone while driving or riding, even at lights. Park safely and legally first.'],
  ['Trust the road over the app', 'Directions can be wrong. Obey signs and closures. Ignore unsafe or illegal directions.'],
  ['Group rides share your location', 'Joining shares your pin with ride participants near the meetup and during the ride, even in Ghost Mode. Privacy zones still hide your pin. Leave or end the ride to stop sharing.'],
  ['Ride at your own pace', 'JOYRYDE does not condone speeding, racing or illegal driving. Never take risks for XP, road unlocks or keeping up with a group.'],
];

export function receiptKey(user) {
  return 'joyryde.safety:' + (user || 'guest');
}

function validReceipt(row, user) {
  return row?.version === noticeVersion && row.user_id === user &&
    typeof row.accepted_at === 'string' && Number.isFinite(Date.parse(row.accepted_at));
}

async function cacheReceipt(store, user, row) {
  // A signed-in receipt is already durable on the server. A guest has no other copy.
  try {
    await store.setItem(receiptKey(user), JSON.stringify(row));
  } catch (error) {
    if (!user) throw error;
  }
}

async function serverReceipt(store, user, request, insert) {
  const table = 'rider_safety_acceptances';
  const path = insert ? table :
    table + '?select=user_id,version,accepted_at&user_id=eq.' + encodeURIComponent(user) +
    '&version=eq.' + encodeURIComponent(noticeVersion);
  const result = await request(path, insert ? 'POST' : 'GET',
    insert ? { user_id: user, version: noticeVersion } : undefined);
  // Another device or a retry after a lost response must preserve the first timestamp.
  if (insert && result.status === 409 && result.data?.code === '23505')
    return serverReceipt(store, user, request, false);
  if (!result.ok || !Array.isArray(result.data)) throw Error('Safety receipt unavailable');
  if (!insert && result.data.length === 0) return false;
  if (result.data.length !== 1 || !validReceipt(result.data[0], user))
    throw Error('Invalid safety receipt');
  await cacheReceipt(store, user, result.data[0]);
  return true;
}

export async function hasAccepted(store, user, request) {
  let row;
  try { row = JSON.parse(await store.getItem(receiptKey(user))); }
  catch { /* An unreadable local receipt is never treated as acceptance. */ }
  if (validReceipt(row, user)) return true;
  return user ? serverReceipt(store, user, request, false) : false;
}

export async function acceptSafety(store, user, request) {
  if (user) {
    if (!await serverReceipt(store, user, request, true)) throw Error('Missing safety receipt');
    return;
  }
  await cacheReceipt(store, null, {
    user_id: null, version: noticeVersion, accepted_at: new Date().toISOString(),
  });
}

// Only a recording owned by this identity may defer the prompt. A stale draft
// can be saved, but never authorises a fresh ride or writes a receipt.
export async function hasUnfinishedRide(store, user) {
  const owner = user ? 'trail:account:v1:' + user : 'trail:guest:v1';
  const keys = ['active-ride:v1', 'pending-ride-save:v1']
    .flatMap(key => [key, key + ':parked:' + owner]);
  return (await store.multiGet(keys)).some(([, raw]) => {
    try {
      const ride = JSON.parse(raw);
      return ride?.owner === owner && Number.isFinite(ride.startedAt) && ride.startedAt > 0;
    } catch { return false; }
  });
}
