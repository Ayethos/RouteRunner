import { GIFEncoder } from 'gifenc';
import { fromByteArray } from 'base64-js';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';

// Only projected, privacy-clipped artwork enters the encoder. A new stroke never joins a previous one.
export async function replay(paths, story) {
  const width = story ? 288 : 320,
    height = story ? 512 : 320;
  const palette = [
    [20, 20, 24],
    [255, 45, 149],
    [112, 220, 255],
    [255, 255, 255],
  ];
  const canvas = new Uint8Array(width * height);
  const encoder = GIFEncoder();
  function dot(target, x, y, r, c) {
    for (let j = -r; j <= r; j++)
      for (let i = -r; i <= r; i++)
        if (i * i + j * j <= r * r) target[(Math.round(y) + j) * width + Math.round(x) + i] = c;
  }
  const logo = [
    [7, 2, 2, 2, 2, 18, 12],
    [14, 17, 17, 17, 17, 17, 14],
    [17, 17, 10, 4, 4, 4, 4],
    [30, 17, 17, 30, 20, 18, 17],
    [17, 17, 10, 4, 4, 4, 4],
    [30, 17, 17, 17, 17, 17, 30],
    [31, 16, 16, 30, 16, 16, 31],
  ];
  logo.forEach((letter, i) =>
    letter.forEach((row, y) => {
      for (let x = 0; x < 5; x++)
        if (row & (16 >> x))
          dot(canvas, width / 2 - 60 + i * 18 + x * 3, story ? 72 + y * 3 : 15 + y * 3, 1, 2);
    }),
  );
  const segments = [];
  let total = 0;
  for (const path of paths) {
    let prev;
    for (const point of path.split(' ')) {
      const [a, b] = point.split(',').map(Number);
      const x = (a * width) / 320,
        y = height / 2 + 10 + ((b - 122) * width) / 320;
      if (prev) {
        const dx = x - prev.x,
          dy = y - prev.y,
          length = Math.hypot(dx, dy);
        if (length) {
          segments.push({ ...prev, dx, dy, length, start: total });
          total += length;
        }
      }
      prev = { x, y };
    }
  }
  if (!total) throw Error('Empty route');
  let index = 0;
  for (let frame = 0; frame <= 40; frame++) {
    const until = (total * frame) / 40;
    let x, y;
    for (; index < segments.length; index++) {
      const s = segments[index];
      const end = Math.min(s.length, until - s.start);
      for (let t = Math.max(0, (total * (frame - 1)) / 40 - s.start); t <= end; t += 0.8)
        dot(canvas, s.x + (s.dx * t) / s.length, s.y + (s.dy * t) / s.length, 2, 1);
      x = s.x + (s.dx * end) / s.length;
      y = s.y + (s.dy * end) / s.length;
      if (end < s.length) break;
    }
    const pixels = canvas.slice();
    dot(pixels, x, y, 7, 3);
    dot(pixels, x, y, 5, 2);
    encoder.writeFrame(pixels, width, height, { palette, delay: frame === 40 ? 1500 : 100, repeat: 0 });
    if (frame % 3 === 0) await new Promise((done) => setTimeout(done, 0));
  }
  encoder.finish();
  return encoder.bytes();
}
export async function shareReplay(paths, story) {
  const uri = FileSystem.cacheDirectory + 'JOYRYDE-' + Date.now() + '.gif';
  try {
    const bytes = await replay(paths, story);
    await FileSystem.writeAsStringAsync(uri, fromByteArray(bytes), {
      encoding: FileSystem.EncodingType.Base64,
    });
    await Sharing.shareAsync(uri, { mimeType: 'image/gif', UTI: 'com.compuserve.gif' });
  } finally {
    await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
  }
}
