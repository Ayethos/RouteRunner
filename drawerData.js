export const garageEnabled=false;
export const sections = [
  [
    null,
    [
      ['explore', 'Explore'],
      ['routes', 'Routes'],
      ['rides', 'Ride History'],
    ],
  ],
  [
    'Social',
    [
      ['friends', 'Friends'],
      ['groups', 'Groups'],
    ],
  ],
  [
    'Personal',
    [
      ...(garageEnabled ? [['garage', 'Garage']] : []),
      ['awards', 'Achievements'],
    ],
  ],
  [
    null,
    [
      ['privacy', 'Privacy'],
      ['settings', 'Settings'],
      ['account', 'Account'],
    ],
  ],
];

export function nextRide(rooms, now) {
  const available = Object.entries(rooms || {}).filter(([, room]) => room && !room.archived);
  const live = available.find(([, room]) => room.live);
  if (live) return live;
  return available
    .filter(([, room]) => !room.started && Date.parse(room.departure) > now)
    .sort(([, a], [, b]) => Date.parse(a.departure) - Date.parse(b.departure))[0];
}

export function unreadTotal(counts) {
  return Object.values(counts || {}).reduce((n, v) => n + (Number.isSafeInteger(v) && v > 0 ? v : 0), 0);
}

export function awardKeys(list) {
  return list.filter(([, , value, goal]) => value >= goal).map(([name]) => name);
}
