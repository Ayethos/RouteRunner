// One local checkpoint per rider. Never retain a ride ID, route, timestamp or error.
const stages = {
  finishing: 'Finishing ride',
  stopped: 'Recording stopped',
  prepared: 'Summary prepared',
  saved: 'Saved to History',
  shown: 'Saved to History',
  deleted: 'Moved to Deleted rides',
};
const known = (table, key) => typeof key === 'string' && Object.prototype.hasOwnProperty.call(table, key);

export function rideDiagnostics(store, owner) {
  const key = typeof owner === 'string' && owner ? 'ride-diagnostics:v1:' + owner : null;
  let latest = null;
  let writes = Promise.resolve();
  return {
    record(stage) {
      if (!key || !known(stages, stage)) return writes;
      latest = stage;
      // Keep async writes in order. No failure here should interrupt saving or navigation.
      writes = writes.then(() => store.setItem(key, stage)).catch(() => {});
      return writes;
    },
    async read() {
      if (!key || latest) return latest;
      try {
        const saved = await store.getItem(key);
        return latest ?? (known(stages, saved) ? saved : null);
      } catch {
        return latest;
      }
    },
  };
}

const gpsStates = {denied:'Permission denied', unavailable:'Unavailable', waiting:'Waiting for GPS', ready:'Ready'};
const recordingStates = {
  idle:'Idle', recording:'Recording', saving:'Saving', pending:'Save pending',
  interrupted:'Interrupted', recoveryFailed:'Recovery failed',
};
const versionNumber = value => (typeof value === 'string' || typeof value === 'number') &&
  /^\d{1,10}(\.\d{1,10}){0,3}$/.test(value) ? String(value) : 'unknown';

// Explicit fields only. Both the preview and the draft use this same text.
export function diagnosticsPreview({version, build, os, system, gps, recording, stage}) {
  const platform = os === 'ios' ? 'iOS' : os === 'android' ? 'Android API' : 'OS';
  const recap = stage === 'shown' ? 'Shown' : stage === 'deleted' ? 'Not applicable' : 'Unconfirmed';
  return [
    'JOYRYDE ' + versionNumber(version) + ' (build ' + versionNumber(build) + ')',
    platform + ' ' + versionNumber(system),
    'GPS · ' + (known(gpsStates, gps) ? gpsStates[gps] : 'Unknown'),
    'Recording · ' + (known(recordingStates, recording) ? recordingStates[recording] : 'Unknown'),
    'Last save · ' + (known(stages, stage) ? stages[stage] : 'Unknown'),
    'Recap · ' + recap,
  ].join('\n');
}
