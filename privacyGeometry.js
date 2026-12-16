const valid = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) &&
  Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90;
export const radii = [100, 250, 500, 1000];
export const validZones = zones => Array.isArray(zones) && zones.every(z =>
  valid(z?.point) && radii.includes(z.radius) && ['Home', 'Work', 'Custom'].includes(z.kind));

// Conservative projection for road segments, including antimeridian crossings.
const wrap = x => (x + 540) % 360 - 180;
export function hidden(zones, a, b = a, uncertainty = 0) {
  if (!zones || !valid(a) || !valid(b)) return true;
  return zones.some(({ point: [lon, lat], radius }) => {
    const limit = radius + uncertainty + 10; // allow for four-decimal pin rounding
    const y = (a[1] - lat) * 110000, dy = (b[1] - a[1]) * 110000;
    if (Math.min(y, y + dy) > limit || Math.max(y, y + dy) < -limit) return false;
    const scale = 110000 * Math.cos(Math.max(Math.abs(lat), Math.abs(a[1]), Math.abs(b[1])) * Math.PI / 180);
    const delta = wrap(b[0] - a[0]);
    const x = (wrap(a[0] + delta / 2 - lon) - delta / 2) * scale, dx = delta * scale;
    const t = Math.max(0, Math.min(1, -(x * dx + y * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(x + t * dx, y + t * dy) <= limit;
  });
}
export function protectedPlan(zones, route, meetup) {
  return !zones || (meetup && hidden(zones, meetup.point)) ||
    route?.waypoints?.some(p => hidden(zones, p)) ||
    route?.lines?.some(line => line.some((p, i) => hidden(zones, p, line[i - 1] ?? p))) || false;
}
export function publicLines(zones, lines) {
  if (!zones) return [];
  if (!zones.length) return lines;
  const result = [];
  for (const line of lines) {
    let part;
    for (let i = 1; i < line.length; i++) {
      if (hidden(zones, line[i - 1], line[i])) { part = null; continue; }
      if (!part) { part = [line[i - 1]]; result.push(part); }
      part.push(line[i]);
    }
  }
  return result;
}
