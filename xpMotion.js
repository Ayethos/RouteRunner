import { rideRank } from './mapRiders';

// Give each crossed rank a moment at full width, even when the last point
// lands exactly on a threshold. Cap the total time for a multi-rank ride.
export function xpMotion(from, to) {
  if (!Number.isSafeInteger(from) || from < 0 || !Number.isSafeInteger(to) || to <= from) return null;
  const steps = [];
  let xp = from;
  while (xp < to) {
    const rank = rideRank(xp);
    const end = Math.min(to, rank.next?.xp ?? to);
    steps.push({ rank, end });
    xp = end;
  }
  const duration = Math.min(1400, 820 + (steps.length - 1) * 230);
  const finalRank = rideRank(to);
  return {
    duration,
    frame(ms) {
      if (ms >= duration) return finalRank;
      const position = Math.max(0, ms) / duration * steps.length;
      const index = Math.floor(position);
      const { rank, end } = steps[index];
      const fills = end === rank.next?.xp;
      const t = Math.min(1, (position - index) / (fills ? 0.86 : 1));
      const eased = t * (2 - t);
      const progress = rank.next && !(fills && t === 1)
        ? rank.progress + (1 - rank.progress) * (end - rank.xp) / (rank.next.xp - rank.xp) * eased
        : 1;
      return { ...rank, xp: rank.xp + Math.floor((end - rank.xp) * eased), progress };
    },
  };
}
