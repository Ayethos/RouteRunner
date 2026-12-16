import { Muxer, ArrayBufferTarget } from 'mp4-muxer';

// Baseline AVC. The first frame is PCM. Later frames skip unchanged 16x16
// blocks so this works offline on Hermes without a native video dependency.
class Bits {
  constructor(size = 128) {
    this.b = new Uint8Array(size);
    this.n = 0;
  }
  bit(x) {
    if (x) this.b[this.n >> 3] |= 128 >> (this.n % 8);
    this.n++;
  }
  put(x, count) {
    while (count) this.bit((x >> --count) & 1);
  }
  ue(x) {
    const k = Math.floor(Math.log2(x + 1));
    this.n += k;
    this.put(x + 1, k + 1);
  }
  align() {
    this.n = (this.n + 7) & ~7;
  }
  finish(header) {
    this.bit(1);
    this.align();
    const out = new Uint8Array(this.n / 8 + 128);
    let offset = 1,
      zeros = 0;
    out[0] = header;
    for (let i = 0; i < this.n / 8; i++) {
      const v = this.b[i];
      if (zeros === 2 && v < 4) {
        out[offset++] = 3;
        zeros = 0;
      }
      out[offset++] = v;
      zeros = v === 0 ? zeros + 1 : 0;
    }
    if (offset > out.length || this.n > this.b.length * 8) throw Error('Replay too complex');
    return out.subarray(0, offset);
  }
}
function config(w, h) {
  const s = new Bits();
  s.put(66, 8);
  s.put(192, 8);
  s.put(40, 8);
  s.ue(0);
  s.ue(0);
  s.ue(2);
  s.ue(1);
  s.bit(0);
  s.ue(w / 16 - 1);
  s.ue(h / 16 - 1);
  s.put(12, 4);
  const p = new Bits();
  p.ue(0);
  p.ue(0);
  p.put(0, 2);
  p.ue(0);
  p.ue(0);
  p.ue(0);
  p.put(0, 3);
  p.ue(0);
  p.ue(0);
  p.ue(0);
  p.put(4, 3);
  const a = s.finish(103),
    b = p.finish(104);
  return Uint8Array.from([1, 66, 192, 40, 255, 225, 0, a.length, ...a, 1, 0, b.length, ...b]).buffer;
}
const planes = [
  [34, 111, 182, 235],
  [130, 143, 165, 128],
  [128, 211, 77, 128],
];
export function movie(width, height) {
  const target = new ArrayBufferTarget();
  const mux = new Muxer({
    target,
    video: { codec: 'avc', width, height, frameRate: 24 },
    fastStart: 'in-memory',
  });
  const count = (width * height) / 256;
  let i = 0,
    size = 0;
  return {
    writeFrame(pixels, w, h, options, dirty) {
      const blocks = i ? Array.from(dirty).sort((a, b) => a - b) : Array.from({ length: count }, (_, j) => j);
      const stream = new Bits(1024 + blocks.length * 400);
      stream.ue(0);
      stream.ue(i ? 0 : 2);
      stream.ue(0);
      stream.put(i % 16, 4);
      if (!i) {
        stream.ue(0);
        stream.put(0, 2);
      } else stream.put(0, 3);
      stream.ue(0);
      stream.ue(1);
      let next = 0;
      for (const block of blocks) {
        if (i) stream.ue(block - next);
        next = block + 1;
        stream.ue(i ? 30 : 25);
        stream.align();
        const start = Math.floor(block / (w / 16)) * 16 * w + (block % (w / 16)) * 16;
        let pos = stream.n / 8;
        for (let plane = 0; plane < 3; plane++) {
          const step = plane ? 2 : 1,
            table = planes[plane];
          for (let y = 0; y < 16; y += step)
            for (let x = 0; x < 16; x += step) stream.b[pos++] = table[pixels[start + y * w + x]];
        }
        stream.n = pos * 8;
      }
      if (i && next < count) stream.ue(count - next);
      const nal = stream.finish(i ? 65 : 101),
        frame = new Uint8Array(4 + nal.length);
      new DataView(frame.buffer).setUint32(0, nal.length);
      frame.set(nal, 4);
      size += frame.length;
      if (size > 12000000) throw Error('Replay too large');
      mux.addVideoChunkRaw(
        frame,
        i ? 'delta' : 'key',
        Math.round((i * 1e6) / 24),
        41667,
        i
          ? undefined
          : {
              decoderConfig: { codec: 'avc1.42c028', codedWidth: w, codedHeight: h, description: config(w, h) },
            },
      );
      i++;
    },
    finish() {
      mux.finalize();
    },
    bytes() {
      return new Uint8Array(target.buffer);
    },
  };
}
