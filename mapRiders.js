export const ROAD_RANKS = [
  { name: 'Squid', xp: 0, color: '#00F51A' },
  { name: 'L-Plate Legend', xp: 100, color: '#62FF00' },
  { name: 'Servo Regular', xp: 300, color: '#A4FF00' },
  { name: 'Sunday Menace', xp: 650, color: '#D6FF00' },
  { name: 'Curb Goblin', xp: 1150, color: '#FFF700' },
  { name: 'Detour Dealer', xp: 1850, color: '#FFBD00' },
  { name: 'Dead End Magnet', xp: 2800, color: '#FF9000' },
  { name: 'Backroad Bandit', xp: 4100, color: '#FF6100' },
  { name: 'Hinterland Hooligan', xp: 5800, color: '#FF3B26' },
  { name: 'Canyon Creature', xp: 8000, color: '#D58A50' },
  { name: 'Oracle', xp: 11000, color: '#C0CAD8' },
  { name: 'Freeroamer', xp: 15000, color: '#FFD34F' },
];

export function rideRank(xp) {
  const index = ROAD_RANKS.reduce((level, rank, position) => rank.xp <= xp ? position : level, 0);
  const rank = ROAD_RANKS[index];
  const next = ROAD_RANKS[index + 1];
  const progress = next ? (xp - rank.xp) / (next.xp - rank.xp) : 1;
  return { ...rank, xp, level: index + 1, next, progress };
}

export function cardRank(card) {
  if (Number.isInteger(card?.xp) && card.xp >= 0) return rideRank(card.xp);
  const level = card?.rank_level;
  const tier = Number.isInteger(level) && ROAD_RANKS[level - 1];
  // Level-only cards do not disclose XP. A tier's lower bound isn't the rider's score.
  return tier ? { name: tier.name, color: tier.color, level } : null;
}

// A room can include non-friends. Use only accepted member data, and don't
// attach an old XP total to a level that has since changed on the server.
export function roomMemberCard(member, ownLevel, friend) {
  if (!member.accepted) return { handle: member.handle };
  const card = member.self && ownLevel ? { ...member, rank_level: ownLevel } : member;
  if (!friend || member.self) return card;
  const friendRank = cardRank(friend);
  const rank = cardRank(card) ?? friendRank;
  return { ...card, display_name: friend.display_name, rank_level: rank?.level,
    xp: rank?.level === friendRank?.level ? friendRank?.xp : undefined };
}

export function riderInitials(pin) {
  const name = pin.display_name?.trim() || pin.handle || '';
  const parts = name.match(/[\p{L}\p{N}]+/gu) || [];
  if (!parts.length) return '?';
  const first = word => Array.from(word)[0];
  return (first(parts[0]) + (parts.length > 1 ? first(parts.at(-1)) : '')).toUpperCase();
}

// One in-memory cache per sharing session. Only reuse an image after the server
// confirms the same rider and approved revision in the current visible pin set.
export function pinPhotos() {
  let cache = new Map();
  return {
    versions: () => Object.fromEntries([...cache].map(([id, photo]) => [id, photo.revision])),
    clear: () => cache.clear(),
    resolve(rows) {
      const next = new Map();
      const pins = rows.map(pin => {
        const { user_id: id, avatar_revision: revision } = pin;
        const old = cache.get(id);
        const jpeg = revision && (pin.avatar_jpeg || (old?.revision === revision ? old.jpeg : null));
        if (jpeg) next.set(id, { revision, jpeg });
        return { ...pin, avatar_jpeg: jpeg || null };
      });
      cache = next;
      return pins;
    },
  };
}

// Fan out nearby riders without changing the GPS points used for distances or navigation.
export function markerOffsets(pins, zoom, distM, here) {
  const offsets = [];
  const sorted = pins.map((pin, i) => ({ pin, i })).sort((a, b) => a.pin.user_id.localeCompare(b.pin.user_id));
  for (const { pin, i } of sorted) {
    if (offsets[i]) continue;
    const spacing = Math.max(4, 44 * 156543 * Math.cos(pin.lat * Math.PI / 180) / 2 ** zoom);
    const near = sorted.filter(({ pin: other, i: j }) => !offsets[j] &&
      (i === j || distM([pin.lon, pin.lat], [other.lon, other.lat]) < spacing));
    // Reserve the centre for the local rider, including at a shared meetup.
    const besideMe = here && near.some(({pin: p}) => distM([p.lon, p.lat], here) < spacing);
    const columns = Math.min(4, near.length);
    const rows = Math.ceil(near.length / columns);
    near.forEach(({ i: j }, index) => {
      const row = Math.floor(index / columns);
      const count = Math.min(columns, near.length - row * columns);
      offsets[j] = {
        x: (index % columns - (count - 1) / 2) * 46,
        y: besideMe ? -(row + 1) * 52 : (row - (rows - 1) / 2) * 46,
        crowded: Boolean(besideMe) || near.length > 1,
      };
    });
  }
  return offsets;
}
