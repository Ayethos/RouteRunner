import { movie } from './ReplayVideo';
import { GIFEncoder } from 'gifenc';
import { fromByteArray } from 'base64-js';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';

// Only projected, privacy-clipped artwork enters the encoder. A new stroke never joins a previous one.
export async function replay(paths, story, video = false) {
  const width = video ? 720 : story ? 288 : 320,
    height = video ? (story ? 1280 : 720) : story ? 512 : 320;
  const palette = [
    [20, 20, 24],
    [255, 45, 149],
    [112, 220, 255],
    [255, 255, 255],
  ];
  const canvas = new Uint8Array(width * height);
  const encoder = video ? movie(width, height) : GIFEncoder();
  const frames = video ? 120 : 40,
    scale = video ? 2 : 1;
  let dirty = new Set(),
    cursor = new Set();
  function dot(target, x, y, r, c) {
    for (let j = -r; j <= r; j++)
      for (let i = -r; i <= r; i++)
        if (i * i + j * j <= r * r) {
          const a = Math.round(x) + i,
            b = Math.round(y) + j;
          if (a < 0 || b < 0 || a >= width || b >= height) continue;
          target[b * width + a] = c;
          if (video) {
            const k = (b >> 4) * (width / 16) + (a >> 4);
            dirty.add(k);
            if (target !== canvas) cursor.add(k);
          }
        }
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
          dot(
            canvas,
            width / 2 + scale * (-60 + i * 18 + x * 3),
            scale * ((story ? 72 : 15) + y * 3),
            scale,
            2,
          );
    }),
  );
  const segments = [];
  let total = 0;
  for (const path of paths) {
    let prev;
    for (const point of path.split(' ')) {
      const [a, b] = point.split(',').map(Number);
      const x = (a * width) / 320,
        y = height / 2 + 10 * scale + ((b - 122) * width) / 320;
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
  for (let frame = 0; frame <= frames; frame++) {
    const until = (total * frame) / frames;
    let x, y;
    for (; index < segments.length; index++) {
      const s = segments[index];
      const end = Math.min(s.length, until - s.start);
      for (let t = Math.max(0, (total * (frame - 1)) / frames - s.start); t <= end; t += 0.8)
        dot(canvas, s.x + (s.dx * t) / s.length, s.y + (s.dy * t) / s.length, 2 * scale, 1);
      x = s.x + (s.dx * end) / s.length;
      y = s.y + (s.dy * end) / s.length;
      if (end < s.length) break;
    }
    const pixels = canvas.slice();
    dot(pixels, x, y, 7 * scale, 3);
    dot(pixels, x, y, 5 * scale, 2);
    encoder.writeFrame(pixels, width, height, { palette, delay: frame === 40 ? 1500 : 100, repeat: 0 }, dirty);
    dirty = cursor;
    cursor = new Set();
    if (video && frame === frames)
      for (let n = 0; n < 23; n++) encoder.writeFrame(pixels, width, height, null, new Set());
    if (frame % 3 === 0) await new Promise((done) => setTimeout(done, 0));
  }
  encoder.finish();
  return encoder.bytes();
}
export async function shareReplay(paths, story, video = false) {
  const uri = FileSystem.cacheDirectory + 'JOYRYDE-' + Date.now() + (video ? '.mp4' : '.gif');
  try {
    const bytes = await replay(paths, story, video);
    await FileSystem.writeAsStringAsync(uri, fromByteArray(bytes), {
      encoding: FileSystem.EncodingType.Base64,
    });
    await Sharing.shareAsync(
      uri,
      video
        ? { mimeType: 'video/mp4', UTI: 'public.mpeg-4' }
        : { mimeType: 'image/gif', UTI: 'com.compuserve.gif' },
    );
  } finally {
    await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
  }
}
