import { deflateSync, crc32 } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0);
  return b;
}

function chunk(type, data) {
  const input = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([u32(data.length), input, u32(crc32(input))]);
}

function roundedRect(px, py, cx, cy, hw, hh, r) {
  const dx = Math.abs(px - cx) - (hw - r);
  const dy = Math.abs(py - cy) - (hh - r);
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
}

function rot(px, py, cx, cy, deg) {
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a), s = Math.sin(a);
  const x = px - cx, y = py - cy;
  return [cx + x * c - y * s, cy + x * s + y * c];
}

function segDist(px, py, ax, ay, bx, by) {
  const vx = bx - ax, vy = by - ay;
  const wx = px - ax, wy = py - ay;
  const t = Math.max(0, Math.min(1, (wx * vx + wy * vy) / (vx * vx + vy * vy)));
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
}

// Clean bold "7" SDF centered inside the front card
function inSeven(x, y) {
  const top = segDist(x, y, -0.32, -0.38, 0.34, -0.38) < 0.095;
  const stem = segDist(x, y, 0.30, -0.36, -0.10, 0.42) < 0.098;
  return top || stem;
}

function renderPNG(size) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  const bg = [0x34, 0x57, 0x47];        // Deep pine felt
  const bgDark = [0x21, 0x3a, 0x2f];    // Vignette
  const cardBack = [0xe8, 0xe2, 0xd4];  // Warm linen card back
  const cardFront = [0xfb, 0xf9, 0xf4]; // Ivory front card
  const border = [0xc9, 0xc0, 0xae];
  const ink = [0x1f, 0x1e, 0x1c];
  const gold = [0xc9, 0x97, 0x33];
  const crimson = [0xb8, 0x32, 0x27];

  const ss = 2;
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let rAcc = 0, gAcc = 0, bAcc = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = (x + (sx + 0.5) / ss) / size;
          const v = (y + (sy + 0.5) / ss) / size;
          const rad = Math.hypot(u - 0.5, v - 0.5);
          const t = Math.min(1, rad / 0.72);
          let col = [
            bg[0] + (bgDark[0] - bg[0]) * t * 0.55,
            bg[1] + (bgDark[1] - bg[1]) * t * 0.55,
            bg[2] + (bgDark[2] - bg[2]) * t * 0.55
          ];

          // Horizontal fanned lane bars behind cards (suggests 4 lanes branching left/right from 7)
          for (let row = 0; row < 2; row++) {
            const ly = row === 0 ? 0.37 : 0.63;
            const dL = roundedRect(u, v, 0.21, ly, 0.12, 0.06, 0.015);
            const dR = roundedRect(u, v, 0.79, ly, 0.12, 0.06, 0.015);
            if (dL < 0 || dR < 0) col = row === 0 ? [0x4c, 0x73, 0x62] : [0x46, 0x69, 0x59];
          }

          // Tilted left back card (subtle cover card motif)
          const [bx, by] = rot(u, v, 0.38, 0.51, -11);
          const dBack = roundedRect(bx, by, 0.38, 0.51, 0.18, 0.27, 0.036);
          if (dBack < 0) {
            col = dBack > -0.011 ? border : cardBack;
            const inner = roundedRect(bx, by, 0.38, 0.51, 0.14, 0.22, 0.02);
            if (inner > -0.008 && inner < 0) col = crimson;
          }

          // Front centered golden-rimmed "7" card
          const [fx, fy] = rot(u, v, 0.56, 0.49, 6);
          const dFrontShadow = roundedRect(fx - 0.015, fy - 0.02, 0.56, 0.49, 0.22, 0.30, 0.042);
          if (dFrontShadow < 0 && roundedRect(fx, fy, 0.56, 0.49, 0.22, 0.30, 0.042) >= 0) {
            col = [col[0] * 0.62, col[1] * 0.62, col[2] * 0.62];
          }
          const dFront = roundedRect(fx, fy, 0.56, 0.49, 0.22, 0.30, 0.042);
          if (dFront < 0) {
            col = dFront > -0.014 ? gold : cardFront;
            const lx = (fx - 0.56) / 0.26;
            const ly = (fy - 0.49) / 0.26;
            if (inSeven(lx, ly)) col = ink;
            // Small spade diamond accents in corners
            const c1 = Math.abs(fx - 0.415) + Math.abs(fy - 0.275);
            if (c1 < 0.034) col = gold;
            const c2 = Math.abs(fx - 0.705) + Math.abs(fy - 0.705);
            if (c2 < 0.034) col = gold;
          }

          rAcc += col[0]; gAcc += col[1]; bAcc += col[2];
        }
      }
      const off = y * (size * 3 + 1) + 1 + x * 3;
      raw[off] = Math.round(rAcc / (ss * ss));
      raw[off + 1] = Math.round(gAcc / (ss * ss));
      raw[off + 2] = Math.round(bAcc / (ss * ss));
    }
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([u32(size), u32(size), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

mkdirSync('icons', { recursive: true });
for (const n of [180, 192, 512]) {
  writeFileSync(`icons/app-${n}.png`, renderPNG(n));
}
console.log('Generated icons: 180, 192, 512');
