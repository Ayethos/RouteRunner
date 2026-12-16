// Paired cubic boundaries traced from the two lanes of the JOYRYDE icon.
// Each section advances both edges together, preserving the tapered ends.
export const backdrop = '#111017';
export const roads = [
  'M-8 115 Q32 93 36 51 T61 -12 M36 51 Q88 76 119 35 L164 -10 M-9 14 L94 109 Q109 125 162 94 T248 71 L330 -6 M196 83 L171 50 L182 -9 M323 -10 L343 61 Q350 91 403 111 M374 95 Q349 138 347 182 T297 245 L243 272 M-9 252 C38 242 65 215 75 180 S112 124 134 112 M75 180 L-8 156 M347 182 L401 158',
  'M-9 314 Q25 291 51 300 T102 265 L126 226 M29 297 Q39 347 13 396 T29 481 L49 537 M16 391 Q56 392 66 421 M395 313 L338 274 L301 211 M338 274 Q354 292 335 335 T278 431 L246 412 M317 381 L398 358 M278 431 Q272 465 284 522 T239 599 L202 611 M284 522 L343 476 L398 480 M346 477 Q331 521 383 551 L409 567 M-10 566 Q73 595 88 563 T135 525',
  'M-8 635 L71 681 Q103 695 93 737 L68 863 M71 681 Q93 631 151 634 T230 588 M152 634 Q118 688 186 750 L222 860 M93 737 L153 712 M186 750 L246 737 Q275 736 282 668 L293 591 Q302 567 402 611 M284 654 L399 699 M247 737 Q291 785 399 756 M301 777 L274 855 M-9 745 L81 788 M340 682 Q319 724 372 763 L406 807',
];
const strokes = [
  [
    [32, 470, 57, 442],
    [89, 328, 130, 210, 203, 155, 109, 313, 143, 220, 212, 165],
    [287, 83, 404, 60, 435, 119, 295, 94, 391, 75, 423, 125],
    [469, 190, 356, 268, 252, 283, 453, 185, 338, 265, 223, 274],
    [355, 376, 439, 394, 530, 411, 329, 371, 399, 398, 530, 411],
  ],
  [
    [94, 433, 79, 428],
    [140, 303, 170, 210, 248, 165, 127, 301, 162, 200, 240, 155],
    [310, 122, 391, 109, 402, 142, 303, 111, 401, 92, 415, 137],
    [421, 191, 278, 252, 241, 247, 436, 204, 273, 276, 234, 257],
    [231, 239, 308, 185, 310, 179, 205, 243, 278, 194, 301, 177],
  ],
  [
    [310, 179, 301, 177],
    [280, 164, 207, 215, 162, 305, 285, 191, 216, 219, 173, 310],
    [131, 384, 188, 334, 209, 296, 149, 371, 189, 303, 205, 276],
    [313, 391, 438, 442, 530, 411, 317, 378, 428, 426, 530, 411],
  ],
];
function trace([start, ...curves]) {
  const rows = [start];
  for (const c of curves) {
    const a = rows.at(-1);
    for (let i = 1; i <= 40; i++) {
      const t = i / 40,
        u = 1 - t;
      rows.push(
        a.map((v, j) => {
          const k = (j > 1 ? 6 : 0) + (j % 2);
          return u * u * u * v + 3 * u * u * t * c[k] + 3 * u * t * t * c[k + 2] + t * t * t * c[k + 4];
        }),
      );
    }
  }
  return rows.map((row) => [0, 2].map((k) => row[k].toFixed(2) + ',' + row[k + 1].toFixed(2)));
}
const lanes = strokes.map(trace);
function ribbon(rows, begin, end) {
  if (end <= begin) return '';
  let path = 'M' + rows[begin][0];
  for (let i = begin + 1; i <= end; i++) path += 'L' + rows[i][0];
  for (let i = end; i >= begin; i--) path += 'L' + rows[i][1];
  return path + 'Z';
}
export const writeTime = 1200;
export function signatureAt(ms) {
  const t = Math.min(1, Math.max(0, (ms - 65) / (writeTime - 65)));
  const progress = t * t * (3 - 2 * t);
  const paths = [],
    tips = [];
  lanes.forEach((rows, i) => {
    // Draw both lanes together, then curl inward before the final flourish.
    const phase = (a, b) => Math.max(0, Math.min(1, (progress - a) / (b - a)));
    const curve = phase(0, 0.53),
      tail = phase(0.82, 1);
    const f = [
      0.75 * curve + 0.25 * tail,
      0.75 * curve + 0.25 * phase(0.53, 0.63),
      (2 * phase(0.63, 0.82) + tail) / 3,
    ][i];
    const last = Math.round((rows.length - 1) * f);
    if (last) paths.push(ribbon(rows, 0, last));
    if (f > 0 && f < 1 && last && !(i === 0 && progress >= 0.53 && progress <= 0.82))
      tips.push(ribbon(rows, Math.max(0, last - 3), last));
  });
  if (progress > 0) paths.push('M32 470 L57 442 L79 428 L94 433 Z');
  return { paths, tips, glow: Math.max(0, 1 - Math.abs(ms - writeTime) / 180) };
}
