// jimbo_jokers / tools/build_atlas.js  (v6 —— 31 张，按原版小丑牌画风)
// 31 张 71x95 卡面，10 列 × 4 行 = 710x380
// 特征：两种构图（花纹/米白底 + 主体居中，或整幅小场景）、竖排 JOKER 戳、深蓝灰 1px 描边、平涂 + 明暗两级、像素手绘边缘
// 用法：node build_atlas.js

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const TW = 71, TH = 95, COLS = 10, ROWS = 4;
const AW = TW * COLS, AH = TH * ROWS;
const atlas = new Uint8Array(AW * AH * 4);

const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const INK = hex('#40525c');      // 外描边：深蓝灰
const SLATE = hex('#4d6570');    // JOKER 戳
const SLATE_L = hex('#9fb2c4');

const mod = (a, n) => ((a % n) + n) % n;

// ---------------------------------------------------------------- 谓词
const P = {
  rect: (x0, y0, x1, y1) => (x, y) => x >= x0 && x <= x1 + 1 && y >= y0 && y <= y1 + 1,
  rr: (x0, y0, x1, y1, r) => (x, y) => {
    const cx0 = x0 + r, cx1 = x1 + 1 - r, cy0 = y0 + r, cy1 = y1 + 1 - r;
    const qx = Math.max(cx0, Math.min(cx1, x)), qy = Math.max(cy0, Math.min(cy1, y));
    return Math.hypot(x - qx, y - qy) <= r;
  },
  circle: (cx, cy, r) => (x, y) => (x - cx) * (x - cx) + (y - cy) * (y - cy) <= r * r,
  ring: (cx, cy, r0, r1) => (x, y) => { const d = (x - cx) * (x - cx) + (y - cy) * (y - cy); return d <= r1 * r1 && d >= r0 * r0; },
  ell: (cx, cy, rx, ry) => (x, y) => { const dx = (x - cx) / rx, dy = (y - cy) / ry; return dx * dx + dy * dy <= 1; },
  poly: (pts) => (x, y) => {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const xi = pts[i][0], yi = pts[i][1], xj = pts[j][0], yj = pts[j][1];
      if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
  },
  seg: (x0, y0, x1, y1, w) => {
    const dx = x1 - x0, dy = y1 - y0; const L2 = dx * dx + dy * dy || 1e-9;
    return (x, y) => {
      let t = ((x - x0) * dx + (y - y0) * dy) / L2; t = Math.max(0, Math.min(1, t));
      const px = x0 + t * dx, py = y0 + t * dy;
      return (x - px) * (x - px) + (y - py) * (y - py) <= (w / 2) * (w / 2);
    };
  },
  spine: (pts) => (x, y) => {
    for (let i = 0; i < pts.length - 1; i++) {
      const x0 = pts[i][0], y0 = pts[i][1], r0 = pts[i][2];
      const x1 = pts[i + 1][0], y1 = pts[i + 1][1], r1 = pts[i + 1][2];
      const dx = x1 - x0, dy = y1 - y0; const L2 = dx * dx + dy * dy || 1e-9;
      let t = ((x - x0) * dx + (y - y0) * dy) / L2; t = Math.max(0, Math.min(1, t));
      const px = x0 + t * dx, py = y0 + t * dy; const rr = r0 + (r1 - r0) * t;
      if ((x - px) * (x - px) + (y - py) * (y - py) <= rr * rr) return true;
    }
    return false;
  },
  arc: (cx, cy, r0, r1, a0, a1) => (x, y) => {
    const d = Math.hypot(x - cx, y - cy); if (d < r0 || d > r1) return false;
    const a = Math.atan2(y - cy, x - cx) * 180 / Math.PI; return a >= a0 && a <= a1;
  },
  ewedge: (cx, cy, rx, ry, a0, a1) => (x, y) => {
    const nx = (x - cx) / rx, ny = (y - cy) / ry; if (nx * nx + ny * ny > 1) return false;
    const a = Math.atan2(ny, nx) * 180 / Math.PI; return a >= a0 && a <= a1;
  },
  not: (p) => (x, y) => !p(x, y),
  and: (...ps) => (x, y) => ps.every((p) => p(x, y)),
  or: (...ps) => (x, y) => ps.some((p) => p(x, y)),
  shift: (p, dx, dy) => (x, y) => p(x - dx, y - dy),
};

function qbez(p0, p1, p2, n) {
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    out.push([u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0], u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1]]);
  }
  return out;
}
function spineQ(p0, p1, p2, rFn, n) {
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    out.push([u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0], u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1], rFn(t)]);
  }
  return out;
}

// ---------------------------------------------------------------- 字体
// 5x7 竖排 JOKER 戳字体
const FONT5 = {
  J: ['.####', '...#.', '...#.', '...#.', '...#.', '#..#.', '.##..'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  K: ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'],
  E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'],
  R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
};
// 3x5 数字 / 符号
const FONT3 = {
  '0': ['.##', '#.#', '#.#', '#.#', '.##'],
  '1': ['.#.', '##.', '.#.', '.#.', '###'],
  '2': ['##.', '..#', '.#.', '#..', '###'],
  '3': ['##.', '..#', '.#.', '..#', '##.'],
  '4': ['#.#', '#.#', '###', '..#', '..#'],
  '5': ['###', '#..', '##.', '..#', '##.'],
  '6': ['.##', '#..', '###', '#.#', '###'],
  '7': ['###', '..#', '.#.', '.#.', '.#.'],
  '8': ['###', '#.#', '###', '#.#', '###'],
  '9': ['###', '#.#', '###', '..#', '##.'],
  '$': ['.##', '#..', '.#.', '..#', '##.'],
};
const G_BTC = ['..##.##..', '..##.##..', '.#####...', '.##..##..', '.##..##..', '.#####...', '.##..##..', '.##..##..', '.#####...', '..##.##..'];

// ---------------------------------------------------------------- 画布
function makeTile() {
  const buf = new Uint8Array(TW * TH * 4);
  const art = new Array(TW * TH).fill(null);
  const idx = (x, y) => y * TW + x;

  function put(x, y, c, a) {
    if (Math.round(x) !== x || Math.round(y) !== y) return;
    if (x < 0 || y < 0 || x >= TW || y >= TH) return;
    const i = idx(x, y) * 4;
    buf[i] = c[0]; buf[i + 1] = c[1]; buf[i + 2] = c[2]; buf[i + 3] = a === undefined ? 255 : a;
  }
  function get(x, y) {
    if (x < 0 || y < 0 || x >= TW || y >= TH) return null;
    if (buf[idx(x, y) * 4 + 3] < 10) return null;
    return [buf[idx(x, y) * 4], buf[idx(x, y) * 4 + 1], buf[idx(x, y) * 4 + 2]];
  }
  function rr(x0, y0, x1, y1, r, col, alpha) {
    const cx0 = x0 + r, cx1 = x1 + 1 - r, cy0 = y0 + r, cy1 = y1 + 1 - r;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const px = x + 0.5, py = y + 0.5;
      const qx = Math.max(cx0, Math.min(cx1, px)), qy = Math.max(cy0, Math.min(cy1, py));
      const d = Math.hypot(px - qx, py - qy);
      if (d <= r - 0.5) put(x, y, col, alpha);
      else if (d < r + 0.5) put(x, y, col, alpha === undefined ? Math.round(255 * (r + 0.5 - d)) : Math.round(alpha * (r + 0.5 - d)));
    }
  }
  function rrLine(x0, y0, x1, y1, r, w, col) {
    const cx0 = x0 + r, cx1 = x1 + 1 - r, cy0 = y0 + r, cy1 = y1 + 1 - r;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const px = x + 0.5, py = y + 0.5;
      const qx = Math.max(cx0, Math.min(cx1, px)), qy = Math.max(cy0, Math.min(cy1, py));
      const d = Math.hypot(px - qx, py - qy);
      if (d > r - 0.5 && d <= r - 0.5 + w) {
        const a = Math.max(0, Math.min(1, r + 0.5 - d)); put(x, y, col, Math.round(a * 255));
      }
    }
  }
  function paint(pred, col) {
    for (let y = 5; y <= 89; y++) for (let x = 5; x <= 65; x++) {
      if (pred(x + 0.5, y + 0.5)) art[idx(x, y)] = col;
    }
  }
  function flush(outline) {
    const oc = outline || INK;
    const on = new Uint8Array(TW * TH);
    for (let i = 0; i < TW * TH; i++) on[i] = art[i] ? 1 : 0;
    const inSafe = (x, y) => x >= 5 && x <= 65 && y >= 5 && y <= 89;
    for (let y = 5; y <= 89; y++) for (let x = 5; x <= 65; x++) {
      const i = idx(x, y); if (on[i]) continue;
      let adj = false;
      if (x > 0 && on[i - 1]) adj = true;
      if (x < TW - 1 && on[i + 1]) adj = true;
      if (y > 0 && on[i - TW]) adj = true;
      if (y < TH - 1 && on[i + TW]) adj = true;
      if (!adj && ((x > 0 && y > 0 && on[i - TW - 1]) || (x < TW - 1 && y > 0 && on[i - TW + 1]) || (x > 0 && y < TH - 1 && on[i + TW - 1]) || (x < TW - 1 && y < TH - 1 && on[i + TW + 1]))) adj = true;
      if (adj && inSafe(x, y)) put(x, y, oc, 255);
    }
    for (let y = 5; y <= 89; y++) for (let x = 5; x <= 65; x++) {
      const i = idx(x, y); if (!on[i]) continue; const c = art[i];
      const k = i * 4; buf[k] = c[0]; buf[k + 1] = c[1]; buf[k + 2] = c[2]; buf[k + 3] = 255;
    }
  }
  function text(str, x, y, sc, col) {
    let cx = x;
    for (const ch of str) {
      const g = FONT3[ch];
      if (g) for (let r = 0; r < g.length; r++) for (let c = 0; c < g[r].length; c++) {
        if (g[r][c] !== '#') continue;
        for (let sy = 0; sy < sc; sy++) for (let sx = 0; sx < sc; sx++) {
          const px = cx + c * sc + sx, py = y + r * sc + sy;
          if (px >= 5 && py >= 5 && px <= 65 && py <= 89) art[idx(px, py)] = col;
        }
      }
      cx += (g ? g[0].length : 2) * sc + sc;
    }
  }
  function glyph(rows, x, y, sc, col) {
    for (let r = 0; r < rows.length; r++) for (let c = 0; c < rows[r].length; c++) {
      if (rows[r][c] !== '#') continue;
      for (let sy = 0; sy < sc; sy++) for (let sx = 0; sx < sc; sx++) {
        const px = x + c * sc + sx, py = y + r * sc + sy;
        if (px >= 5 && py >= 5 && px <= 65 && py <= 89) art[idx(px, py)] = col;
      }
    }
  }
  function spark(cx, cy, r, col) {
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const ax = Math.abs(dx), ay = Math.abs(dy);
      if ((ax === 0 && ay <= r) || (ay === 0 && ax <= r) || ax + ay <= Math.max(1, Math.round(r * 0.55))) {
        const x = Math.round(cx) + dx, y = Math.round(cy) + dy;
        if (x >= 5 && y >= 5 && x <= 65 && y <= 89) art[idx(x, y)] = col;
      }
    }
  }
  return { buf, art, put, get, rr, rrLine, paint, flush, text, glyph, spark, idx };
}

// ---------------------------------------------------------------- 底与戳
function baseCard(t) {
  t.rr(1, 1, 69, 93, 3.5, [191, 199, 213]);
  t.rr(2, 2, 68, 92, 3.15, [255, 255, 255]);
}
function bgPattern(t, fn, fallback) {
  t.rr(4, 4, 66, 90, 2.2, fallback || [235, 228, 210]);
  for (let y = 5; y <= 89; y++) for (let x = 5; x <= 65; x++) {
    const px = x + 0.5, py = y + 0.5;
    const qx = Math.max(6.1, Math.min(64.9, px)), qy = Math.max(6.1, Math.min(88.9, py));
    if (Math.hypot(px - qx, py - qy) > 1.9) continue;
    const c = fn(px, py); if (c) t.put(x, y, c, 255);
  }
}
function stamp(t, col) {
  const s = 'JOKER'; let y = 9;
  for (const ch of s) {
    const g = FONT5[ch];
    for (let r = 0; r < 7; r++) for (let c = 0; c < 5; c++) if (g[r][c] === '#') t.put(8 + c, y + r, col || SLATE, 255);
    y += 8;
  }
  for (let i = 0; i < 5; i++) {
    const g = FONT5[s[i]]; const y0 = 78 - i * 8;
    for (let r = 0; r < 7; r++) for (let c = 0; c < 5; c++) if (g[r][c] === '#') t.put(58 + (4 - c), y0 + (6 - r), col || SLATE, 255);
  }
}

// 花纹
const argyle = (bg, fg, cell, rad) => (x, y) => {
  const a = mod(x + y, cell) - cell / 2, b = mod(x - y, cell) - cell / 2;
  return (Math.abs(a) + Math.abs(b) <= rad) ? fg : bg;
};
const stripes = (bg, fg, period, duty, dx, dy) => (x, y) => (mod(x * (dx === undefined ? 1 : dx) + y * (dy === undefined ? 1 : dy), period) < period * duty ? fg : bg);
const vstripes = (bg, fg, period, duty) => (x, y) => (mod(x, period) < period * duty ? fg : bg);
const dotsPat = (bg, fg, period, r) => (x, y) => {
  const rowShift = (Math.floor(y / period) % 2) * (period / 2);
  const dx = mod(x + rowShift, period) - period / 2, dy = mod(y, period) - period / 2;
  return (dx * dx + dy * dy <= r * r) ? fg : bg;
};
const gridDots = (bg, fg, period, r) => (x, y) => {
  const dx = mod(x, period) - period / 2, dy = mod(y, period) - period / 2;
  return (dx * dx + dy * dy <= r * r) ? fg : bg;
};
const checkerPat = (c1, c2, size) => (x, y) => ((Math.floor(x / size) + Math.floor(y / size)) % 2 === 0 ? c1 : c2);
const marble = (pal, fa, fb, fc) => (x, y) => {
  const v = y * 0.10 + 0.95 * Math.sin((x * 0.085 + y * 0.045) * (fa || 2.4) + 0.6) + 0.55 * Math.sin((y * 0.19 - x * 0.05) * (fb || 1.9) + 1.1);
  return pal[mod(Math.floor(v * (fc || 2.0)), pal.length)];
};

// 香蕉（真正的蕉形：两端细、中段粗，带果柄、棱线、高光与暗面）
function bananaSpine(p0, p1, p2, rmax) {
  const rFn = (tt) => Math.max(0.9, rmax * Math.pow(Math.sin(Math.PI * Math.min(1, Math.max(0, tt))), 0.55));
  return spineQ(p0, p1, p2, rFn, 30);
}
function drawBanana(t, sp, c) {
  t.paint(P.spine(sp.map(([x, y, r]) => [x + 1.3, y + 1.8, r])), c.shade);
  t.paint(P.spine(sp), c.base);
  const n = sp.length;
  const up = sp.slice(4, n - 4).map(([x, y, r]) => [x - 1.3, y - 2.1, r * 0.30]);
  t.paint(P.spine(up), c.hi);
  if (c.ridge) {
    const rd = sp.slice(3, n - 3).map(([x, y, r]) => [x + 0.9, y + 1.2, r * 0.15]);
    t.paint(P.spine(rd), c.ridge);
  }
}

// ================================================================
// 22 张卡面
// ================================================================
const ART = [];

// 0 伶人（普通）—— 京剧伶人半身像：双翎子 + 珠冠 + 白面红妆
ART.push((t) => {
  baseCard(t);
  const cream = hex('#efe6cf'), pat = hex('#e4d6b4');
  bgPattern(t, dotsPat(cream, pat, 10, 2.0), cream);
  stamp(t, SLATE);
  // 翎子
  const plumeD = hex('#d6b46a'), plume = hex('#f8e6b0');
  t.paint(P.spine([[29, 25, 1.9], [22, 17, 1.6], [15, 13, 1.3], [11, 16, 0.9]]), plumeD);
  t.paint(P.spine([[42, 25, 1.9], [49, 17, 1.6], [56, 13, 1.3], [60, 16, 0.9]]), plumeD);
  t.paint(P.spine([[28.5, 24.6, 1.0], [22, 16.4, 0.9], [15, 12.2, 0.7]]), plume);
  t.paint(P.spine([[42.5, 24.6, 1.0], [49, 16.4, 0.9], [56, 12.2, 0.7]]), plume);
  // 头发底
  t.paint(P.ell(35.5, 36, 13.5, 9), hex('#3a2e3c'));
  // 珠冠
  const gold = hex('#f0b43c'), goldD = hex('#c4861c'), goldL = hex('#ffe286');
  t.paint(P.spine([[24, 31, 1.3], [20, 37, 1.1], [19, 43, 0.8]]), gold);
  t.paint(P.spine([[47, 31, 1.3], [51, 37, 1.1], [52, 43, 0.8]]), gold);
  t.paint(P.circle(19.5, 44, 1.6), goldD);
  t.paint(P.circle(51.5, 44, 1.6), goldD);
  t.paint(P.circle(25, 24, 3.2), hex('#d8485c'));
  t.paint(P.circle(46, 24, 3.2), hex('#3f9fa8'));
  t.paint(P.circle(35.5, 21, 3.8), gold);
  t.paint(P.circle(34.4, 20, 1.4), goldL);
  t.paint(P.rr(24, 26, 47, 33, 3), gold);
  t.paint(P.rect(24, 31.5, 47, 32), goldD);
  t.paint(P.circle(30, 29, 1.7), hex('#3f9fa8'));
  t.paint(P.circle(35.5, 29, 1.9), hex('#d8485c'));
  t.paint(P.circle(41, 29, 1.7), hex('#3f9fa8'));
  // 脸
  t.paint(P.ell(35.5, 44, 11, 12), hex('#faf4e8'));
  t.paint(P.circle(27.5, 49, 3), hex('#f08a8a'));
  t.paint(P.circle(43.5, 49, 3), hex('#f08a8a'));
  // 眉、眼
  const kohl = hex('#33283c');
  t.paint(P.seg(25, 38.5, 32, 41.5, 1.8), kohl);
  t.paint(P.seg(46, 38.5, 39, 41.5, 1.8), kohl);
  t.paint(P.ell(29.5, 44, 2.7, 1.7), kohl);
  t.paint(P.ell(41.5, 44, 2.7, 1.7), kohl);
  t.paint(P.circle(30.6, 43.4, 0.6), hex('#ffffff'));
  t.paint(P.circle(42.6, 43.4, 0.6), hex('#ffffff'));
  // 鼻、唇
  t.paint(P.seg(35.5, 47, 35.5, 49.5, 1.1), hex('#d9a98a'));
  t.paint(P.ell(35.5, 53, 3.1, 1.9), hex('#c8343e'));
  t.paint(P.circle(34.6, 52.4, 0.6), hex('#f08a8a'));
  // 戏服
  t.paint(P.poly([[14, 84], [20, 67], [28, 58], [43, 58], [51, 67], [57, 84]]), hex('#3f7fa8'));
  t.paint(P.poly([[36, 84], [43, 58], [51, 67], [57, 84]]), hex('#336a90'));
  // 云肩金边
  t.paint(P.seg(28, 59, 35.5, 70, 2.4), gold);
  t.paint(P.seg(43, 59, 35.5, 70, 2.4), gold);
  t.paint(P.poly([[32, 59], [35.5, 65], [39, 59]]), hex('#f4ecd8'));
  // 衣上团花
  for (const [x, y] of [[21, 75], [50, 75], [24, 81], [47, 81]]) t.paint(P.circle(x, y, 1.6), gold);
  t.paint(P.circle(35.5, 80, 2), goldD);
  t.paint(P.circle(35.5, 80, 1.2), gold);
  t.flush();
});

// 1 亡灵大麦克（稀有）—— 幽灵香蕉：真蕉形 + 骷髅眼 + 滴落魂尾
ART.push((t) => {
  baseCard(t);
  const bg = hex('#cfe6de'), fg = hex('#b4d6cc');
  bgPattern(t, gridDots(bg, fg, 8, 1.5), bg);
  stamp(t, SLATE);
  // 背景星点
  t.spark(14, 33, 2, hex('#ffffff'));
  t.spark(54, 25, 3, hex('#ffffff'));
  t.spark(59, 46, 2, hex('#ffffff'));
  const sp = bananaSpine([26, 24], [12, 62], [48, 74], 9.6);
  const c = { base: hex('#c6efd8'), shade: hex('#8ec8ae'), hi: hex('#f0fff4'), ridge: hex('#a6dcc2') };
  drawBanana(t, sp, c);
  // 幽灵尾（蕉身末端化成几滴飘散的魂尾）
  const tails = [[42.6, 77.4, 4.0], [48.6, 79.6, 3.6], [54.4, 78.4, 3.0], [59, 74.6, 2.4], [61.4, 69.6, 1.7]];
  for (const [x, y, r] of tails) { t.paint(P.circle(x + 0.4, y + 0.8, r), c.shade); t.paint(P.circle(x, y, r - 0.7), c.base); }
  t.paint(P.circle(51.4, 81, 1.2), c.shade);
  t.paint(P.circle(57, 77.6, 1.0), c.shade);
  // 骷髅脸
  const hole = hex('#2c4a54');
  t.paint(P.ell(21, 40, 3.0, 3.6), hole);
  t.paint(P.ell(29, 43, 3.0, 3.6), hole);
  t.paint(P.circle(21.4, 39.2, 1.0), hex('#8ff0c4'));
  t.paint(P.circle(29.4, 42.2, 1.0), hex('#8ff0c4'));
  t.paint(P.ell(25, 49.5, 2.4, 3.2), hole);
  // 飘散魂火
  t.paint(P.circle(45, 24, 2.4), hex('#a8f0cc'));
  t.paint(P.circle(53, 32, 1.6), hex('#a8f0cc'));
  t.paint(P.circle(50, 42, 1.2), hex('#8fdcc0'));
  t.flush();
});

// 2 蕉神小丑（传说）—— 金褐漩涡底 + 戴王冠的圣蕉
ART.push((t) => {
  baseCard(t);
  const pal = [hex('#e9c777'), hex('#d8b061'), hex('#f5e0a4'), hex('#cfa455')];
  bgPattern(t, marble(pal, 2.3, 1.8, 2.2), pal[0]);
  // 圣光
  for (let k = 0; k < 10; k++) {
    const a0 = k * 36 + 6, a1 = a0 + 12;
    t.paint(P.ewedge(35.5, 42, 33, 38, a0, a1), hex('#f9ecb8'));
  }
  // 披风
  t.paint(P.poly([[29, 32], [15, 50], [14, 78], [23, 84], [24, 58], [29, 46]]), hex('#c83848'));
  t.paint(P.poly([[42, 32], [56, 50], [57, 78], [48, 84], [47, 58], [42, 46]]), hex('#a82c3e'));
  // 香蕉身体（竖立 S 形）
  const sp = bananaSpine([39, 24], [25, 52], [38, 80], 10.2);
  drawBanana(t, sp, { base: hex('#f8cf3e'), shade: hex('#d69a1c'), hi: hex('#ffe98a'), ridge: hex('#e2b02a') });
  // 果柄
  t.paint(P.rr(35, 17, 41, 26, 2), hex('#8a8a3a'));
  t.paint(P.rect(35, 17.5, 41, 19), hex('#5f6426'));
  // 王冠
  const gold = hex('#f2b93c'), goldD = hex('#c4861c'), goldL = hex('#ffe98a');
  t.paint(P.poly([[26, 22], [24, 10], [31, 16], [35.5, 7], [40, 16], [47, 10], [45, 22]]), gold);
  t.paint(P.poly([[26, 22], [45, 22], [45, 25], [26, 25]]), goldD);
  t.paint(P.circle(35.5, 19, 1.7), hex('#d8485c'));
  t.paint(P.circle(29, 19.5, 1.4), hex('#3f9fa8'));
  t.paint(P.circle(42, 19.5, 1.4), hex('#3f9fa8'));
  t.paint(P.circle(35.5, 8, 1.4), goldL);
  // 眯眼微笑
  const ink = hex('#5a3208');
  t.paint(P.seg(30.5, 47, 34, 49.5, 1.8), ink);
  t.paint(P.seg(40.5, 47, 37, 49.5, 1.8), ink);
  t.paint(P.ell(35.5, 53.5, 2.4, 1.5), ink);
  // 腮红
  t.paint(P.circle(28.5, 51, 1.8), hex('#f0825c'));
  t.paint(P.circle(42.5, 51, 1.8), hex('#f0825c'));
  // 星辉
  t.spark(12, 22, 3, hex('#fff4c4'));
  t.spark(59, 24, 3, hex('#fff4c4'));
  t.spark(60, 62, 2, hex('#fff4c4'));
  t.spark(11, 64, 2, hex('#fff4c4'));
  t.flush();
});

// 3 跳棋（罕见）—— 棋盘上的跳子
ART.push((t) => {
  baseCard(t);
  const bg = hex('#d6e9c8'), fg = hex('#c0d9ae');
  bgPattern(t, argyle(bg, fg, 12, 4.2), bg);
  stamp(t, SLATE);
  // 棋盘（透视的 5×3 格子地台）
  const L = hex('#a6d68c'), D = hex('#356e44'), LD = hex('#7cba6a');
  t.paint(P.poly([[17, 70], [54, 70], [64, 89], [8, 89]]), D);
  const bp = (f, c) => { const l = 17 - 9 * f, r2 = 54 + 10 * f; return [l + (c + 0.5) * (r2 - l) / 5, 70 + 19 * f]; };
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 5; col++) {
      const f0 = row / 3 + 0.03, f1 = (row + 1) / 3 - 0.03;
      const l0 = 17 - 9 * f0 + col * (37 + 19 * f0) / 5 + 0.5, r0 = 17 - 9 * f0 + (col + 1) * (37 + 19 * f0) / 5 - 0.5;
      const l1 = 17 - 9 * f1 + col * (37 + 19 * f1) / 5 + 0.5, r1 = 17 - 9 * f1 + (col + 1) * (37 + 19 * f1) / 5 - 0.5;
      t.paint(P.poly([[l0, 70 + 19 * f0], [r0, 70 + 19 * f0], [r1, 70 + 19 * f1], [l1, 70 + 19 * f1]]), (row + col) % 2 ? L : LD);
    }
  }
  t.paint(P.poly([[17, 70], [54, 70], [54.5, 71.2], [16.6, 71.2]]), hex('#245232'));
  // 棋子：扁圆跳子，顶面有凹圈，王棋戴金冠，落地带一点暗影
  const GOLD_C = hex('#ffe286');
  function piece(cx, cy, r, base, shade, light, crown) {
    t.paint(P.ell(cx + 1.2, cy + r * 0.52, r * 0.95, r * 0.38), hex('#1c3a2a'));
    t.paint(P.ell(cx, cy, r, r), shade);
    t.paint(P.ell(cx, cy - 0.7, r - 1.1, r - 1.1), base);
    t.paint(P.ell(cx, cy - 1.8, r - 2.4, r - 3.0), base);
    t.paint(P.ell(cx, cy - 1.8, r - 4.2, r - 5.0), light);
    if (crown) {
      // 顶面印一枚小王冠徽记（王棋）
      const w = r * 0.50, h = r * 0.42, by = cy - 0.8, ty = by - h;
      t.paint(P.poly([
        [cx - w, by], [cx - w * 0.92, ty], [cx - w * 0.4, ty + h * 0.45],
        [cx, ty - h * 0.12], [cx + w * 0.4, ty + h * 0.45], [cx + w * 0.92, ty], [cx + w, by],
      ]), GOLD_C);
    }
  }
  const RED = hex('#dc4a52'), RED_D = hex('#962834'), RED_L = hex('#f48288');
  const BLK = hex('#4d5d68'), BLK_D = hex('#2c3944'), BLK_L = hex('#7b8d9c');
  const GLD = hex('#f2b93c'), GLD_D = hex('#b47c1c'), GLD_L = hex('#ffe286');
  // 后排黑子 / 金王棋（落点） / 要被跳过的黑子 / 前排红子
  piece(25, 73.6, 4.4, BLK, BLK_D, BLK_L, false);
  piece(50.5, 73.8, 4.8, GLD, GLD_D, GLD_L, true);
  piece(37.5, 78.6, 4.4, BLK, BLK_D, BLK_L, false);
  piece(21, 82.2, 4.8, RED, RED_D, RED_L, true);
  // 腾空的红子（正悬在被跳过的黑子上方，飞向金王棋）
  piece(36, 42, 10.6, RED, RED_D, RED_L, true);
  // 速度弧线 + 尾迹
  t.paint(P.arc(36, 42, 13.2, 14.8, 115, 150), hex('#ffffff'));
  t.paint(P.seg(15, 50, 22, 52.6, 1.8), hex('#ffffff'));
  t.paint(P.seg(16, 56, 21, 57.6, 1.5), hex('#ffffff'));
  t.paint(P.seg(47, 27, 53, 30.6, 1.8), hex('#ffffff'));
  t.paint(P.seg(50, 23, 54, 25.4, 1.4), hex('#ffffff'));
  t.flush();
});

// 4 数字小丑（罕见）—— 三个号码球叠罗汉，头顶小丑帽
ART.push((t) => {
  baseCard(t);
  const bg = hex('#dde9f2'), fg = hex('#c4d7e6');
  bgPattern(t, dotsPat(bg, fg, 9, 1.9), bg);
  stamp(t, SLATE);
  const gold = hex('#f2b93c'), red = hex('#e0505c'), teal = hex('#38a8b0');
  const GOLD_C = hex('#ffe286');
  // 帽子（三个角）
  const hatR = { base: hex('#e0505c'), shade: hex('#a8303c') };
  t.paint(P.spine([[27, 36, 3.4], [19, 30, 2.6], [14, 24, 1.4]]), hatR.shade);
  t.paint(P.spine([[44, 36, 3.4], [52, 30, 2.6], [57, 24, 1.4]]), hatR.base);
  t.paint(P.spine([[35.5, 34, 3.8], [35.5, 26, 2.8], [35.5, 17, 1.4]]), hex('#f2b93c'));
  t.paint(P.circle(13.5, 23, 2.2), gold);
  t.paint(P.circle(57.5, 23, 2.2), gold);
  t.paint(P.circle(35.5, 16, 2.4), gold);
  t.paint(P.circle(34.6, 15.2, 0.8), hex('#fff6c8'));
  // 帽箍
  t.paint(P.ell(35.5, 38, 11, 3.4), hex('#c83a48'));
  t.paint(P.circle(31, 38, 1.2), gold);
  t.paint(P.circle(35.5, 37.4, 1.3), gold);
  t.paint(P.circle(40, 38, 1.2), gold);
  // 球
  function ball(cx, cy, r, base, shade, light, ch) {
    t.paint(P.circle(cx + 0.8, cy + 1.2, r), shade);
    t.paint(P.circle(cx, cy, r), base);
    t.paint(P.arc(cx, cy, r - 3.4, r - 2.3, 205, 258), light);
    t.text(ch, Math.round(cx - 3), Math.round(cy - 5), 2, hex('#2c2836'));
  }
  ball(23.5, 68, 11.6, gold, hex('#b9801c'), hex('#ffe286'), '2');
  ball(47.5, 68, 11.6, red, hex('#9a2a36'), hex('#f89aa0'), '3');
  ball(35.5, 52, 11.6, teal, hex('#1c6f78'), hex('#8fe0e6'), '1');
  t.spark(12, 46, 2, hex('#ffffff'));
  t.spark(60, 48, 2, hex('#ffffff'));
  t.spark(35.5, 82, 2, hex('#ffffff'));
  t.flush();
});

// 5 股神小丑（稀有）—— 财神爷：乌纱帽、红袍、长须、手捧元宝
ART.push((t) => {
  baseCard(t);
  const bg = hex('#f3e2b0'), fg = hex('#e3c987');
  // 铜钱暗纹
  bgPattern(t, (x, y) => {
    const cx = mod(x, 14) - 7, cy = mod(y, 14) - 7; const d = Math.hypot(cx, cy);
    if (d <= 4.4 && d >= 3.0) return fg;
    if (Math.abs(cx) <= 1.2 && Math.abs(cy) <= 1.2) return fg;
    return bg;
  }, bg);
  stamp(t, SLATE);
  const red = hex('#c0303c'), redD = hex('#8f1f2c'), redL = hex('#e2505a');
  const gold = hex('#f2b93c'), goldD = hex('#c4861c'), goldL = hex('#ffe286');
  const skin = hex('#f8d8b0'), skinD = hex('#e0b48a');
  const ink = hex('#33283c');
  // 帽翅
  t.paint(P.rr(10, 21, 26, 26, 2.2), redD);
  t.paint(P.rr(45, 21, 61, 26, 2.2), redD);
  t.paint(P.rect(10, 22.5, 26, 23), redL);
  t.paint(P.rect(45, 22.5, 61, 23), redL);
  // 帽体
  t.paint(P.rr(25, 12, 46, 27, 4), red);
  t.paint(P.rr(27, 13, 44, 17, 2.5), redL);
  t.paint(P.rect(25, 23.5, 46, 25.5), gold);
  t.paint(P.circle(35.5, 12, 2.4), gold);
  t.paint(P.circle(35.5, 21, 2.0), goldL);
  // 脸
  t.paint(P.ell(35.5, 41, 12, 12), skin);
  t.paint(P.ell(35.5, 44, 10, 8), hex('#fbe4c4'));
  // 腮红
  t.paint(P.circle(26, 47, 3), hex('#f08a7a'));
  t.paint(P.circle(45, 47, 3), hex('#f08a7a'));
  // 眉
  t.paint(P.seg(25, 36, 31, 34.5, 1.8), ink);
  t.paint(P.seg(46, 36, 40, 34.5, 1.8), ink);
  // 笑眼
  t.paint(P.seg(27, 41, 31, 42.5, 1.8), ink);
  t.paint(P.seg(31, 42.5, 34, 40.5, 1.8), ink);
  t.paint(P.seg(44, 41, 40, 42.5, 1.8), ink);
  t.paint(P.seg(40, 42.5, 37, 40.5, 1.8), ink);
  // 鼻
  t.paint(P.ell(35.5, 46, 2.6, 2.0), skinD);
  // 八字胡
  t.paint(P.spine([[34, 50, 1.5], [28, 52, 1.4], [23, 50, 1.0], [21, 47, 0.7]]), ink);
  t.paint(P.spine([[37, 50, 1.5], [43, 52, 1.4], [48, 50, 1.0], [50, 47, 0.7]]), ink);
  // 长须
  t.paint(P.poly([[29, 53], [42, 53], [40, 66], [35.5, 76], [31, 66]]), ink);
  t.paint(P.seg(32, 56, 33, 68, 1.0), hex('#5a5068'));
  t.paint(P.seg(38, 56, 37.5, 68, 1.0), hex('#5a5068'));
  // 红袍
  t.paint(P.poly([[9, 86], [15, 66], [24, 56], [47, 56], [56, 66], [62, 86]]), red);
  t.paint(P.poly([[38, 86], [47, 56], [56, 66], [62, 86]]), redD);
  // 金领
  t.paint(P.seg(26, 57, 35.5, 72, 2.8), gold);
  t.paint(P.seg(45, 57, 35.5, 72, 2.8), gold);
  // 袍上铜钱纹
  for (const [x, y] of [[17, 74], [54, 74], [15, 82], [56, 82]]) {
    t.paint(P.ring(x, y, 1.4, 2.6), gold); t.paint(P.circle(x, y, 0.9), gold);
  }
  // 元宝
  t.paint(P.rr(23, 78, 48, 85, 3), gold);
  t.paint(P.ell(35.5, 77, 8, 4.2), goldL);
  t.paint(P.circle(23, 78, 2.6), gold);
  t.paint(P.circle(48, 78, 2.6), gold);
  t.paint(P.rect(26, 82.5, 45, 83.6), goldD);
  t.flush();
});

// 6 挖矿小丑（普通）—— 矿车装满金矿石 + 鹤嘴锄
ART.push((t) => {
  baseCard(t);
  const bg = hex('#eee1c4'), fg = hex('#dcc9a0');
  bgPattern(t, dotsPat(bg, fg, 10, 1.8), bg);
  stamp(t, SLATE);
  // 鹤嘴锄（斜靠在后）
  t.paint(P.seg(16, 26, 42, 56, 4.6), hex('#8a5a2a'));
  t.paint(P.seg(17, 26, 43, 56, 1.6), hex('#c98f4a'));
  t.paint(P.spine([[10, 34, 2.2], [14, 26, 2.6], [22, 20, 2.6], [30, 19, 1.6]]), hex('#aab6c6'));
  t.paint(P.spine([[11, 32, 1.0], [15, 25.4, 1.1], [22, 20.4, 1.0], [28, 19.4, 0.7]]), hex('#e8f0fa'));
  // 矿车里的金矿
  const gold = hex('#f2b93c'), goldD = hex('#c4861c'), goldL = hex('#ffe286');
  for (const [x, y, r] of [[23, 48, 6.2], [32, 44, 7.2], [42, 46, 6.6], [49, 50, 4.8], [27, 52, 5]]) t.paint(P.circle(x, y, r), goldD);
  for (const [x, y, r] of [[23, 47, 5.4], [32, 43, 6.2], [42, 45, 5.6], [49, 49, 4.0], [27, 51, 4.2]]) t.paint(P.circle(x, y, r), gold);
  t.paint(P.circle(30, 41, 2), goldL); t.paint(P.circle(41, 43, 1.8), goldL); t.paint(P.circle(22, 45, 1.4), goldL);
  // 车斗
  const wood = hex('#a8683a'), woodD = hex('#7c4a24'), woodL = hex('#c98a52');
  t.paint(P.poly([[17, 53], [53, 53], [58, 76], [12, 76]]), wood);
  t.paint(P.poly([[42, 53], [53, 53], [58, 76], [45, 76]]), woodD);
  for (const y of [59, 66, 72]) t.paint(P.rect(15, y, 55, y + 0.8), woodD);
  t.paint(P.rr(15, 50, 55, 55, 2), woodL);
  for (const x of [20, 28, 36, 44, 51]) t.paint(P.circle(x, 52.5, 1.1), hex('#6c4420'));
  // 车轮
  for (const cx of [23, 47]) {
    t.paint(P.circle(cx, 79, 6.8), hex('#3c4854'));
    t.paint(P.circle(cx, 79, 4.6), hex('#6f8296'));
    t.paint(P.circle(cx, 79, 2.2), gold);
    t.paint(P.circle(cx - 0.6, 78.2, 0.8), goldL);
  }
  t.spark(52, 40, 2, hex('#ffffff'));
  t.spark(18, 56, 2, hex('#ffffff'));
  t.flush();
});

// 7 超频小丑（稀有）—— 燃着烈焰的显卡
ART.push((t) => {
  baseCard(t);
  const bg = hex('#2d3546'), fg = hex('#3c475c');
  bgPattern(t, gridDots(bg, fg, 7, 1.4), bg);
  stamp(t, SLATE_L);
  // 火焰（外层 → 中层 → 芯）
  const fo = hex('#ef5f2c'), fm = hex('#ffb03a'), fc = hex('#ffe89a');
  const tongues = [
    [[22, 46, 4.2], [18, 36, 3.2], [21, 24, 1.0]],
    [[35, 46, 5.6], [36, 28, 4.2], [31, 12, 1.0]],
    [[47, 46, 4.6], [52, 34, 3.4], [49, 20, 1.0]],
    [[56, 48, 3.0], [59, 40, 2.2], [57, 30, 0.8]],
  ];
  for (const s of tongues) t.paint(P.spine(s), fo);
  t.paint(P.spine([[22, 46, 2.6], [19.5, 37, 2.0], [21.5, 28, 0.7]]), fm);
  t.paint(P.spine([[35, 46, 3.6], [35.6, 31, 2.6], [32.5, 19, 0.7]]), fm);
  t.paint(P.spine([[47, 46, 2.8], [50.6, 36, 2.1], [49, 25, 0.7]]), fm);
  t.paint(P.spine([[35, 46, 1.8], [35.4, 36, 1.3], [33.6, 28, 0.5]]), fc);
  t.paint(P.spine([[47, 46, 1.2], [49.4, 39, 0.9], [48.6, 33, 0.4]]), fc);
  // 火花
  for (const [x, y] of [[14, 18], [55, 14], [60, 34], [12, 42]]) t.paint(P.circle(x, y, 1.1), fc);
  // 显卡挡板
  t.paint(P.rr(9, 46, 14, 79, 1.2), hex('#c8d2dc'));
  for (const y of [50, 56, 62, 68, 74]) t.paint(P.rect(10.4, y, 12.6, y + 1.6), hex('#4a5666'));
  // 显卡外壳
  t.paint(P.rr(14, 48, 60, 76, 3.5), hex('#3c4a60'));
  t.rrLineArt(t, 14, 48, 60, 76, 3.5, 1.2, hex('#8fa4bc'));
  t.paint(P.arc(20, 50, 2, 4, 200, 260), hex('#5a6c86'));
  // 大风扇
  const fx = 29, fy = 62;
  t.paint(P.circle(fx, fy, 10.6), hex('#202a38'));
  t.paint(P.ring(fx, fy, 9.4, 10.6), hex('#6f8398'));
  for (let k = 0; k < 5; k++) {
    const a = k * 72 + 15;
    t.paint(P.ewedge(fx, fy, 9.2, 9.2, a - 22, a + 8), hex('#4f6380'));
  }
  t.paint(P.circle(fx, fy, 3.2), hex('#f2b93c'));
  t.paint(P.circle(fx - 0.8, fy - 0.8, 1.1), hex('#ffe286'));
  // 散热管 + 核心灯
  for (const y of [54, 60, 66, 72]) t.paint(P.seg(42, y, 57, y, 2.4), hex('#c9762c'));
  for (const y of [54, 60, 66, 72]) t.paint(P.seg(42, y - 0.5, 57, y - 0.5, 0.8), hex('#ffb24a'));
  t.paint(P.circle(50, 62, 2.4), hex('#ffe27a'));
  // 底部金手指
  for (const x of [18, 25, 32, 39, 46, 53]) t.paint(P.rect(x, 76, x + 4, 79.4), hex('#e8b33c'));
  t.flush();
});

// 8 钻石手（罕见）—— 手托大钻石
ART.push((t) => {
  baseCard(t);
  const bg = hex('#2b355e'), fg = hex('#3e4a7c');
  bgPattern(t, gridDots(bg, fg, 9, 1.6), bg);
  stamp(t, SLATE_L);
  const W = hex('#f0fbff'), L = hex('#c4ecfc'), M = hex('#7ec8ec'), D = hex('#4a9cd4'), DD = hex('#2f72ac');
  // 钻石
  t.paint(P.poly([[24, 24], [46, 24], [58, 37], [12, 37]]), L);
  t.paint(P.poly([[12, 37], [58, 37], [35.5, 71]]), M);
  t.paint(P.poly([[24, 24], [34, 24], [24, 37], [12, 37]]), W);
  t.paint(P.poly([[12, 37], [22, 37], [35.5, 71]]), D);
  t.paint(P.poly([[48, 37], [58, 37], [35.5, 71]]), D);
  t.paint(P.poly([[36, 37], [47, 37], [35.5, 71]]), hex('#a8def8'));
  t.paint(P.seg(24, 24, 24, 37, 1.3), DD);
  t.paint(P.seg(46, 24, 46, 37, 1.3), D);
  t.paint(P.seg(12, 37, 58, 37, 1.6), DD);
  t.paint(P.seg(24, 37, 35.5, 71, 1.3), D);
  t.paint(P.seg(46, 37, 35.5, 71, 1.3), D);
  t.paint(P.seg(34.5, 37, 35.5, 71, 1.1), hex('#d9f4ff'));
  // 手（从下方托住钻石的手指）
  const skin = hex('#f2c79a'), skinS = hex('#d39c6c'), skinL = hex('#ffe0bc');
  // 袖口
  t.paint(P.rr(22, 80, 49, 88, 2.5), hex('#6a4fb0'));
  t.paint(P.rect(24, 80, 47, 82), hex('#f2b93c'));
  // 手掌
  t.paint(P.rr(22, 64, 49, 82, 5), skinS);
  t.paint(P.rr(23.4, 63, 47.6, 80, 4.5), skin);
  // 四指（覆在钻石下缘前面）
  const fingers = [[23.5, 54, 28.6, 68], [29.4, 51, 34.6, 68], [35.2, 52, 40.4, 68], [41, 56, 46.2, 68]];
  for (const [x0, y0, x1, y1] of fingers) {
    t.paint(P.rr(x0, y0, x1, y1, 2.2), skinS);
    t.paint(P.rr(x0 + 0.7, y0 + 0.4, x1 - 0.7, y1, 2.0), skin);
  }
  // 指节高光
  t.paint(P.rect(25, 57, 28, 58), skinL); t.paint(P.rect(31, 54, 34, 55), skinL);
  t.paint(P.rect(37, 55, 40, 56), skinL); t.paint(P.rect(43, 58, 46, 59), skinL);
  // 拇指
  t.paint(P.rr(46.4, 62, 54, 67.6, 2.6), skinS);
  t.paint(P.rr(47, 62.4, 53.2, 66.8, 2.2), skin);
  // 指缝暗线
  const gap = hex('#a86a3e');
  t.paint(P.seg(29, 53, 29, 68, 1.8), gap);
  t.paint(P.seg(34.9, 50.6, 34.9, 68, 1.8), gap);
  t.paint(P.seg(40.8, 51.6, 40.8, 68, 1.8), gap);
  // 闪光
  t.spark(54, 21, 4, hex('#ffffff'));
  t.spark(14, 52, 3, W);
  t.spark(49, 55, 2, hex('#ffffff'));
  t.spark(19, 30, 2, hex('#ffffff'));
  t.flush();
});

// 9 中本聪（传说）—— 紫银漩涡底 + 兜帽神秘人捧比特币
ART.push((t) => {
  baseCard(t);
  const pal = [hex('#c7c1e8'), hex('#a79dd6'), hex('#e2dcfa'), hex('#8f84c4')];
  bgPattern(t, marble(pal, 2.5, 1.9, 2.1), pal[0]);
  const cloak = hex('#3c4566'), cloakD = hex('#2a3250'), cloakL = hex('#56638e');
  // 兜帽 + 斗篷
  t.paint(P.or(P.ell(35.5, 30, 15.5, 16.5), P.poly([[19, 86], [22, 48], [30, 40], [41, 40], [49, 48], [52, 86]])), cloak);
  t.paint(P.poly([[38, 86], [41, 40], [49, 48], [52, 86]]), cloakD);
  t.paint(P.arc(35.5, 30, 14.4, 16.0, 200, 300), cloakL);
  // 兜帽里的暗
  t.paint(P.ell(35.5, 34, 9.5, 11), hex('#141828'));
  // 发光的眼睛
  t.paint(P.rr(30.6, 33.5, 33.6, 36.2, 1), hex('#ffe27a'));
  t.paint(P.rr(37.4, 33.5, 40.4, 36.2, 1), hex('#ffe27a'));
  t.paint(P.circle(32.4, 34.8, 0.7), hex('#1c1c30'));
  t.paint(P.circle(38.6, 34.8, 0.7), hex('#1c1c30'));
  // 斗篷褶皱
  t.paint(P.seg(26, 56, 24, 86, 1.4), cloakD);
  t.paint(P.seg(45, 56, 47, 86, 1.4), cloakL);
  t.paint(P.seg(30, 52, 29, 60, 1.2), cloakL);
  // 双手捧币
  const gold = hex('#f6c544'), goldD = hex('#b9801c'), goldL = hex('#ffe58a');
  t.paint(P.circle(21.5, 68, 3.6), cloakL);
  t.paint(P.circle(49.5, 68, 3.6), cloakL);
  t.paint(P.circle(35.5, 66, 12.6), goldD);
  t.paint(P.circle(35.5, 66, 11.4), gold);
  t.paint(P.ring(35.5, 66, 9.2, 10.4), goldL);
  t.paint(P.arc(35.5, 66, 10.0, 11.4, 200, 250), hex('#ffffff'));
  t.glyph(G_BTC, 31, 61, 1, hex('#6b4408'));
  // 手指压边
  t.paint(P.ell(23, 67, 2.2, 3), hex('#56638e'));
  t.paint(P.ell(48, 67, 2.2, 3), hex('#56638e'));
  // 星
  t.spark(59, 22, 3, hex('#fff6cc'));
  t.spark(11, 44, 3, hex('#fff6cc'));
  t.spark(57, 47, 2, hex('#fff6cc'));
  t.flush();
});

// 10 基金经理（罕见）—— 墨镜西装操盘手，手提公文包
ART.push((t) => {
  baseCard(t);
  const bg = hex('#cfe8de'), fg = hex('#b8d9cc');
  bgPattern(t, vstripes(bg, fg, 7, 0.5), bg);
  stamp(t, SLATE);
  const suit = hex('#30446a'), suitD = hex('#22314f'), suitL = hex('#48608c');
  // 西装肩
  t.paint(P.poly([[11, 86], [16, 68], [27, 58], [44, 58], [55, 68], [60, 86]]), suit);
  t.paint(P.poly([[40, 86], [44, 58], [55, 68], [60, 86]]), suitD);
  t.paint(P.seg(28, 60, 21, 84, 1.6), suitL);
  t.paint(P.seg(43, 60, 50, 84, 1.6), suitD);
  // 衬衫领 + 红领带
  t.paint(P.poly([[29, 58], [35.5, 72], [42, 58]]), hex('#f6f2e8'));
  t.paint(P.poly([[33, 60], [38, 60], [39, 74], [35.5, 80], [32, 74]]), hex('#d84048'));
  t.paint(P.poly([[35.5, 74], [39, 74], [35.5, 80]]), hex('#a82a36'));
  // 头
  t.paint(P.ell(35.5, 42, 10.8, 11.6), hex('#f2c79c'));
  // 油头（只盖头顶，露出脸）
  const hair = hex('#262436');
  t.paint(P.ell(35.5, 32.6, 11.4, 5.4), hair);
  t.paint(P.rect(24.8, 32.6, 26.4, 38.4), hair);
  t.paint(P.rect(44.6, 32.6, 46.2, 38.4), hair);
  t.paint(P.arc(35.5, 32.4, 6.0, 7.0, 208, 262), hex('#5a5878'));
  t.paint(P.poly([[33, 27], [38, 27], [37, 31], [34, 31]]), hex('#3c3a54'));
  // 墨镜
  t.paint(P.rr(25.2, 39.2, 34.2, 45.6, 1.8), hex('#1c1c2a'));
  t.paint(P.rr(36.8, 39.2, 45.8, 45.6, 1.8), hex('#1c1c2a'));
  t.paint(P.seg(34.2, 41.4, 36.8, 41.4, 1.6), hex('#1c1c2a'));
  t.paint(P.seg(26.4, 44, 31.6, 40.6, 1.2), hex('#8f9ac0'));
  t.paint(P.seg(38, 44, 43.2, 40.6, 1.2), hex('#8f9ac0'));
  // 鼻子
  t.paint(P.seg(35.5, 45.6, 35, 48.4, 1.3), hex('#d39c6c'));
  // 坏笑
  t.paint(P.seg(30.5, 50.5, 35.5, 52.6, 1.7), hex('#7a4a3a'));
  t.paint(P.seg(35.5, 52.6, 41, 50.2, 1.7), hex('#7a4a3a'));
  // 公文包（左下）
  const brn = hex('#9a6032'), brnD = hex('#6f421e'), brnL = hex('#c08850');
  t.paint(P.spine([[14, 72, 1.8], [14, 67, 1.7], [19, 65, 1.6], [24, 67, 1.7], [24, 72, 1.8]]), brnD);
  t.paint(P.rr(10, 71, 34, 87, 3), brnD);
  t.paint(P.rr(11.4, 72.4, 32.6, 85.6, 2.4), brn);
  t.paint(P.rect(11.4, 73, 32.6, 75), brnL);
  t.paint(P.rr(19, 73.6, 25, 79.6, 1.2), hex('#f2b93c'));
  t.paint(P.rect(21, 75.6, 23, 77.6), hex('#6f421e'));
  for (const [x, y] of [[13.5, 77], [30.5, 77], [13.5, 83], [30.5, 83]]) t.paint(P.circle(x, y, 0.8), hex('#e0b070'));
  t.spark(52, 30, 2, hex('#ffffff'));
  t.flush();
});

// 11 满仓小丑（罕见）—— 塞爆的钞票钱包
ART.push((t) => {
  baseCard(t);
  const bg = hex('#f2e4bd'), fg = hex('#e5d094');
  bgPattern(t, stripes(bg, fg, 8, 0.5, 1, 1), bg);
  stamp(t, SLATE);
  // 钞票（扇形展开）
  const g1 = hex('#4fa864'), g2 = hex('#74c688'), g3 = hex('#3a8a52'), gD = hex('#245e38');
  t.paint(P.poly([[20, 48], [15, 26], [29, 21], [33, 46]]), g3);
  t.paint(P.poly([[41, 46], [45, 21], [58, 26], [51, 48]]), g2);
  t.paint(P.poly([[27, 48], [29, 18], [42, 18], [43, 48]]), g1);
  // 钞票内框与小圆章
  t.paint(P.seg(33, 23, 32, 42, 1.0), g2);
  t.paint(P.seg(38, 23, 38.5, 42, 1.0), g2);
  t.paint(P.circle(35.5, 30, 3.4), g2);
  t.paint(P.circle(35.5, 30, 2.3), g1);
  t.text('$', 33, 25, 2, gD);
  t.paint(P.seg(21, 29, 26, 40, 1.0), g2);
  // 钱包后片
  const lth = hex('#a86a36'), lthD = hex('#7a4a26'), lthL = hex('#c98a52'), lthDD = hex('#4a2c14');
  t.paint(P.rr(12, 44, 59, 76, 4.5), lthD);
  t.paint(P.rr(15, 47, 56, 73, 3), lthDD);
  // 钱包前片
  t.paint(P.rr(12, 52, 59, 76, 4), lth);
  t.paint(P.rr(13.4, 53.4, 57.6, 74.6, 3), lth, 255);
  t.paint(P.rect(13, 53, 58, 55), lthL);
  // 缝线
  for (let x = 16; x <= 55; x += 3) { t.paint(P.rect(x, 57.4, x + 1, 57.9), hex('#e6c088')); t.paint(P.rect(x, 70.4, x + 1, 70.9), hex('#e6c088')); }
  // 搭扣带
  t.paint(P.rr(30, 52, 41, 75, 2), lthD);
  t.paint(P.rr(31.4, 53.4, 39.6, 74, 1.6), hex('#8f5a2e'));
  const gold = hex('#f2b93c'), goldD = hex('#c4861c'), goldL = hex('#ffe286');
  t.paint(P.circle(35.5, 63.5, 3.6), goldD);
  t.paint(P.circle(35.5, 63.5, 2.8), gold);
  t.paint(P.circle(34.4, 62.4, 0.9), goldL);
  // 飞出的金币
  for (const [x, y, r] of [[17, 34, 3.2], [54, 37, 2.8], [14, 48, 2.6]]) {
    t.paint(P.circle(x, y, r), goldD);
    t.paint(P.circle(x, y - 0.3, r - 1.1), gold);
    t.paint(P.circle(x - 0.6, y - 1, 0.6), goldL);
  }
  t.spark(47, 15, 2, hex('#ffffff'));
  t.spark(11, 42, 2, hex('#ffffff'));
  t.flush();
});

// 12 空仓王（普通）—— 空钱包 + 王冠 + 飞蛾
ART.push((t) => {
  baseCard(t);
  const bg = hex('#d8e2e8'), fg = hex('#c2d1da');
  bgPattern(t, stripes(bg, fg, 8, 0.5, 1, -1), bg);
  stamp(t, SLATE);
  const gold = hex('#f5c33f'), goldD = hex('#bf8a1e'), goldL = hex('#ffe58a');
  const lth = hex('#4d8ea6'), lthD = hex('#2f667c'), lthL = hex('#7cb8cc');
  // 钱包后片（张开的“空嘴”）
  t.paint(P.rr(13, 48, 58, 76, 5), lthD);
  t.paint(P.rr(17, 52, 54, 72, 3), hex('#16242e'));
  t.paint(P.rect(17, 52, 54, 55), hex('#0e1820'));
  // 蛛网
  const web = hex('#5a8094');
  t.paint(P.seg(18, 55, 32, 55, 0.9), web);
  t.paint(P.seg(18, 55, 29, 62, 0.9), web);
  t.paint(P.seg(18, 55, 25, 68, 0.9), web);
  t.paint(P.seg(18, 55, 19, 70, 0.9), web);
  t.paint(P.arc(18, 55, 8, 9.4, 10, 88), web);
  t.paint(P.arc(18, 55, 13, 14.4, 10, 88), web);
  // 钱包前片（翻开的上盖）
  t.paint(P.rr(13, 44, 58, 54, 4), lth);
  t.paint(P.rect(15, 45.4, 56, 47.4), lthL);
  for (let x = 17; x <= 53; x += 3.4) t.paint(P.rect(x, 51, x + 1, 51.6), lthL);
  t.paint(P.circle(35.5, 48.6, 2.2), lthL);
  t.paint(P.circle(35.5, 48.6, 1.2), lthD);
  // 王冠（歪戴在钱包左上角，压住盖沿）
  t.paint(P.poly([[13, 45], [11, 31], [18, 38], [23, 27], [28, 38], [35, 32], [33, 45]]), gold);
  t.paint(P.poly([[13, 45], [33, 45], [33, 49], [13, 49]]), goldD);
  t.paint(P.poly([[13, 45], [33, 45], [32.4, 46.6], [13.6, 46.6]]), goldL);
  t.paint(P.circle(23, 42.4, 1.8), hex('#d8485c'));
  t.paint(P.circle(16.6, 42.8, 1.4), hex('#3f9fa8'));
  t.paint(P.circle(29.4, 42.8, 1.4), hex('#5ac878'));
  t.paint(P.circle(23, 27, 1.6), goldL);
  t.paint(P.poly([[17.6, 37], [18.6, 42], [19.4, 37]]), goldL);
  t.paint(P.poly([[26.6, 37], [27.4, 42], [28.2, 37.6]]), goldD);
  // 大飞蛾 + 虚线轨迹
  const moth = hex('#efe2c0'), mothD = hex('#c9b68a');
  for (const [x, y] of [[42.4, 44], [41.4, 41], [41.2, 38]]) t.paint(P.circle(x, y, 1.0), hex('#8fa6b6'));
  t.paint(P.poly([[46, 31], [39, 23], [41, 34]]), moth);
  t.paint(P.poly([[48, 31], [57, 23], [55, 35]]), mothD);
  t.paint(P.poly([[46, 33], [42, 37], [45, 36]]), mothD);
  t.paint(P.poly([[48, 33], [53, 38], [49, 36]]), moth);
  t.paint(P.ell(47, 32, 1.4, 3.4), hex('#6a5a4a'));
  t.paint(P.circle(46.6, 28.2, 1.1), hex('#6a5a4a'));
  t.paint(P.seg(46.4, 27.4, 44.6, 24.6, 0.8), hex('#6a5a4a'));
  t.paint(P.seg(47, 27.4, 48.6, 24.6, 0.8), hex('#6a5a4a'));
  // 小蜘蛛挂在右边
  t.paint(P.seg(52, 56, 52, 46, 0.8), web);
  t.paint(P.circle(52, 58.6, 2.2), hex('#2c3a46'));
  t.paint(P.circle(52, 56.4, 1.4), hex('#48596a'));
  for (const [dx, dy] of [[-3.6, -1.6], [-3.6, 1.6], [3.6, -1.6], [3.6, 1.6]]) t.paint(P.seg(52, 58, 52 + dx, 58 + dy, 0.8), hex('#2c3a46'));
  t.flush();
});

// 13 波段小丑（稀有）—— 小丑冲浪：骑在巨浪上
ART.push((t) => {
  baseCard(t);
  // 天空
  bgPattern(t, (x, y) => (y < 26 ? hex('#8fd0e8') : y < 58 ? hex('#a9dcee') : hex('#c2e8f4')), hex('#a9dcee'));
  // 太阳
  t.paint(P.circle(58, 17.4, 5.4), hex('#ffe58a'));
  t.paint(P.circle(58, 17.4, 3.6), hex('#fff2b8'));
  // 远海
  t.paint(P.poly([[4, 70], [67, 70], [67, 90], [4, 90]]), hex('#5fa8cc'));
  for (const [x, y] of [[14, 74], [30, 77], [46, 73], [58, 78], [22, 82], [40, 84], [54, 84], [12, 86]]) {
    t.paint(P.seg(x - 3, y, x + 3, y, 1.2), hex('#a9dcee'));
  }
  // 巨浪主体
  const wD = hex('#2a72ac'), wM = hex('#3f92c8'), wL = hex('#66b8e0');
  t.paint(P.poly([[4, 88], [5, 70], [10, 54], [20, 43], [33, 38], [46, 41], [55, 52], [58, 64], [54, 74], [46, 80], [50, 86], [30, 88]]), wD);
  t.paint(P.poly([[10, 54], [20, 43], [33, 38], [46, 41], [41, 50], [30, 51], [20, 57], [13, 66]]), wM);
  t.paint(P.poly([[20, 43], [33, 38], [46, 41], [43, 45], [32, 43], [22, 48]]), wL);
  // 浪头白沫（卷曲的爪子）
  const foam = hex('#f4fbff'), foamS = hex('#cfe8f4');
  const crest = [[20, 43, 3.2], [26, 39, 3.6], [33, 37, 3.8], [40, 38, 3.6], [46, 41, 3.4], [51, 46, 3.0], [55, 52, 2.8], [57, 59, 2.4]];
  for (const [x, y, r] of crest) t.paint(P.circle(x + 0.8, y + 1.4, r), foamS);
  for (const [x, y, r] of crest) t.paint(P.circle(x, y, r), foam);
  for (const [x, y, r] of [[60, 63, 1.8], [58, 66, 1.5], [62, 58, 1.4], [54, 50, 1.4]]) t.paint(P.circle(x, y, r), foam);
  // 浪身白线
  const streak = hex('#9fd8f0');
  t.paint(P.seg(14, 62, 24, 52, 1.4), streak);
  t.paint(P.seg(18, 70, 30, 58, 1.4), streak);
  t.paint(P.seg(26, 76, 38, 64, 1.4), streak);
  // 冲浪板
  t.paint(P.spine([[24, 66, 2.4], [34, 62, 2.8], [46, 57, 2.4]]), hex('#f6c544'));
  t.paint(P.spine([[28, 64.4, 0.8], [34, 62, 0.9], [42, 59, 0.8]]), hex('#d84048'));
  // 小丑冲浪手
  const suit = hex('#2f8f8a'), suitD = hex('#1f6a68'), skinC = hex('#f6efe2');
  // 腿
  t.paint(P.spine([[34, 56, 2.0], [34, 60, 1.8], [32, 63, 1.6]]), hex('#2c3450'));
  t.paint(P.spine([[40, 56, 2.0], [41, 59, 1.8], [43, 61, 1.6]]), hex('#2c3450'));
  // 身体
  t.paint(P.rr(32, 42, 43, 57, 3.2), suit);
  t.paint(P.rect(40, 43, 42, 56), suitD);
  // 手臂（张开保持平衡）
  t.paint(P.spine([[33, 46, 2.0], [26, 44, 1.8], [21, 40, 1.5]]), suit);
  t.paint(P.spine([[42, 46, 2.0], [49, 43, 1.8], [54, 38, 1.5]]), suit);
  t.paint(P.circle(20.4, 39.6, 1.9), skinC);
  t.paint(P.circle(54.6, 37.4, 1.9), skinC);
  // 头
  t.paint(P.circle(37.5, 36.6, 5.4), skinC);
  // 帽子（双角）
  t.paint(P.spine([[34, 33, 2.6], [29, 29, 2.0], [24, 25, 1.0]]), hex('#d8485c'));
  t.paint(P.spine([[41, 33, 2.6], [45, 29, 1.9], [48.6, 26.6, 1.0]]), hex('#f2b93c'));
  t.paint(P.circle(23.4, 24.4, 1.8), hex('#f2b93c'));
  t.paint(P.circle(49.2, 26, 1.5), hex('#f2b93c'));
  t.paint(P.rect(33, 31, 42, 32.6), hex('#f2b93c'));
  // 笑脸
  t.paint(P.circle(35.6, 37, 0.9), hex('#2c2836'));
  t.paint(P.circle(39.8, 37, 0.9), hex('#2c2836'));
  t.paint(P.seg(35.2, 39.2, 37.6, 40.6, 1.2), hex('#c8343e'));
  t.paint(P.seg(37.6, 40.6, 40, 39.2, 1.2), hex('#c8343e'));
  // 飞溅水花
  for (const [x, y, r] of [[14, 38, 1.6], [58, 30, 1.4], [50, 44, 1.3], [20, 30, 1.2]]) t.paint(P.circle(x, y, r), foam);
  t.flush();
});

// 14 空投小丑（罕见）—— 红白降落伞空投补给箱到小丑镇
ART.push((t) => {
  baseCard(t);
  bgPattern(t, (x, y) => (y < 34 ? hex('#9fd4ee') : hex('#b8e0f2')), hex('#a9d8ee'));
  // 云
  const cloud = hex('#f4fbff'), cloudS = hex('#d6ebf7');
  for (const [cx, cy, s] of [[16, 44, 1], [56, 48, 0.9], [22, 22, 0.8]]) {
    t.paint(P.or(P.circle(cx - 6 * s, cy, 3.4 * s), P.circle(cx - 1.5 * s, cy - 2.2 * s, 4.4 * s), P.circle(cx + 4.4 * s, cy - 0.6 * s, 3.8 * s), P.circle(cx + 8 * s, cy + 1 * s, 2.8 * s)), cloudS);
    t.paint(P.or(P.circle(cx - 6 * s, cy - 0.8 * s, 3.0 * s), P.circle(cx - 1.5 * s, cy - 3 * s, 4.0 * s), P.circle(cx + 4 * s, cy - 1.4 * s, 3.4 * s), P.circle(cx + 7.4 * s, cy + 0.2 * s, 2.4 * s)), cloud);
  }
  // 伞盖
  const red = hex('#e25058'), redD = hex('#b23a44'), cream = hex('#f6f1e4'), creamD = hex('#d9d0b8');
  const dome = P.and(P.ell(35.5, 32, 24, 20), (x, y) => y <= 32);
  t.paint(dome, cream);
  const gore = (a0, a1) => P.and(dome, P.ewedge(35.5, 32, 24, 20, a0, a1));
  t.paint(P.and(gore(-180, -150), (x, y) => y <= 34), red);
  t.paint(gore(-120, -90), red);
  t.paint(gore(-60, -30), red);
  // 伞盖暗部（底部弧带）
  t.paint(P.and(P.ell(35.5, 32, 24, 20), (x, y) => y > 27 && y <= 32, P.not(P.ewedge(35.5, 32, 24, 20, -180, -150))), creamD);
  t.paint(P.ell(35.5, 32, 24, 3.2), redD);
  // 伞沿扇贝边
  for (let i = 0; i < 7; i++) {
    const x = 13.4 + i * 7.36;
    t.paint(P.circle(x, 35.4, 3.3), i % 2 === 0 ? red : hex('#f6f1e4'));
    t.paint(P.circle(x, 34.4, 1.4), i % 2 === 0 ? hex('#f68088') : hex('#ffffff'));
  }
  // 伞绳
  const rope = hex('#dbe4ea');
  for (const [x0, y0, x1, y1] of [[16, 37, 30, 55], [24, 38, 32, 55], [47, 38, 39, 55], [55, 37, 41, 55]]) t.paint(P.seg(x0, y0, x1, y1, 1.2), rope);
  // 补给箱
  const wood = hex('#b07a40'), woodD = hex('#7c4e24'), woodL = hex('#d09a5c');
  t.paint(P.rr(27, 54, 44, 71, 2.4), wood);
  t.paint(P.rr(28.4, 55.4, 42.6, 69.6, 1.8), woodL);
  t.paint(P.seg(29, 55.6, 42, 69.4, 1.8), woodD);
  t.paint(P.seg(42, 55.6, 29, 69.4, 1.8), woodD);
  t.paint(P.rect(28.4, 55.4, 42.6, 57), wood);
  const gold = hex('#f2b93c'), goldD = hex('#c4861c');
  t.paint(P.circle(35.5, 62.6, 4.4), goldD);
  t.paint(P.circle(35.5, 62.6, 3.5), gold);
  t.paint(P.circle(34.4, 61.4, 1), hex('#ffe286'));
  // 箱底小挂旗/流苏
  t.paint(P.seg(35.5, 71, 35.5, 75, 1.2), rope);
  t.paint(P.circle(35.5, 76, 2), red);
  // 小镇屋顶（底部两角）
  t.paint(P.poly([[8, 85], [19, 78], [30, 85]]), hex('#c84048'));
  t.paint(P.rr(11, 85, 27, 89, 1), hex('#f0e6cc'));
  t.paint(P.rect(17, 86, 20, 89), hex('#b07a40'));
  t.paint(P.poly([[42, 86], [52, 79], [62, 86]]), hex('#3f6ea8'));
  t.paint(P.rr(45, 86, 59, 89, 1), hex('#e8dcc0'));
  t.paint(P.rect(50, 86.4, 53, 89), hex('#b07a40'));
  t.paint(P.circle(14, 86.6, 1.1), hex('#ffe27a'));
  t.paint(P.circle(46, 87, 1.1), hex('#ffe27a'));
  // 动感线
  t.paint(P.seg(24, 60, 24, 64, 1.2), hex('#ffffff'));
  t.paint(P.seg(47, 60, 47, 64, 1.2), hex('#ffffff'));
  t.flush();
});

// 15 带货主播（罕见）—— 复古电视里的带货小丑
ART.push((t) => {
  baseCard(t);
  const bg = hex('#f2e2d4'), fg = hex('#e6c9b4');
  bgPattern(t, dotsPat(bg, fg, 9, 1.9), bg);
  stamp(t, SLATE);
  const slateInk = hex('#3a2c38');
  // 天线
  t.paint(P.seg(33, 20, 23, 10, 1.6), slateInk);
  t.paint(P.seg(38, 20, 49, 9, 1.6), slateInk);
  t.paint(P.circle(22.6, 9.6, 2.0), hex('#f2b93c'));
  t.paint(P.circle(49.4, 8.6, 2.0), hex('#f2b93c'));
  // 机身
  const body = hex('#d85a4c'), bodyD = hex('#a33a36'), bodyL = hex('#f08070');
  t.paint(P.rr(12, 18, 59, 76, 6), bodyD);
  t.paint(P.rr(13.4, 19.4, 57.6, 74.6, 5), body);
  t.paint(P.rr(15, 21, 56, 25, 2), bodyL);
  // 屏幕
  t.paint(P.rr(17, 26, 54, 64, 4), hex('#2c2438'));
  t.paint(P.rr(19, 28, 52, 62, 3), hex('#8fd8e8'));
  t.paint(P.rr(19, 28, 52, 40, 3), hex('#aee6f2'));
  // 屏幕里的带货小丑
  // 身体（金西装）
  t.paint(P.poly([[26, 62], [29, 49], [42, 49], [45, 62]]), hex('#f2b93c'));
  t.paint(P.poly([[33, 50], [35.5, 55], [38, 50]]), hex('#f6f2e8'));
  t.paint(P.poly([[33.6, 51], [37.4, 51], [36.2, 60], [34.8, 60]]), hex('#d84048'));
  // 手臂（举着喇叭）
  t.paint(P.spine([[42, 52, 1.8], [47, 48, 1.6], [50, 44, 1.4]]), hex('#f2b93c'));
  // 喇叭
  t.paint(P.poly([[48, 41], [54, 34], [54, 46]]), hex('#ffe286'));
  t.paint(P.rr(53, 33, 55, 47, 1), hex('#d84048'));
  t.paint(P.arc(55, 40, 3, 4.2, -30, 30), hex('#ffffff'));
  // 头
  t.paint(P.ell(35.5, 41, 7.2, 7.4), hex('#f6efe2'));
  // 帽
  t.paint(P.spine([[32, 37, 2.6], [26, 33, 2.0], [21, 30, 1.0]]), hex('#2f9da8'));
  t.paint(P.spine([[39, 37, 2.6], [45, 32, 2.0], [50, 28, 1.0]]), hex('#d84858'));
  t.paint(P.circle(20.4, 29.4, 1.8), hex('#f2b93c'));
  t.paint(P.circle(50.6, 27.4, 1.8), hex('#f2b93c'));
  t.paint(P.rect(30, 35.4, 41, 37.2), hex('#d84858'));
  // 五官
  t.paint(P.circle(32.6, 41.6, 1.0), slateInk);
  t.paint(P.circle(38.4, 41.6, 1.0), slateInk);
  t.paint(P.circle(30, 44.4, 1.4), hex('#f08a8a'));
  t.paint(P.circle(41, 44.4, 1.4), hex('#f08a8a'));
  t.paint(P.ell(35.5, 45.6, 2.8, 1.8), hex('#c8343e'));
  // 屏幕扫描高光线
  t.paint(P.seg(21, 31, 28, 31, 1.0), hex('#ffffff'));
  t.paint(P.seg(21, 34, 24, 34, 1.0), hex('#ffffff'));
  // 屏幕反光
  t.paint(P.seg(22, 54, 28, 48, 1.2), hex('#d8f4fa'));
  // 底部面板：旋钮 + 喇叭孔
  t.paint(P.rr(17, 66, 54, 73, 2.2), bodyD);
  const gold = hex('#f2b93c'), goldD = hex('#c4861c');
  t.paint(P.circle(23, 69.5, 2.8), goldD); t.paint(P.circle(23, 69.5, 2.0), gold); t.paint(P.seg(23, 69.5, 24.4, 68, 1.0), goldD);
  t.paint(P.circle(30.5, 69.5, 2.4), goldD); t.paint(P.circle(30.5, 69.5, 1.6), gold);
  for (let x = 38; x <= 50; x += 2.6) t.paint(P.rect(x, 68, x + 1, 71), hex('#7c2a28'));
  // LIVE 红点
  t.paint(P.circle(52.4, 22.6, 1.8), hex('#ff4a4a'));
  t.paint(P.circle(51.8, 22, 0.6), hex('#ffffff'));
  // 机脚
  t.paint(P.rr(19, 76, 26, 80, 1.4), slateInk);
  t.paint(P.rr(45, 76, 52, 80, 1.4), slateInk);
  t.flush();
});

// 16 黄牛小丑（普通）—— 戴小丑领的牛头（不是收音机！）
ART.push((t) => {
  baseCard(t);
  const bg = hex('#f3e6ba'), fg = hex('#e8d494');
  bgPattern(t, stripes(bg, fg, 9, 0.5, 1, 1), bg);
  stamp(t, SLATE);
  const ochre = hex('#c98a3c'), ochreD = hex('#9c6328'), ochreL = hex('#e6ac5c');
  const ivory = hex('#efe2c0'), ivoryD = hex('#cbb48a');
  const ink = hex('#33283c');
  // 牛角（粗根细尖，向上内弯）
  t.paint(P.spine([[23, 32, 3.8], [16, 28, 3.4], [12, 21, 2.6], [12, 13, 1.1]]), ivoryD);
  t.paint(P.spine([[48, 32, 3.8], [55, 28, 3.4], [59, 21, 2.6], [59, 13, 1.1]]), ivoryD);
  t.paint(P.spine([[23, 31.4, 2.6], [16.6, 27.4, 2.3], [13, 20.6, 1.7], [12.8, 15, 0.6]]), ivory);
  t.paint(P.spine([[48, 31.4, 2.6], [54.4, 27.4, 2.3], [58, 20.6, 1.7], [58.2, 15, 0.6]]), ivory);
  // 耳朵
  t.paint(P.ell(16, 41, 5.6, 3.4), ochreD);
  t.paint(P.ell(16.4, 41, 3.6, 1.9), hex('#e8a8a0'));
  t.paint(P.ell(55, 41, 5.6, 3.4), ochreD);
  t.paint(P.ell(54.6, 41, 3.6, 1.9), hex('#e8a8a0'));
  // 牛头
  t.paint(P.ell(35.5, 45, 16, 14.6), ochreD);
  t.paint(P.ell(35.5, 44.4, 15, 13.6), ochre);
  t.paint(P.ell(35.5, 36.4, 9, 5), ochreL);
  // 怒眉
  t.paint(P.seg(20.5, 38, 30, 41, 2.6), ink);
  t.paint(P.seg(50.5, 38, 41, 41, 2.6), ink);
  // 眼睛
  t.paint(P.ell(26.5, 44.6, 2.6, 3.0), ink);
  t.paint(P.ell(44.5, 44.6, 2.6, 3.0), ink);
  t.paint(P.circle(27.4, 43.4, 0.8), hex('#ffffff'));
  t.paint(P.circle(45.4, 43.4, 0.8), hex('#ffffff'));
  // 大鼻镜（浅色口鼻）
  t.paint(P.ell(35.5, 57, 12, 8.8), hex('#b07a40'));
  t.paint(P.ell(35.5, 56.4, 11, 7.9), hex('#f0d0a0'));
  t.paint(P.ell(31, 55, 2.2, 1.5), ink);
  t.paint(P.ell(40, 55, 2.2, 1.5), ink);
  t.paint(P.seg(31.5, 61.4, 35.5, 62.8, 1.4), ink);
  t.paint(P.seg(35.5, 62.8, 39.5, 61.4, 1.4), ink);
  // 金鼻环（穿在鼻中隔上，垂到领口前）
  const gold = hex('#f2b93c'), goldD = hex('#c4861c'), goldL = hex('#ffe286');
  // 小丑领
  const collar = hex('#d0484c'), collarD = hex('#9a2c36');
  t.paint(P.poly([[18, 72], [28, 67], [43, 67], [53, 72], [55, 83], [48, 76.5], [42, 83], [35.5, 74], [29, 83], [23, 76.5], [16, 83]]), collar);
  t.paint(P.poly([[35.5, 74], [42, 83], [48, 76.5], [55, 83], [53, 72], [43, 67], [38.5, 68]]), collarD);
  for (const [x, y, r] of [[16.6, 83.4, 2.1], [23, 77, 2.0], [48, 77, 2.0], [55.4, 83.4, 2.1]]) {
    t.paint(P.circle(x, y, r), goldD); t.paint(P.circle(x, y, r - 0.6), gold);
    t.paint(P.circle(x - 0.5, y - 0.5, 0.5), goldL);
  }
  t.paint(P.ring(35.5, 66.6, 4.5, 6.5), goldD);
  t.paint(P.ring(35.5, 66.6, 4.9, 6.0), gold);
  t.paint(P.circle(31.2, 63.6, 0.9), goldL);
  t.flush();
});

// 17 野生香蕉（普通）—— 带叶子的真香蕉 + 蕉花
ART.push((t) => {
  baseCard(t);
  const bg = hex('#e6efc2'), fg = hex('#cfe0a0');
  bgPattern(t, argyle(bg, fg, 12, 4.2), bg);
  stamp(t, SLATE);
  // 后面一支小香蕉（暗一点）
  const spB = bananaSpine([47, 24], [58, 46], [44, 72], 7.2);
  drawBanana(t, spB, { base: hex('#e8b734'), shade: hex('#c08a1e'), hi: hex('#f8d870'), ridge: hex('#d29c22') });
  // 后面香蕉的柄
  t.paint(P.rr(45, 18, 50, 26, 2), hex('#7f8a38'));
  // 叶子
  const leaf = hex('#5aa848'), leafD = hex('#3a7a32'), leafL = hex('#86cc6c');
  t.paint(P.spine([[40, 20, 2.2], [47, 13, 3.2], [56, 12, 2.6], [60, 15, 0.8]]), leafD);
  t.paint(P.spine([[41, 18.6, 1.8], [47, 12.4, 2.4], [55, 11.6, 1.8]]), leaf);
  t.paint(P.seg(43, 17.4, 57, 12.4, 0.9), leafL);
  // 主香蕉
  const spA = bananaSpine([27, 24], [9, 58], [46, 76], 9.8);
  drawBanana(t, spA, { base: hex('#f9d43e'), shade: hex('#d49c1e'), hi: hex('#ffe98a'), ridge: hex('#e4b428') });
  // 褐色熟斑
  for (const [x, y] of [[17, 56], [21, 64], [26, 70], [34, 73], [40, 73]]) t.paint(P.circle(x, y, 1.1), hex('#8a5a1e'));
  // 主香蕉的蕉蒂（果柄）
  t.paint(P.poly([[24, 20], [29, 20], [30, 28], [26, 29]]), hex('#7f8a38'));
  t.paint(P.rect(24, 20, 29, 22), hex('#4f5a20'));
  // 蕉花（末端暗红/紫的花苞）
  t.paint(P.spine([[47, 77, 2.2], [51, 80, 1.8], [54, 83, 0.8]]), hex('#6a3a58'));
  t.paint(P.circle(52.6, 81.4, 1.4), hex('#8a5a78'));
  // 高光星
  t.spark(13, 44, 2, hex('#ffffff'));
  t.spark(56, 46, 2, hex('#ffffff'));
  t.flush();
});

// 18 变脸小丑（罕见）—— 折扇上的三张脸谱，中间一张左右异色
ART.push((t) => {
  baseCard(t);
  const bg = hex('#efe2c2'), fg = hex('#dfcca2');
  bgPattern(t, argyle(bg, fg, 13, 4.6), bg);
  stamp(t, SLATE);
  // 折扇
  const fanD = hex('#b67a24'), fan = hex('#efbf4c'), fanL = hex('#ffe38a');
  t.paint(P.ewedge(35.5, 77, 27, 35, -158, -22), fanD);
  t.paint(P.ewedge(35.5, 77, 24.5, 32.5, -154, -26), fan);
  for (let a = -148; a <= -32; a += 14.5) {
    const rad = a * Math.PI / 180;
    t.paint(P.seg(35.5, 77, 35.5 + 26 * Math.cos(rad), 77 + 26 * Math.sin(rad), 1.1), a % 29 > 15 ? fanD : fanL);
  }
  t.paint(P.arc(35.5, 77, 24.5, 26.5, -154, -26), fanD);
  // 左脸谱（青）
  const maskL = P.ell(20.5, 45, 7.2, 9.2);
  t.paint(maskL, hex('#5fb0cf'));
  t.paint(P.and(maskL, (x, y) => x > 22.5), hex('#4a97b8'));
  t.paint(P.circle(18.2, 41.2, 1.5), hex('#a8e2f2'));
  t.paint(P.ell(17.6, 44, 2.3, 1.3), hex('#2e4350'));
  t.paint(P.ell(23.6, 44, 2.3, 1.3), hex('#2e4350'));
  t.paint(P.ell(20.5, 50, 2.7, 1.4), hex('#2e4350'));
  t.paint(P.poly([[20.5, 35.8], [22.8, 38.8], [20.5, 41.8], [18.2, 38.8]]), hex('#ffe38a'));
  // 右脸谱（红）
  const maskR = P.ell(50.5, 45, 7.2, 9.2);
  t.paint(maskR, hex('#d85b58'));
  t.paint(P.and(maskR, (x, y) => x < 48.5), hex('#bd464e'));
  t.paint(P.circle(48.6, 41.2, 1.5), hex('#f6a89c'));
  t.paint(P.ell(47.4, 44, 2.3, 1.3), hex('#2e4350'));
  t.paint(P.ell(53.4, 44, 2.3, 1.3), hex('#2e4350'));
  t.paint(P.ell(50.5, 50, 2.7, 1.4), hex('#2e4350'));
  t.paint(P.poly([[50.5, 35.8], [52.8, 38.8], [50.5, 41.8], [48.2, 38.8]]), hex('#ffe38a'));
  // 中间主脸谱（左右异色）
  const maskC = P.ell(35.5, 34, 9.6, 11.6);
  t.paint(maskC, hex('#8a68b8'));
  t.paint(P.and(maskC, (x, y) => x >= 35.5), hex('#f2c14e'));
  t.paint(P.circle(30.8, 26.2, 1.5), hex('#c2a8e6'));
  t.paint(P.ell(31.5, 32, 2.7, 1.9), hex('#fbf3e0'));
  t.paint(P.ell(39.5, 32, 2.7, 1.9), hex('#fbf3e0'));
  t.paint(P.circle(31.8, 32.1, 1.0), hex('#2e3540'));
  t.paint(P.circle(39.2, 32.1, 1.0), hex('#2e3540'));
  t.paint(P.ell(35.5, 39.8, 3.6, 1.7), hex('#2e3540'));
  t.paint(P.poly([[35.5, 22.8], [38, 26.2], [35.5, 29.6], [33, 26.2]]), hex('#fbf3e0'));
  // 扇轴与流苏
  t.paint(P.circle(35.5, 77, 3.2), fanD);
  t.paint(P.circle(35.5, 77, 2.0), hex('#d8485c'));
  t.paint(P.seg(35.5, 80, 35.5, 86, 1.6), hex('#d8485c'));
  t.paint(P.circle(35.5, 86.5, 1.7), fanD);
  t.spark(52, 24, 2, hex('#ffffff'));
  t.spark(15, 26, 2, hex('#ffffff'));
  t.flush();
});

// 19 细菌（普通）—— 培养皿里的绿色细菌，正在分裂
ART.push((t) => {
  baseCard(t);
  const bg = hex('#dcebd6'), fg = hex('#bedac0');
  bgPattern(t, gridDots(bg, fg, 8, 1.4), bg);
  stamp(t, SLATE);
  // 培养皿
  const rimD = hex('#4f7a84'), rim = hex('#7faab2'), dish = hex('#f0f8e9'), dishSh = hex('#d8ead2');
  t.paint(P.circle(34, 50, 23.5), rimD);
  t.paint(P.circle(34, 50, 22), rim);
  t.paint(P.circle(34, 50, 20.2), dishSh);
  t.paint(P.circle(33.2, 49.2, 19.0), dish);
  t.paint(P.arc(34, 50, 16.2, 18.4, -152, -108), hex('#ffffff'));
  t.paint(P.arc(34, 50, 19.4, 21.0, 35, 82), hex('#a8ccd2'));
  // 主细菌（胶囊状）
  const gD = hex('#2f7a42'), g = hex('#78cf69'), gL = hex('#c2f2a6');
  t.paint(P.spine([[25, 54, 2.0], [19.5, 59, 1.6], [16.5, 56.5, 1.0]]), gD);
  t.paint(P.spine([[43, 45, 2.0], [48.5, 40.5, 1.6], [52, 42.5, 1.0]]), gD);
  t.paint(P.rr(25.5, 41.5, 42.5, 58.5, 9), gD);
  t.paint(P.rr(27.2, 43, 41, 57, 7.5), g);
  t.paint(P.rr(29, 44.2, 37, 46.6, 1.5), gL);
  t.paint(P.circle(30.6, 49.2, 1.4), hex('#274235'));
  t.paint(P.circle(37.4, 49.2, 1.4), hex('#274235'));
  t.paint(P.circle(31.1, 48.6, 0.5), hex('#ffffff'));
  t.paint(P.circle(37.9, 48.6, 0.5), hex('#ffffff'));
  t.paint(P.seg(30.8, 53.5, 32.8, 54.8, 0.8), hex('#274235'));
  t.paint(P.seg(32.8, 54.8, 35.2, 55.0, 0.8), hex('#274235'));
  t.paint(P.seg(35.2, 55.0, 37.2, 53.5, 0.8), hex('#274235'));
  // 正在分裂的一对小球菌
  t.paint(P.circle(47, 33.5, 3.2), gD);
  t.paint(P.circle(51.8, 35.6, 3.2), gD);
  t.paint(P.circle(47, 33.5, 2.0), g);
  t.paint(P.circle(51.8, 35.6, 2.0), g);
  t.paint(P.circle(46.4, 32.9, 0.7), gL);
  t.paint(P.circle(51.2, 35.0, 0.6), gL);
  // 一串小链菌
  for (const [x, y, r] of [[20.5, 62, 2.1], [23.6, 65.6, 1.9], [27.4, 67.6, 1.7], [19.8, 37.2, 1.8], [23.2, 34.2, 1.6]]) {
    t.paint(P.circle(x, y, r), gD);
    t.paint(P.circle(x, y, r - 0.8), hex('#9ee08c'));
  }
  // 小黄点
  for (const [x, y] of [[42, 65], [46, 60], [31, 36], [24, 47]]) {
    t.paint(P.circle(x, y, 1.0), hex('#f0cf5a'));
  }
  t.spark(52, 24, 2, hex('#ffffff'));
  t.spark(14, 31, 2, hex('#ffffff'));
  t.flush();
});

// 20 多指（罕见）—— 七指紫手套
ART.push((t) => {
  baseCard(t);
  const bg = hex('#f4dcae'), fg = hex('#eac98c');
  bgPattern(t, stripes(bg, fg, 9, 0.5, 1, 1), bg);
  stamp(t, SLATE);
  const gD = hex('#5c428e'), g = hex('#8a68be'), gL = hex('#b99fe2');
  const fingers = [
    [[25, 62, 3.2], [16.5, 58, 2.7], [11.5, 53.5, 2.1]],
    [[26, 56, 3.2], [18.5, 40, 2.8], [15.2, 29.5, 2.2]],
    [[29.5, 54, 3.2], [24.2, 35, 2.8], [22, 23.2, 2.2]],
    [[32.5, 52.5, 3.3], [30.2, 31, 2.9], [29.2, 18.2, 2.3]],
    [[36.5, 52.5, 3.3], [38, 31, 2.9], [39.2, 18.2, 2.3]],
    [[40.5, 54, 3.2], [46, 34.5, 2.8], [49, 23.2, 2.2]],
    [[43.5, 56, 3.2], [52, 41, 2.8], [56.2, 31, 2.1]],
  ];
  for (const sp of fingers) {
    t.paint(P.spine(sp.map(([x, y, r]) => [x + 1.1, y + 1.4, r])), gD);
    t.paint(P.spine(sp), g);
    t.paint(P.spine(sp.slice(1).map(([x, y, r]) => [x - 0.7, y - 0.8, r * 0.30])), gL);
  }
  // 手掌
  t.paint(P.ell(36.6, 64.5, 13, 14), gD);
  t.paint(P.ell(35.5, 63, 13, 14), g);
  t.paint(P.ell(31, 58.5, 4, 4.5), gL);
  t.paint(P.seg(27.5, 64, 31.5, 66, 0.9), gD);
  t.paint(P.seg(28, 69, 32.5, 70, 0.9), gD);
  // 袖口
  t.paint(P.rr(23, 73, 48, 82, 4), hex('#b67a24'));
  t.paint(P.rr(24.2, 73.8, 46.8, 81.2, 3.4), hex('#f0b43c'));
  t.paint(P.rect(24, 78, 47, 79.8), hex('#c4861c'));
  t.paint(P.circle(35.5, 76.4, 2.4), hex('#d8485c'));
  t.paint(P.circle(34.8, 75.6, 0.8), hex('#f8a8a8'));
  t.paint(P.poly([[22, 81.5], [49, 81.5], [52, 87], [19, 87]]), hex('#5c428e'));
  // 指环
  t.paint(P.seg(27.8, 34, 31.6, 34.2, 1.2), hex('#f0b43c'));
  t.paint(P.circle(45.6, 36.5, 1.3), hex('#f0b43c'));
  t.spark(53.5, 23, 2, hex('#ffffff'));
  t.spark(14.5, 38, 2, hex('#ffffff'));
  t.flush();
});

// 21 老虎机（罕见）—— 小丑帽顶的老虎机
ART.push((t) => {
  baseCard(t);
  const bg = hex('#f0c8c0'), fg = hex('#e7b3ad');
  bgPattern(t, stripes(bg, fg, 8, 0.5, 1, -1), bg);
  stamp(t, SLATE);
  const gold = hex('#f0b43c'), goldD = hex('#b67a24'), goldL = hex('#ffe38a');
  const red = hex('#d6484e'), redD = hex('#a8303e'), teal = hex('#3f9fa8');
  // 小丑帽
  t.paint(P.poly([[29, 22], [21.5, 10.5], [35.5, 18.5]]), teal);
  t.paint(P.poly([[42, 22], [49.5, 10.5], [35.5, 18.5]]), red);
  t.paint(P.poly([[33, 21], [29, 13], [36, 18]]), hex('#6cc2c8'));
  t.paint(P.circle(21.5, 10.5, 2.2), goldD);
  t.paint(P.circle(21.5, 10.5, 1.3), gold);
  t.paint(P.circle(49.5, 10.5, 2.2), goldD);
  t.paint(P.circle(49.5, 10.5, 1.3), gold);
  t.paint(P.circle(35.5, 19, 2.0), gold);
  // 机脚与底座
  t.paint(P.rr(19, 79, 53, 86, 3), hex('#5a3038'));
  t.paint(P.rr(25, 80, 47, 84, 2), goldD);
  t.paint(P.rect(26, 80.5, 46, 81.8), gold);
  // 机身
  t.paint(P.rr(18.5, 21.5, 52.5, 82, 6), hex('#702a38'));
  t.paint(P.rr(20.2, 23.2, 50.8, 80.2, 5), red);
  t.paint(P.rect(46, 23.5, 50.2, 80), redD);
  t.paint(P.rr(21, 24, 25, 31, 1.5), hex('#ea6a6a'));
  // 招牌
  t.paint(P.rr(19.5, 22, 51.5, 32.5, 4), goldD);
  t.paint(P.rr(20.8, 23.2, 50.2, 31.2, 3.2), gold);
  t.paint(P.rect(22, 29.2, 49, 31), goldD);
  for (const [x, c] of [[24.5, teal], [30.5, red], [40.5, red], [46.5, teal]]) {
    t.paint(P.circle(x, 26.8, 1.8), hex('#702a38'));
    t.paint(P.circle(x, 26.8, 1.2), c);
    t.paint(P.circle(x - 0.4, 26.4, 0.4), hex('#ffffff'));
  }
  t.spark(35.5, 27, 2, hex('#ffffff'));
  // 滚轮窗
  t.paint(P.rr(22.5, 36.5, 48.5, 62.5, 3), hex('#3a2838'));
  t.paint(P.rr(24, 38, 47, 61, 2), hex('#fbf3e0'));
  t.paint(P.rect(24, 38, 47, 40.2), hex('#e5d6b4'));
  t.paint(P.rect(24, 58.8, 47, 61), hex('#e5d6b4'));
  t.paint(P.seg(32, 38, 32, 61, 1.1), hex('#c4a884'));
  t.paint(P.seg(39.5, 38, 39.5, 61, 1.1), hex('#c4a884'));
  // 左轮：樱桃
  const cherry = hex('#d8404a');
  t.paint(P.seg(27, 47.5, 28.8, 43, 0.9), hex('#4f8a46'));
  t.paint(P.ell(30.4, 43.4, 1.9, 0.9), hex('#5aa84c'));
  t.paint(P.circle(27, 49.6, 2.3), cherry);
  t.paint(P.circle(30.4, 51.0, 2.3), cherry);
  t.paint(P.circle(26.3, 48.8, 0.6), hex('#f8a0a4'));
  t.paint(P.circle(29.7, 50.2, 0.6), hex('#f8a0a4'));
  // 中轮：7
  t.paint(P.seg(34.6, 44, 39.2, 44, 2.2), hex('#e06a28'));
  t.paint(P.seg(39.1, 44.2, 36.4, 57.5, 2.3), hex('#e06a28'));
  t.paint(P.seg(36.4, 57.5, 39.2, 44.2, 0.7), hex('#f8b060'));
  // 右轮：星
  const star = [];
  for (let k = 0; k < 10; k++) {
    const rad = (-90 + k * 36) * Math.PI / 180;
    const rr = k % 2 === 0 ? 4.4 : 2.0;
    star.push([43.6 + rr * Math.cos(rad), 49.6 + rr * Math.sin(rad)]);
  }
  t.paint(P.poly(star), hex('#e6a42e'));
  t.paint(P.circle(43.6, 49.6, 1.2), hex('#ffe38a'));
  // 控制面板
  t.paint(P.rr(24, 65, 47, 76, 2.5), goldD);
  t.paint(P.rr(25, 65.8, 46, 75, 2), gold);
  t.paint(P.rr(32.5, 67.2, 38.5, 71.2, 1), hex('#4a2a38'));
  t.paint(P.rect(33.8, 68.4, 37.2, 69), hex('#8a6a78'));
  t.paint(P.circle(28.4, 69.6, 1.5), redD);
  t.paint(P.circle(28.4, 69.6, 0.9), red);
  t.paint(P.circle(42.6, 69.6, 1.5), hex('#2f7a84'));
  t.paint(P.circle(42.6, 69.6, 0.9), teal);
  t.paint(P.rr(27, 72.2, 44, 74.5, 1), hex('#c4861c'));
  // 摇杆
  t.paint(P.circle(52, 55.5, 2.8), hex('#702a38'));
  t.paint(P.seg(52, 55, 56.6, 33.5, 2.2), hex('#40525c'));
  t.paint(P.seg(51.4, 54.6, 56.0, 33.2, 0.8), hex('#8fa4b0'));
  t.paint(P.circle(57, 32, 3.5), redD);
  t.paint(P.circle(57, 32, 2.8), red);
  t.paint(P.circle(56, 31, 1.0), hex('#f8a0a4'));
  // 金币与高光
  for (const [x, y] of [[13.8, 81.5], [56.6, 82.5]]) {
    t.paint(P.circle(x, y, 2.4), goldD);
    t.paint(P.circle(x, y, 1.7), gold);
    t.paint(P.circle(x - 0.5, y - 0.5, 0.5), goldL);
  }
  t.spark(14, 24, 2, hex('#ffffff'));
  t.spark(54, 20, 2, hex('#ffffff'));
  t.flush();
});

// 22 艺术小丑（罕见）—— 戴贝雷帽的画家小丑 + 调色盘与画笔
ART.push((t) => {
  baseCard(t);
  const bg = hex('#f4e7cd'), fg = hex('#ead7b4');
  bgPattern(t, dotsPat(bg, fg, 10, 1.7), bg);
  stamp(t, SLATE);
  const ink = hex('#40525c');
  // 背景颜料点
  for (const [x, y, c] of [[15, 28, hex('#e05a7a')], [56, 22, hex('#4fb8c4')], [55, 78, hex('#e6a93f')], [14.5, 73, hex('#7a57b5')], [59, 42, hex('#4fb8c4')]]) {
    t.paint(P.circle(x, y, 1.7), c);
    t.paint(P.circle(x - 0.5, y - 0.5, 0.55), hex('#ffffff'));
  }
  // 身体与肩
  t.paint(P.poly([[15, 86], [20, 73], [28, 65], [43, 65], [51, 73], [56, 86]]), hex('#245f6a'));
  t.paint(P.poly([[18, 86], [22.5, 74], [29, 67], [43, 67], [50, 74], [53.5, 86]]), hex('#2f7a84'));
  // 小丑领
  const ruffD = hex('#8a6a2a');
  t.paint(P.poly([[25, 67], [14.5, 69.5], [16.5, 74], [26, 73]]), hex('#3f8f6c'));
  t.paint(P.poly([[24, 67], [16.5, 69.2], [18, 72], [26, 71.5]]), hex('#6cc091'));
  t.paint(P.poly([[46, 67], [56.5, 69.5], [54.5, 74], [45, 73]]), hex('#a83446'));
  t.paint(P.poly([[45, 67], [54.8, 69.4], [53.4, 72], [45.5, 71.5]]), hex('#e06070'));
  t.paint(P.poly([[26, 69], [35.5, 79], [45, 69], [41, 65], [30, 65]]), hex('#b48224'));
  t.paint(P.poly([[27.5, 68.6], [35.5, 76.8], [43.5, 68.6], [40.5, 66], [30.5, 66]]), hex('#f2c44e'));
  for (const [x, y] of [[16.5, 72], [35.5, 77.5], [54.5, 72]]) {
    t.paint(P.circle(x, y, 2.4), hex('#9a6a18'));
    t.paint(P.circle(x, y, 1.6), hex('#ffd86a'));
  }
  // 头发
  t.paint(P.circle(23.5, 43, 5.6), hex('#9c4c20'));
  t.paint(P.circle(47.5, 43, 5.6), hex('#9c4c20'));
  t.paint(P.circle(23.5, 42.3, 4.6), hex('#d07434'));
  t.paint(P.circle(47.5, 42.3, 4.6), hex('#d07434'));
  // 脸
  t.paint(P.ell(35.5, 43.3, 10.4, 11.3), hex('#d2a87c'));
  t.paint(P.ell(35.5, 42.3, 10.0, 11.0), hex('#fcf2df'));
  // 腮红和脸上的青颜料
  t.paint(P.circle(28.5, 48, 2.4), hex('#f4a0a0'));
  t.paint(P.seg(40, 48.6, 44.5, 50.2, 2.4), hex('#56b8c4'));
  t.paint(P.seg(39.4, 47.4, 42.6, 48.4, 1.0), hex('#a6e4ea'));
  // 眉眼
  const eye = hex('#33283c');
  t.paint(P.seg(27, 37.6, 32.4, 39.4, 1.5), eye);
  t.paint(P.seg(44, 37.6, 38.6, 39.4, 1.5), eye);
  t.paint(P.ell(30.2, 42.6, 2.3, 2.0), eye);
  t.paint(P.ell(40.8, 42.6, 2.3, 2.0), eye);
  t.paint(P.circle(30.9, 41.9, 0.7), hex('#ffffff'));
  t.paint(P.circle(41.5, 41.9, 0.7), hex('#ffffff'));
  t.paint(P.circle(35.4, 46.4, 0.9), hex('#d29a76'));
  // 坏笑
  t.paint(P.seg(31.5, 51, 35.5, 53, 1.2), hex('#8a3a3e'));
  t.paint(P.seg(35.5, 53, 40, 50.4, 1.2), hex('#8a3a3e'));
  // 贝雷帽（歪戴）
  t.paint(P.ell(30, 26.6, 13.4, 6.2), hex('#7e2238'));
  t.paint(P.ell(29, 25.2, 12.6, 5.4), hex('#c63856'));
  t.paint(P.poly([[18, 26], [21, 20.5], [32, 17], [40, 19.5], [42, 24], [34, 26.5], [24, 29]]), hex('#dc4a66'));
  t.paint(P.seg(20, 27.4, 39, 24.2, 2.0), hex('#8e2844'));
  t.paint(P.circle(32.5, 17.6, 1.8), hex('#8e2844'));
  t.paint(P.circle(32.2, 17.2, 0.8), hex('#f08a9c'));
  // 调色盘（左手托着）
  const woodD = hex('#5c3a24'), wood = hex('#c08648'), woodL = hex('#e8b676');
  t.paint(P.ell(28, 68, 14, 8.8), woodD);
  t.paint(P.ell(27.4, 67, 13.2, 7.8), wood);
  t.paint(P.ell(25.5, 64.5, 6.5, 3.0), woodL);
  t.paint(P.circle(21.6, 69.2, 2.3), hex('#245f6a'));
  t.paint(P.circle(21.4, 68.8, 1.2), hex('#2f7a84'));
  // 牌版色颜料
  const blobs = [[28.5, 62.4, hex('#cfe7ee'), hex('#ffffff')], [34.4, 63.2, hex('#ffd05a'), hex('#fff2b0')], [37.4, 67.6, hex('#ec4f86'), hex('#ffb2ce')], [32.2, 70.8, hex('#7654b8'), hex('#bda4ec')], [25.2, 66.4, hex('#4fc0cc'), hex('#b0f0f4')]];
  for (const [x, y, c, l] of blobs) {
    t.paint(P.circle(x, y, 2.7), hex('#5c3a24'));
    t.paint(P.circle(x, y, 2.1), c);
    t.paint(P.circle(x - 0.6, y - 0.7, 0.7), l);
  }
  // 画笔
  t.paint(P.seg(38.2, 68.4, 49.8, 53.2, 3.0), woodD);
  t.paint(P.seg(38.2, 68.4, 49.8, 53.2, 1.6), hex('#8a5a30'));
  t.paint(P.seg(47.0, 56.4, 50.2, 52.4, 3.0), hex('#9aa8b4'));
  t.paint(P.seg(47.2, 56.0, 50.0, 52.6, 1.4), hex('#eef4f8'));
  t.paint(P.ell(51.8, 50.4, 2.7, 2.2), hex('#9c2c54'));
  t.paint(P.ell(51.5, 50.1, 2.0, 1.5), hex('#e85688'));
  t.spark(52, 34, 2, hex('#ffffff'));
  t.spark(15, 38, 2, hex('#ffffff'));
  t.flush();
});

// 23 卧龙凤雏（稀有）—— 打盹的小青龙 + 探头的小凤凰 + 金珠
ART.push((t) => {
  baseCard(t);
  const bg = hex('#d7ebdd'), fg = hex('#c3dfd0');
  bgPattern(t, gridDots(bg, fg, 9, 1.6), bg);
  stamp(t, SLATE);
  // 金珠
  const goldD = hex('#b47a24'), gold = hex('#f2c04c'), goldL = hex('#ffe79a');
  t.paint(P.circle(35.5, 29.5, 7.0), goldD);
  t.paint(P.circle(35.5, 29.2, 5.9), gold);
  t.paint(P.circle(33.8, 27.4, 2.0), goldL);
  t.paint(P.circle(36.6, 31.8, 0.8), hex('#fff6cc'));
  // 云纹
  const cloud = hex('#f7fcf5');
  t.paint(P.spine([[15, 36, 1.4], [20, 33.5, 1.8], [25, 35, 1.2]]), cloud);
  t.paint(P.spine([[46, 20.5, 1.3], [51, 19, 1.7], [55, 21.5, 1.2]]), cloud);
  // 卧龙：盘在左下睡觉
  const gD = hex('#256a52'), g = hex('#48a878'), gL = hex('#8bd6a2'), belly = hex('#eadc9c');
  const dSp = [[17.5, 82, 2.0], [19, 76, 3.8], [25, 72, 4.4], [31, 70.5, 4.2], [33.5, 63.5, 3.8], [28, 57.5, 3.6], [23, 54.5, 3.9]];
  t.paint(P.spine(dSp.map(([x, y, r]) => [x + 0.8, y + 1.2, r + 1.0])), gD);
  t.paint(P.spine(dSp), g);
  t.paint(P.spine(dSp.map(([x, y, r]) => [x - 0.8, y - 1.0, r * 0.36])), gL);
  // 龙腹
  t.paint(P.spine([[21, 72.5, 1.3], [26.5, 69.2, 1.4], [31.8, 67.4, 1.3], [31.4, 62.8, 1.1]]), belly);
  // 龙背小刺
  for (const [x, y] of [[20, 77], [24, 72.6], [30.2, 69], [34, 63], [29, 56.8]]) {
    t.paint(P.poly([[x, y], [x - 2.1, y - 2.4], [x + 2.0, y - 1.4]]), hex('#e8a83c'));
  }
  // 龙头
  t.paint(P.ell(23.2, 51.0, 6.8, 5.8), gD);
  t.paint(P.ell(22.6, 50.0, 6.0, 5.0), g);
  t.paint(P.ell(17.8, 52.2, 3.4, 2.8), g);
  t.paint(P.ell(17.4, 52.4, 2.6, 2.0), gL);
  // 龙角
  t.paint(P.spine([[25.4, 45.2, 1.5], [27.2, 41.2, 1.2], [30.2, 39.6, 0.9]]), goldD);
  t.paint(P.spine([[25.4, 45.2, 0.9], [27.0, 41.6, 0.7]]), gold);
  t.paint(P.spine([[21.2, 45.4, 1.4], [20.6, 41.4, 1.1], [17.8, 39.4, 0.8]]), goldD);
  t.paint(P.spine([[21.2, 45.4, 0.8], [20.6, 41.8, 0.6]]), gold);
  // 龙鬃
  t.paint(P.spine([[27.4, 48.4, 1.8], [30.2, 49.4, 1.5], [31.6, 52.2, 1.1]]), hex('#d85848'));
  // 闭眼、鼻、须
  t.paint(P.seg(20.2, 49.8, 23.6, 49.2, 1.1), hex('#1e4a42'));
  t.paint(P.seg(23.6, 49.2, 26.2, 50.6, 1.1), hex('#1e4a42'));
  t.paint(P.circle(16.6, 51.8, 0.6), hex('#1e4a42'));
  t.paint(P.spine([[16.4, 53.4, 0.7], [13.8, 56.2, 0.6], [14.6, 59.6, 0.5]]), hex('#c2923a'));
  t.paint(P.spine([[18.4, 54.2, 0.7], [18.0, 58.2, 0.6], [20.2, 61.0, 0.5]]), hex('#c2923a'));
  t.spark(16, 46, 1.5, hex('#ffffff'));

  // 凤雏：站在右侧
  const pD = hex('#9c2e38'), p = hex('#dc4a3e'), pL = hex('#f6904c'), pGold = hex('#f0b83e');
  // 尾羽（三条）
  const tails = [
    [[49.5, 68.5, 2.4], [55, 74, 1.9], [58.5, 80, 1.2]],
    [[47.5, 69, 2.2], [50.5, 77, 1.7], [49.6, 83.2, 1.0]],
    [[46, 68, 2.0], [42.6, 75, 1.5], [41.2, 81, 0.8]],
  ];
  for (const sp of tails) {
    t.paint(P.spine(sp.map(([x, y, r]) => [x, y, r + 0.9])), pD);
    t.paint(P.spine(sp), p);
  }
  t.paint(P.circle(58.2, 80.4, 1.7), pGold);
  t.paint(P.circle(49.6, 83.2, 1.5), pGold);
  t.paint(P.circle(41.2, 81, 1.4), pGold);
  // 身体
  t.paint(P.ell(46.8, 59.5, 7.2, 9.2), pD);
  t.paint(P.ell(46.2, 58.4, 6.2, 8.0), p);
  t.paint(P.ell(44.6, 57.4, 2.4, 4.2), pL);
  // 翅膀
  t.paint(P.poly([[47, 54], [57, 50.5], [56, 57], [59, 60.5], [51, 62], [49.5, 66]]), pD);
  t.paint(P.poly([[47.6, 55], [55.6, 52.4], [55, 57.2], [57.4, 59.6], [50.8, 60.8], [49.8, 63.4]]), pL);
  t.paint(P.seg(49.5, 57.6, 54.4, 56.0, 0.9), pGold);
  t.paint(P.seg(50.0, 60.0, 54.8, 58.8, 0.9), pGold);
  // 凤头
  t.paint(P.circle(45.2, 46.2, 5.8), pD);
  t.paint(P.circle(44.8, 45.4, 4.9), p);
  // 头冠火焰
  const crest = [
    [[44.4, 41.2, 1.7], [42.2, 36.4, 1.3], [43.2, 31.6, 0.6]],
    [[47.0, 41.2, 1.7], [48.8, 35.8, 1.2], [49.4, 29.8, 0.6]],
    [[45.4, 41.0, 1.6], [46.0, 35.4, 1.2], [45.4, 28.0, 0.6]],
  ];
  for (const sp of crest) {
    t.paint(P.spine(sp.map(([x, y, r]) => [x, y, r + 0.9])), pD);
    t.paint(P.spine(sp), pGold);
  }
  t.paint(P.circle(45.4, 28.2, 1.5), hex('#fff2b2'));
  // 喙
  t.paint(P.poly([[40.4, 44.6], [35.8, 47.4], [40.6, 48.6]]), goldD);
  t.paint(P.poly([[40.4, 45.4], [36.9, 47.2], [40.6, 47.8]]), gold);
  // 眼
  t.paint(P.circle(43.4, 44.6, 1.6), hex('#3a242e'));
  t.paint(P.circle(43.0, 44.0, 0.6), hex('#ffffff'));
  t.paint(P.circle(47.8, 47.6, 1.6), hex('#f4a0a0'));
  // 凤爪
  t.paint(P.seg(44.8, 65.6, 44.4, 70.4, 1.4), goldD);
  t.paint(P.seg(48.8, 65.6, 49.2, 70.4, 1.4), goldD);
  t.paint(P.seg(43.2, 70.8, 45.6, 70.6, 1.2), gold);
  t.paint(P.seg(48.0, 70.8, 50.4, 70.6, 1.2), gold);
  t.spark(52, 28, 2, hex('#ffffff'));
  t.spark(15, 62, 2, hex('#ffffff'));
  t.flush();
});

// 24 衔尾蛇（罕见）—— 咬住自己尾巴的环蛇 + 中心无穷环
ART.push((t) => {
  baseCard(t);
  const bg = hex('#243f50'), fg = hex('#2d4f62');
  bgPattern(t, dotsPat(bg, fg, 9, 1.7), bg);
  stamp(t, SLATE_L);
  const ink = hex('#162c36');
  const cx = 35.5, cy = 53, R = 16.6;
  // 背景星
  for (const [x, y, r] of [[15, 25, 2], [55, 25, 2], [15, 78, 2], [56, 79, 2]]) t.spark(x, y, r, hex('#9ee8d4'));
  // 蛇身：从右上尾端顺时针绕一圈到右侧头部
  const pts = [], ptsD = [], ptsL = [];
  const a0 = 18, a1 = 344, N = 46;
  for (let k = 0; k <= N; k++) {
    const ang = (a0 + (a1 - a0) * k / N) * Math.PI / 180;
    const taper = Math.min(1, 0.34 + k / 6); // 尾端渐细
    const r = 4.7 * taper;
    const x = cx + R * Math.cos(ang), y = cy + R * Math.sin(ang);
    pts.push([x, y, r]);
    ptsD.push([x, y, r + 1.1]);
    ptsL.push([cx + (R + 1.0) * Math.cos(ang), cy + (R + 1.0) * Math.sin(ang), Math.max(0.4, r * 0.26)]);
  }
  t.paint(P.spine(ptsD), ink);
  // 腹部浅色带（靠环内侧）
  const belly = [];
  for (let k = 8; k <= N - 4; k++) {
    const ang = (a0 + (a1 - a0) * k / N) * Math.PI / 180;
    belly.push([cx + (R - 1.8) * Math.cos(ang), cy + (R - 1.8) * Math.sin(ang), 1.5]);
  }
  t.paint(P.spine(ptsD.map(([x, y, r]) => [x, y, r])), ink);
  t.paint(P.spine(pts), hex('#3c9a6a'));
  t.paint(P.spine(pts.map(([x, y, r]) => [x - 0.2, y - 0.3, r * 0.96])), hex('#52b87e'));
  t.paint(P.spine(belly), hex('#e6d796'));
  t.paint(P.spine(ptsL), hex('#9fe29a'));
  // 背部鳞片菱形
  for (let k = 6; k < N - 3; k += 5) {
    const ang = (a0 + (a1 - a0) * k / N) * Math.PI / 180;
    const x = cx + (R + 0.6) * Math.cos(ang), y = cy + (R + 0.6) * Math.sin(ang);
    t.paint(P.circle(x, y, 1.3), hex('#2c7a5c'));
    t.paint(P.circle(x - 0.3, y - 0.3, 0.7), hex('#8bd69c'));
  }
  // 背鳍
  for (let k = 12; k < N - 6; k += 9) {
    const ang = (a0 + (a1 - a0) * k / N) * Math.PI / 180;
    const bx = cx + (R + 3.6) * Math.cos(ang), by = cy + (R + 3.6) * Math.sin(ang);
    const tx = cx + (R + 7.0) * Math.cos(ang), ty = cy + (R + 7.0) * Math.sin(ang);
    const px = cx + (R + 4.4) * Math.cos(ang + 0.12), py = cy + (R + 4.4) * Math.sin(ang + 0.12);
    t.paint(P.poly([[bx - (px - bx), by - (py - by)], [tx, ty], [px, py]]), hex('#f0b23e'));
  }
  // 尾巴尖进入嘴的位置（右侧）
  const tailAng = a0 * Math.PI / 180;
  const tailX = cx + R * Math.cos(tailAng), tailY = cy + R * Math.sin(tailAng);
  t.paint(P.circle(tailX, tailY, 2.2), ink);
  t.paint(P.circle(tailX, tailY, 1.3), hex('#e6d796'));
  // 蛇头（右侧，朝下咬住尾巴）
  const hx = 52.0, hy = 52.8;
  t.paint(P.ell(hx + 0.8, hy + 1.0, 6.8, 6.2), ink);
  t.paint(P.ell(hx, hy, 6.0, 5.4), hex('#3c9a6a'));
  t.paint(P.ell(hx - 0.8, hy - 0.8, 4.6, 3.8), hex('#58c086'));
  // 下颚张开
  t.paint(P.ell(hx - 0.6, hy + 5.2, 4.4, 2.8), ink);
  t.paint(P.ell(hx - 0.8, hy + 5.0, 3.5, 2.1), hex('#48aa78'));
  // 眼睛
  t.paint(P.ell(hx + 0.6, hy - 1.2, 2.1, 1.7), hex('#ffd24e'));
  t.paint(P.seg(hx + 0.6, hy - 2.6, hx + 0.6, hy + 0.2, 0.9), hex('#1a2428'));
  t.paint(P.circle(hx + 1.2, hy - 1.8, 0.5), hex('#ffffff'));
  // 毒牙
  t.paint(P.poly([[hx - 2.6, hy + 3.0], [hx - 1.4, hy + 6.0], [hx - 0.4, hy + 3.2]]), hex('#ffffff'));
  t.paint(P.poly([[hx + 2.0, hy + 3.0], [hx + 1.2, hy + 5.6], [hx + 0.2, hy + 3.1]]), hex('#ffffff'));
  // 蛇信
  t.paint(P.seg(hx - 4.8, hy + 4.4, hx - 7.2, hy + 4.0, 0.9), hex('#e85a6a'));
  t.paint(P.seg(hx - 7.2, hy + 4.0, hx - 8.8, hy + 5.2, 0.7), hex('#e85a6a'));
  // 中心 ∞
  const inf = hex('#ffd76a');
  t.paint(P.ring(31.3, 53, 2.5, 4.0), inf);
  t.paint(P.ring(39.7, 53, 2.5, 4.0), inf);
  t.paint(P.ring(31.3, 53, 2.8, 3.6), hex('#fff2b8'));
  t.paint(P.ring(39.7, 53, 2.8, 3.6), hex('#fff2b8'));
  t.spark(35.5, 44, 2, hex('#ffe58a'));
  t.flush();
});

// 25 恶灵小丑（罕见）—— 幽灵小丑帽 + 邪笑 + 被诅咒的扑克牌
ART.push((t) => {
  baseCard(t);
  const bg = hex('#33294f'), fg = hex('#423663');
  bgPattern(t, argyle(bg, fg, 14, 8), bg);
  stamp(t, SLATE_L);
  const ink = hex('#1e1830');
  const purple = hex('#7a4ab0'), purpleD = hex('#4a2c74'), purpleL = hex('#b08ee2');
  const red = hex('#c83e58'), redD = hex('#8a263e'), gold = hex('#f0b83e');
  // 背景小幽灵火光
  for (const [x, y, r] of [[15, 28, 2], [57, 26, 2], [15, 80, 2], [57, 80, 2]]) t.spark(x, y, r, hex('#9ee8ea'));
  // 小丑帽（双角，左紫右红，深色描边垫底）
  t.paint(P.spine([[29, 33, 3.0], [22, 23, 2.5], [16.5, 19, 1.8], [14.0, 25, 1.2]].map(([x, y, r]) => [x, y, r + 1.1])), ink);
  t.paint(P.spine([[42, 33, 3.0], [49, 22, 2.5], [54.5, 18.5, 1.8], [57.5, 25, 1.2]].map(([x, y, r]) => [x, y, r + 1.1])), ink);
  t.paint(P.spine([[29, 33, 3.0], [22, 23, 2.5], [16.5, 19, 1.8], [14.0, 25, 1.2]]), purple);
  t.paint(P.spine([[42, 33, 3.0], [49, 22, 2.5], [54.5, 18.5, 1.8], [57.5, 25, 1.2]]), red);
  t.paint(P.spine([[27, 31, 1.2], [21, 22, 1.0], [16.5, 18.5, 0.7]]), purpleL);
  t.paint(P.spine([[44, 31, 1.2], [50, 21.5, 1.0], [54.5, 18, 0.7]]), hex('#f08a98'));
  // 帽尖铃铛
  for (const [x, y] of [[13.4, 26.2], [58.2, 26.2]]) {
    t.paint(P.circle(x, y, 2.6), ink);
    t.paint(P.circle(x, y, 1.8), gold);
    t.paint(P.circle(x - 0.5, y - 0.5, 0.6), hex('#fff2b2'));
  }
  // 帽子头箍
  t.paint(P.rr(24, 29.5, 47, 36, 3), ink);
  t.paint(P.rr(25, 30.2, 46, 34.6, 2), red);
  t.paint(P.rect(25.5, 33.0, 45.5, 34.2), redD);
  t.paint(P.circle(35.5, 32.4, 2.2), gold);
  t.paint(P.circle(34.9, 31.8, 0.7), hex('#fff2b2'));

  // 幽灵身体（上圆下摆波浪）
  const gd = hex('#8e86b8'), g = hex('#d9d4ef'), gL = hex('#f4f1ff');
  t.paint(P.ell(35.5, 46.5, 12.2, 12.8), ink);
  t.paint(P.poly([[23.6, 49], [47.4, 49], [51, 72], [47, 80], [42.5, 76], [38, 83], [33.5, 77], [29, 83], [24.5, 76], [20, 80], [20, 70]]), ink);
  t.paint(P.ell(35.5, 46.0, 11.2, 11.8), g);
  t.paint(P.poly([[24.8, 49], [46.2, 49], [49.4, 71], [46, 77], [42, 73.5], [37.8, 79.5], [33.5, 74], [29.2, 79.5], [25.4, 73.5], [21.8, 77], [21.5, 70]]), g);
  // 身体阴影与高光
  t.paint(P.ell(41.0, 69.5, 5.6, 8.0), gd);
  t.paint(P.ell(29.5, 52.5, 4.0, 5.5), gL);
  t.paint(P.circle(28.2, 59, 2.0), gL);
  // 高光小幽灵手
  t.paint(P.spine([[23.5, 58.5, 2.6], [19.5, 65, 2.2], [22.4, 69.2, 1.6]]), ink);
  t.paint(P.spine([[23.2, 58.5, 1.8], [19.8, 64.6, 1.5], [22.3, 68.4, 1.0]]), g);
  t.paint(P.spine([[47.5, 58.5, 2.6], [51.5, 64.5, 2.2], [49.5, 68.5, 1.6]]), ink);
  t.paint(P.spine([[47.5, 58.5, 1.8], [51.2, 64.2, 1.5], [49.4, 67.8, 1.0]]), g);

  // 邪眼
  t.paint(P.ell(30.2, 44.4, 3.2, 2.1), hex('#2a1c38'));
  t.paint(P.ell(40.8, 44.4, 3.2, 2.1), hex('#2a1c38'));
  t.paint(P.circle(30.8, 44.4, 1.5), hex('#ff5a4a'));
  t.paint(P.circle(41.4, 44.4, 1.5), hex('#ff5a4a'));
  t.paint(P.circle(31.3, 43.8, 0.6), hex('#fff2b2'));
  t.paint(P.circle(41.9, 43.8, 0.6), hex('#fff2b2'));
  t.paint(P.seg(25.6, 40.4, 32.8, 43.0, 1.5), hex('#3a2a4c'));
  t.paint(P.seg(45.4, 40.4, 38.2, 43.0, 1.5), hex('#3a2a4c'));
  t.paint(P.circle(28.4, 49.4, 2.0), hex('#c88ae0'));
  t.paint(P.circle(42.6, 49.4, 2.0), hex('#c88ae0'));
  // 裂口笑与尖牙
  t.paint(P.poly([[28.4, 52.2], [42.6, 52.2], [40.2, 57.6], [35.5, 55.4], [30.8, 57.6]]), hex('#3a2038'));
  t.paint(P.poly([[30.6, 52.6], [32.8, 52.6], [31.8, 55.2]]), hex('#fff6e8'));
  t.paint(P.poly([[34.2, 52.6], [36.8, 52.6], [35.5, 55.0]]), hex('#fff6e8'));
  t.paint(P.poly([[38.2, 52.6], [40.4, 52.6], [39.2, 55.2]]), hex('#fff6e8'));
  t.paint(P.seg(33.4, 56.0, 35.5, 55.1, 0.8), hex('#c83e58'));
  t.paint(P.seg(37.6, 56.0, 35.5, 55.1, 0.8), hex('#c83e58'));

  // 右下：被诅咒的扑克牌（歪斜）
  const cardInk = hex('#2a2038');
  t.paint(P.poly([[43.4, 58.6], [57.4, 61.0], [53.6, 77.4], [39.6, 75.0]]), cardInk);
  t.paint(P.poly([[44.4, 60.0], [56.0, 62.0], [52.8, 76.0], [41.2, 74.0]]), hex('#f4eedc'));
  // 牌面红心 + 红叉
  t.paint(P.circle(47.0, 66.8, 1.8), hex('#d03e50'));
  t.paint(P.circle(49.8, 66.8, 1.8), hex('#d03e50'));
  t.paint(P.poly([[46.2, 67.6], [50.6, 67.6], [48.4, 71.6]]), hex('#d03e50'));
  t.paint(P.seg(44.2, 61.4, 51.0, 73.0, 1.1), hex('#5a3a74'));
  t.paint(P.seg(50.2, 62.2, 42.4, 70.8, 1.1), hex('#5a3a74'));
  // 牌角小符号
  t.paint(P.circle(46.2, 62.4, 0.8), hex('#40525c'));
  t.paint(P.circle(51.8, 74.2, 0.8), hex('#40525c'));
  // 幽灵手搭在牌上
  t.paint(P.circle(53.4, 65.2, 2.2), ink);
  t.paint(P.circle(53.4, 65.2, 1.5), g);
  t.spark(19, 42, 2, hex('#c8b6f4'));
  t.spark(53, 39, 2, hex('#c8b6f4'));
  t.flush();
});

// 26 魔盒（稀有）—— 打开的华丽魔盒：一边幽灵火，一边诅咒之眼
ART.push((t) => {
  baseCard(t);
  const bg = hex('#292b58'), fg = hex('#34376e');
  bgPattern(t, gridDots(bg, fg, 9, 1.6), bg);
  stamp(t, SLATE_L);
  const ink = hex('#161a34');
  const goldD = hex('#9a6a1c'), gold = hex('#ecb43c'), goldL = hex('#ffe38a');
  for (const [x, y, r] of [[14, 22, 2], [57, 19, 2], [58, 42, 1.5], [14, 58, 1.5], [15, 82, 2], [57, 82, 2]]) t.spark(x, y, r, hex('#ffe58a'));

  // 掀开的盒盖（歪向左上）
  t.paint(P.poly([[17.2, 47.4], [11.4, 26.4], [37.4, 14.2], [46.8, 40.6]]), ink);
  t.paint(P.poly([[18.6, 45.6], [13.2, 27.4], [36.2, 16.2], [44.4, 39.8]]), hex('#245a70'));
  t.paint(P.poly([[20.4, 43.0], [15.4, 28.4], [34.8, 19.0], [41.4, 37.2]]), hex('#1c2248'));
  // 盒盖内星光
  for (const [x, y, r] of [[22, 31, 1.4], [30, 25, 1.8], [35, 33, 1.2], [26, 38, 1.2]]) t.spark(x, y, r, hex('#9ee8ea'));
  // 盒盖金边
  t.paint(P.seg(14.4, 28.2, 36.6, 17.0, 1.6), goldD);
  t.paint(P.seg(14.6, 28.0, 36.4, 17.0, 1.0), gold);
  t.paint(P.seg(36.8, 17.2, 43.6, 38.8, 1.6), goldD);
  t.paint(P.seg(36.8, 17.2, 43.4, 38.4, 1.0), gold);
  // 盒盖顶小丑菱形装饰
  t.paint(P.poly([[24.6, 20.4], [28.2, 24.6], [24.6, 28.8], [21.0, 24.6]]), gold);
  t.paint(P.poly([[24.6, 22.2], [27.0, 24.6], [24.6, 27.0], [22.2, 24.6]]), hex('#c83e58'));

  // 盒口冒出的幽灵火（左）
  const cyD = hex('#2f7a8c'), cy = hex('#86e4e6'), cyL = hex('#d6ffff');
  const wisp = [[28.6, 47, 5.2], [25.2, 41, 4.6], [29.4, 36, 3.8], [25.4, 31, 3.2], [28.2, 26, 2.4], [26.6, 21.6, 1.2]];
  t.paint(P.spine(wisp.map(([x, y, r]) => [x, y + 0.8, r + 1.0])), ink);
  t.paint(P.spine(wisp), cyD);
  t.paint(P.spine(wisp.map(([x, y, r]) => [x - 0.8, y - 0.6, r * 0.72])), cy);
  t.paint(P.spine(wisp.slice(1, 5).map(([x, y, r]) => [x - 0.8, y - 0.8, r * 0.32])), cyL);
  // 幽灵脸
  t.paint(P.circle(25.4, 35.6, 1.5), hex('#174a5c'));
  t.paint(P.circle(30.6, 34.6, 1.5), hex('#174a5c'));
  t.paint(P.ell(28.0, 39.6, 2.2, 1.4), hex('#174a5c'));
  t.paint(P.arc(28, 39.6, 1.0, 1.8, 20, 160), hex('#3aa4b4'));
  // 手臂状火苗
  t.paint(P.spine([[22.4, 44, 1.8], [18.4, 40, 1.4], [17.0, 35.6, 0.8]]), cyD);
  t.paint(P.spine([[22.4, 44, 1.1], [18.8, 40, 0.8], [17.6, 36.4, 0.5]]), cy);

  // 盒口冒出的诅咒之眼（右）
  const rD = hex('#7c1e38'), red = hex('#d83e50'), redL = hex('#ff8a7a');
  const curse = [[43.2, 46, 4.6], [45.2, 40, 4.0], [42.0, 35, 3.4], [45.4, 30, 3.0], [43.6, 25, 2.2], [45.0, 21.0, 1.0]];
  t.paint(P.spine(curse.map(([x, y, r]) => [x, y + 0.8, r + 1.0])), ink);
  t.paint(P.spine(curse), rD);
  t.paint(P.spine(curse.map(([x, y, r]) => [x + 0.6, y - 0.4, r * 0.68])), red);
  t.paint(P.spine(curse.slice(1, 5).map(([x, y, r]) => [x + 0.6, y - 0.6, r * 0.3])), redL);
  // 邪眼本体
  t.paint(P.ell(43.8, 30.6, 6.6, 5.2), ink);
  t.paint(P.ell(43.6, 30.0, 5.7, 4.4), hex('#ffe28a'));
  t.paint(P.ell(43.6, 30.0, 4.8, 3.6), hex('#f6b03a'));
  t.paint(P.ell(43.8, 30.0, 1.8, 3.6), hex('#7a1e30'));
  t.paint(P.ell(43.8, 30.0, 0.7, 2.6), hex('#240e1c'));
  t.paint(P.circle(42.6, 28.8, 0.7), hex('#ffffff'));
  // 眼睛上下的火焰角
  t.paint(P.poly([[38.2, 25.8], [36.6, 21.4], [40.2, 23.8]]), red);
  t.paint(P.poly([[49.0, 25.2], [51.8, 22.0], [50.0, 27.6]]), red);
  t.paint(P.poly([[42.4, 48.0], [44.6, 53.2], [46.0, 47.0]]), red);
  t.paint(P.spine([[50.6, 39.6, 1.6], [53.0, 44.0, 1.3], [52.2, 48.0, 0.8]]), rD);
  t.paint(P.spine([[50.6, 39.6, 1.0], [52.6, 43.6, 0.8], [52.0, 47.2, 0.5]]), red);

  // 盒身
  t.paint(P.rr(16, 45.6, 55, 82, 4.6), ink);
  t.paint(P.rr(17.4, 47, 53.6, 80.6, 3.8), hex('#24526a'));
  t.paint(P.rr(19.4, 49, 51.6, 78.6, 2.8), hex('#2f6c86'));
  t.paint(P.rect(45, 48, 52, 80), hex('#204a60'));
  // 盒身金边和铆钉
  t.paint(P.rr(16.6, 46.2, 54.4, 51.2, 2.2), goldD);
  t.paint(P.rr(17.6, 46.8, 53.4, 50.0, 1.6), gold);
  t.paint(P.rect(18.6, 48.3, 52.4, 49.4), goldL);
  t.paint(P.rr(16.6, 75.6, 54.4, 81.2, 2.2), goldD);
  t.paint(P.rr(17.6, 76.4, 53.4, 80.0, 1.6), gold);
  // 边角包金
  for (const [x, y] of [[19.6, 54.2], [50.8, 54.2], [19.6, 72.8], [50.8, 72.8]]) {
    t.paint(P.circle(x, y, 2.0), goldD);
    t.paint(P.circle(x, y, 1.3), gold);
    t.paint(P.circle(x - 0.4, y - 0.4, 0.5), goldL);
  }
  // 正面锁孔（金色圆牌）
  t.paint(P.circle(35.5, 64.4, 6.6), ink);
  t.paint(P.circle(35.5, 64.4, 5.7), goldD);
  t.paint(P.circle(35.5, 64.4, 4.8), gold);
  t.paint(P.arc(35.5, 64.4, 2.8, 3.8, 200, 330), goldL);
  t.paint(P.circle(35.5, 63.4, 1.7), ink);
  t.paint(P.poly([[34.3, 64.0], [36.7, 64.0], [37.6, 69.2], [33.4, 69.2]]), ink);
  // 盒底小脚
  for (const x of [23.4, 47.6]) {
    t.paint(P.rr(x - 4.2, 80.4, x + 4.2, 85.2, 2.2), ink);
    t.paint(P.rr(x - 3.2, 81.0, x + 3.2, 84.2, 1.6), hex('#24526a'));
    t.paint(P.rect(x - 3.0, 82.8, x + 3.0, 84.0), goldD);
  }
  // 宝箱锁扣小闪
  t.spark(35.5, 57.2, 1.5, hex('#ffffff'));
  t.spark(20, 59, 1.6, hex('#ffe58a'));
  t.flush();
});

// 27 帕玛森干酪（普通）—— 一块有孔洞的帕玛森奶酪楔
ART.push((t) => {
  baseCard(t);
  const bg = hex('#f5e6bd'), fg = hex('#edda9c');
  bgPattern(t, stripes(bg, fg, 9, 0.5, 1, 1), bg);
  stamp(t, SLATE);
  const ink = hex('#5c421c');
  // 背景小香草/碎屑
  for (const [x, y] of [[15, 29], [55, 23], [58, 44], [15, 84], [56, 82]]) {
    t.paint(P.circle(x, y, 1.4), hex('#e6c477'));
    t.paint(P.circle(x - 0.4, y - 0.4, 0.5), hex('#fff6d6'));
  }
  // 垫底纸（浅色）
  t.paint(P.ell(35.0, 72.0, 23.0, 8.0), hex('#d9c28a'));
  t.paint(P.ell(35.0, 70.8, 22.0, 6.8), hex('#fbf2d8'));
  // 奶酪楔：暗边垫底
  t.paint(P.poly([[18.0, 36.0], [36.6, 21.6], [60.6, 53.0], [55.0, 65.6], [19.0, 78.0]]), ink);
  // 顶面
  t.paint(P.poly([[20.2, 36.0], [36.2, 24.4], [57.6, 52.8], [53.6, 62.8]]), hex('#fff0b0'));
  t.paint(P.poly([[22.6, 36.4], [36.0, 26.8], [55.2, 51.6], [52.8, 58.8]]), hex('#fff8d4'));
  // 顶面小孔
  for (const [x, y, rx, ry] of [[35.2, 36.6, 2.4, 1.5], [44.6, 47.2, 2.0, 1.3], [50.6, 54.0, 1.6, 1.1]]) {
    t.paint(P.ell(x, y, rx, ry), hex('#e2bd64'));
    t.paint(P.ell(x - 0.3, y - 0.3, rx * 0.7, ry * 0.6), hex('#c99c46'));
  }
  // 正面切面
  t.paint(P.poly([[20.6, 38.4], [53.2, 62.4], [20.4, 75.4]]), hex('#f6dc84'));
  t.paint(P.poly([[20.8, 40.8], [49.6, 61.8], [20.8, 72.8]]), hex('#fbe7a2'));
  // 底边厚度
  t.paint(P.seg(20.4, 75.0, 53.8, 62.4, 2.6), hex('#d29a3e'));
  // 左侧外皮
  t.paint(P.seg(20.4, 37.4, 20.4, 75.2, 4.2), hex('#d6922e'));
  t.paint(P.seg(20.4, 38.0, 20.4, 74.4, 2.2), hex('#f0b64a'));
  // 正面孔洞（带内阴影）
  const holes = [[26.2, 49.0, 3.2, 2.7], [33.2, 54.6, 2.8, 2.4], [41.4, 59.2, 2.4, 2.0], [27.6, 61.4, 2.6, 2.2], [36.0, 65.8, 2.2, 1.8], [45.8, 62.0, 1.8, 1.5], [25.0, 69.4, 1.6, 1.3]];
  for (const [x, y, rx, ry] of holes) {
    t.paint(P.ell(x + 0.5, y + 0.7, rx + 0.4, ry + 0.4), hex('#c8923c'));
    t.paint(P.ell(x, y, rx, ry), hex('#dfb65c'));
    t.paint(P.arc(x, y, rx * 0.58, rx * 0.9, 200, 320), hex('#b98538'));
  }
  // 小孔高光
  t.paint(P.circle(23.6, 41.6, 1.1), hex('#fffbe6'));
  // 碎奶酪块
  const crumbs = [[15.2, 79.2, 3.2], [57.6, 71.6, 2.8], [59.2, 78.6, 2.0], [51.2, 80.6, 1.8]];
  for (const [x, y, r] of crumbs) {
    t.paint(P.poly([[x - r, y + r * 0.8], [x - r * 0.4, y - r], [x + r, y - r * 0.2], [x + r * 0.7, y + r * 0.8]]), ink);
    t.paint(P.poly([[x - r * 0.7, y + r * 0.5], [x - r * 0.3, y - r * 0.7], [x + r * 0.7, y - r * 0.2], [x + r * 0.4, y + r * 0.5]]), hex('#fbe7a2'));
  }
  // 金色小闪（对应 $10 起步）
  t.spark(52.4, 29.2, 2, hex('#ffffff'));
  t.spark(15.8, 43.2, 2, hex('#ffffff'));
  t.paint(P.circle(54.8, 33.6, 3.0), hex('#b47a24'));
  t.paint(P.circle(54.8, 33.6, 2.3), hex('#ffd65a'));
  t.paint(P.circle(54.0, 32.8, 0.7), hex('#fff6cc'));
  t.text('$', 53.2, 31.0, 1, hex('#8a5a18'));
  t.flush();
});

// 28 保险合同（罕见）—— 一叠卷边保单 + 红头文件 + 金火漆，纸顶压着一顶小丑帽
ART.push((t) => {
  baseCard(t);
  const bg = hex('#e2ebe5'), fg = hex('#d2e0d8');
  bgPattern(t, stripes(bg, fg, 9, 0.5, 1, 1), bg);
  stamp(t, SLATE);
  const ink = hex('#3a4c58');
  // 衬底副本（斜着露一角）
  t.paint(P.poly([[20, 24], [55, 21], [59, 78], [25, 82]]), ink);
  t.paint(P.poly([[21.6, 25.4], [53.6, 22.8], [57.4, 76.8], [26.4, 80.4]]), hex('#7fa9a1'));
  t.paint(P.poly([[23, 27], [52, 25], [55, 75.4], [27.4, 78.6]]), hex('#95bcb4'));
  // 正面保单
  t.paint(P.poly([[17.6, 26.2], [51.4, 24.4], [56.2, 82.2], [22.2, 85.2]]), ink);
  t.paint(P.poly([[19.4, 27.8], [50.0, 26.2], [54.4, 80.5], [23.9, 83.4]]), hex('#fbf5e2'));
  // 纸面暗纹（横格）
  for (let yy = 40; yy <= 62; yy += 5.2) {
    t.paint(P.seg(25.2, yy + 1.4, 50.4, yy - 0.2, 0.9), hex('#d9d2bd'));
  }
  // 红头
  t.paint(P.seg(23.4, 32.2, 50.0, 30.8, 3.4), hex('#b83a34'));
  t.paint(P.seg(23.6, 31.6, 49.6, 30.2, 1.2), hex('#ef6a5e'));
  // 正文条款（短横线）
  const body = hex('#596b78');
  t.paint(P.seg(25.6, 40.2, 47.2, 39.0, 1.3), body);
  t.paint(P.seg(26.2, 45.6, 43.2, 44.6, 1.2), body);
  t.paint(P.seg(26.6, 51.0, 46.4, 49.8, 1.2), body);
  t.paint(P.seg(27.0, 56.4, 40.4, 55.6, 1.2), body);
  // 签名
  t.paint(P.spine([[28.6, 66.4, 0.9], [32.6, 62.6, 1.0], [35.4, 66.6, 0.9], [39.4, 62.8, 1.0], [43.2, 64.8, 0.8]]), ink);
  // 红色缎带（从火漆底下垂出来）
  const ribbon = hex('#c8473f'), ribbonD = hex('#93302c');
  t.paint(P.spine([[44.2, 77.4, 1.7], [42.2, 82.4, 1.5], [39.6, 85.4, 1.2]]), ribbonD);
  t.paint(P.spine([[49.4, 77.0, 1.7], [51.2, 82.0, 1.5], [53.8, 85.0, 1.2]]), ribbonD);
  t.paint(P.spine([[43.8, 77.2, 1.1], [41.9, 82.2, 1.0], [39.4, 85.0, 0.8]]), ribbon);
  t.paint(P.spine([[49.0, 76.8, 1.1], [50.9, 81.8, 1.0], [53.4, 84.6, 0.8]]), ribbon);
  // 金火漆
  t.paint(P.circle(46.6, 73.2, 8.0), hex('#8f5f1a'));
  t.paint(P.circle(46.6, 73.2, 7.2), hex('#f0b43c'));
  t.paint(P.ring(46.6, 73.2, 4.6, 5.4), hex('#c4861c'));
  t.paint(P.circle(46.6, 73.2, 4.2), hex('#c8473f'));
  t.paint(P.arc(46.6, 73.2, 5.6, 6.8, 200, 300), hex('#ffe286'));
  t.text('$', 45.2, 71.0, 1, hex('#ffe6a8'));
  // 纸顶的小丑帽（三只角 + 铃铛）
  const jR = hex('#d2453d'), jRD = hex('#9c2c2a'), jT = hex('#2f8f88'), jTD = hex('#1f645f');
  t.paint(P.spine([[35.6, 24.6, 3.2], [33.0, 19.6, 2.4], [28.4, 16.4, 1.8], [25.4, 13.2, 1.1]]), jRD);
  t.paint(P.spine([[35.8, 24.4, 2.6], [33.2, 19.4, 1.8], [28.6, 16.2, 1.2], [25.6, 13.2, 0.7]]), jR);
  t.paint(P.spine([[35.6, 24.6, 3.2], [38.4, 19.4, 2.4], [42.8, 16.4, 1.8], [45.8, 13.2, 1.1]]), jTD);
  t.paint(P.spine([[35.6, 24.4, 2.6], [38.2, 19.2, 1.8], [42.6, 16.2, 1.2], [45.6, 13.2, 0.7]]), jT);
  t.paint(P.poly([[32.4, 24.6], [35.6, 14.6], [39.0, 24.2]]), jR);
  t.paint(P.poly([[34.0, 22.8], [35.6, 16.4], [37.4, 22.4]]), hex('#ef6a5e'));
  t.paint(P.rr(31.8, 23.6, 39.4, 26.2, 1.4), hex('#f7efe0'));
  const bell = hex('#ffd65a'), bellD = hex('#b47a24');
  for (const [bx, by, br] of [[25.0, 12.4, 2.0], [46.2, 12.4, 2.0], [35.6, 12.6, 2.2]]) {
    t.paint(P.circle(bx, by, br + 0.6), bellD);
    t.paint(P.circle(bx, by, br), bell);
    t.paint(P.circle(bx - 0.6, by - 0.6, br * 0.36), hex('#fff6cc'));
  }
  t.spark(15.4, 33.2, 2, hex('#ffffff'));
  t.spark(60.0, 42.2, 2, hex('#ffffff'));
  t.spark(58.2, 22.2, 1.4, hex('#ffe58a'));
  t.flush();
});

// 29 沙漏（罕见）—— 木框玻璃沙漏：上室余沙 + 落沙线 + 下室沙堆，浅紫点纹底
ART.push((t) => {
  baseCard(t);
  const bg = hex('#e6e2f2'), pat = hex('#d3cde8');
  bgPattern(t, dotsPat(bg, pat, 9, 1.7), bg);
  stamp(t, SLATE);

  const glass = hex('#9fd0e6'), glassHi = hex('#e6f4fb');
  const sand = hex('#f2c14e'), sandL = hex('#ffe08a'), sandD = hex('#d99a33');
  const wood = hex('#b0722f'), woodHi = hex('#dfa355'), woodDk = hex('#7d4a1f');

  // ---- 玻璃外壳 + 内腔 ----
  const outerPts = [[20.6, 22], [50.4, 22], [50.4, 24.5], [37.9, 46.2], [37.9, 48.8], [50.4, 70.5], [50.4, 72.5], [20.6, 72.5], [20.6, 70.5], [33.1, 48.8], [33.1, 46.2], [20.6, 24.5]];
  const innerPts = [[22.3, 23.8], [48.7, 23.8], [48.7, 25.4], [36.6, 46.3], [36.6, 48.7], [48.7, 69.6], [48.7, 71.0], [22.3, 71.0], [22.3, 69.6], [34.4, 48.7], [34.4, 46.3], [22.3, 25.4]];
  const cav = P.poly(innerPts);
  t.paint(P.poly(outerPts), glass);
  t.paint(cav, glassHi);
  // 玻璃壁暗面（右侧内壁）
  t.paint(P.and(P.poly(outerPts), P.not(cav), P.rect(35, 0, 70, 89)), hex('#7db4cd'));

  // 上室余沙（漏斗形）
  t.paint(P.poly([[26.41, 32.5], [44.59, 32.5], [36.6, 46.3], [34.4, 46.3]]), sand);
  t.paint(P.ell(35.5, 32.5, 9.1, 1.5), sandL);
  t.paint(P.and(P.poly([[27.6, 39.5], [43.4, 39.5], [36.6, 46.3], [34.4, 46.3]])), sandD);
  // 下室沙堆
  t.paint(P.and(cav, P.rect(0, 61, 70, 89)), sand);
  t.paint(P.ell(35.5, 61.4, 8.2, 2.4), sand);
  t.paint(P.ell(34.2, 60.2, 4.6, 0.9), sandL);
  t.paint(P.and(cav, P.rect(0, 68.4, 70, 89)), sandD);
  // 落沙线
  t.paint(P.seg(35.5, 37.0, 35.5, 61.2, 1.0), sandL);
  t.paint(P.circle(35.5, 47.5, 0.9), hex('#fff2b8'));
  // 玻璃高光
  t.paint(P.seg(25.4, 28.5, 32.0, 42.0, 1.0), hex('#ffffff'));
  t.paint(P.seg(31.6, 54.0, 26.4, 64.4, 0.9), hex('#ffffff'));

  // ---- 两侧立柱 ----
  t.rr(16, 20, 19, 73, 1.0, wood);
  t.rr(51, 20, 54, 73, 1.0, wood);
  t.paint(P.seg(17.6, 23, 17.6, 70.5, 0.9), woodHi);
  t.paint(P.seg(52.6, 23, 52.6, 70.5, 0.9), woodHi);
  t.paint(P.seg(18.9, 23, 18.9, 70.5, 0.8), woodDk);
  t.paint(P.seg(53.1, 23, 53.1, 70.5, 0.8), woodDk);

  // ---- 上下木盖 ----
  t.rr(14, 14, 56, 21, 2.2, wood);
  t.rr(16, 15, 54, 16, 0.9, woodHi);
  t.rr(16, 19, 54, 20, 0.9, woodDk);
  t.paint(P.seg(17.5, 18.0, 53.5, 18.0, 0.9), hex('#f0c060'));
  t.rr(14, 72, 56, 79, 2.2, wood);
  t.rr(16, 73, 54, 74, 0.9, woodHi);
  t.rr(16, 77, 54, 78, 0.9, woodDk);
  t.paint(P.seg(17.5, 75.5, 53.5, 75.5, 0.9), hex('#f0c060'));

  t.spark(59.0, 24.0, 2, hex('#ffffff'));
  t.spark(14.0, 60.0, 2, hex('#ffffff'));
  t.spark(57.5, 36.0, 1.4, hex('#ffe58a'));
  t.flush();
});

// 30 二律背反（罕见）—— 两张朝向相反的牌（冷青 / 暖米红）+ 横贯中间的金色 ∞ 双纽线，淡紫菱格底
ART.push((t) => {
  baseCard(t);
  const bg = hex('#ebe5f7'), fg = hex('#ddd3ef');
  bgPattern(t, argyle(bg, fg, 11, 4.4), bg);
  stamp(t, SLATE);

  const ink = hex('#2f3d47');
  const toWorld = (cx, cy, deg, u, v) => {
    const a = deg * Math.PI / 180;
    return [cx + u * Math.cos(a) - v * Math.sin(a), cy + u * Math.sin(a) + v * Math.cos(a)];
  };
  const cardPts = (cx, cy, hw, hh, deg, cut) => {
    const c = cut === undefined ? 2.0 : cut;
    const loc = [[-hw + c, -hh], [hw - c, -hh], [hw, -hh + c], [hw, hh - c], [hw - c, hh], [-hw + c, hh], [-hw, hh - c], [-hw, -hh + c]];
    return loc.map(([u, v]) => toWorld(cx, cy, deg, u, v));
  };
  const diamond = (cx, cy, deg, u, v, rx, ry) => P.poly(
    [[0, -ry], [rx, 0], [0, ry], [-rx, 0]].map(([du, dv]) => toWorld(cx, cy, deg, u + du, v + dv))
  );

  // ---- 后牌（左侧，逆时针歪，冷青） ----
  const bC = { x: 30.0, y: 39.5, hw: 10.75, hh: 20.5, deg: -13 };
  const bBase = hex('#cdeaf0'), bFrame = hex('#2f8f88'), bPip = hex('#1f6f87');
  t.paint(P.poly(cardPts(bC.x, bC.y, bC.hw + 1.0, bC.hh + 1.0, bC.deg, 2.8)), ink);
  t.paint(P.poly(cardPts(bC.x, bC.y, bC.hw, bC.hh, bC.deg, 2.2)), bBase);
  t.paint(P.poly(cardPts(bC.x, bC.y, bC.hw - 2.0, bC.hh - 2.0, bC.deg, 1.7)), bFrame);
  t.paint(P.poly(cardPts(bC.x, bC.y, bC.hw - 3.6, bC.hh - 3.6, bC.deg, 1.1)), bBase);
  t.paint(diamond(bC.x, bC.y, bC.deg, 0, -14.6, 3.6, 5.0), bPip);
  t.paint(diamond(bC.x, bC.y, bC.deg, 0, 14.6, 3.6, 5.0), bPip);
  t.paint(diamond(bC.x, bC.y, bC.deg, -5.6, -14.6, 1.1, 1.6), bPip);
  t.paint(diamond(bC.x, bC.y, bC.deg, 5.6, 14.6, 1.1, 1.6), bPip);
  { const [hx, hy] = toWorld(bC.x, bC.y, bC.deg, -0.9, -15.7); t.paint(P.circle(hx, hy, 1.0), hex('#9fe0e4')); }

  // ---- 前牌（右侧，顺时针歪，米白红） ----
  const fC = { x: 41.0, y: 50.0, hw: 11.25, hh: 21.5, deg: 10 };
  const fBase = hex('#fbf6e6'), fFrame = hex('#d2453d'), fPip = hex('#d2453d');
  t.paint(P.poly(cardPts(fC.x, fC.y, fC.hw + 1.0, fC.hh + 1.0, fC.deg, 2.8)), ink);
  t.paint(P.poly(cardPts(fC.x, fC.y, fC.hw, fC.hh, fC.deg, 2.2)), fBase);
  t.paint(P.poly(cardPts(fC.x, fC.y, fC.hw - 2.0, fC.hh - 2.0, fC.deg, 1.7)), fFrame);
  t.paint(P.poly(cardPts(fC.x, fC.y, fC.hw - 3.6, fC.hh - 3.6, fC.deg, 1.1)), fBase);
  t.paint(diamond(fC.x, fC.y, fC.deg, 0, -15.2, 3.8, 5.2), fPip);
  t.paint(diamond(fC.x, fC.y, fC.deg, 0, 15.2, 3.8, 5.2), fPip);
  t.paint(diamond(fC.x, fC.y, fC.deg, -6.0, -15.6, 1.2, 1.8), fPip);
  t.paint(diamond(fC.x, fC.y, fC.deg, 6.0, 15.6, 1.2, 1.8), fPip);
  { const [hx, hy] = toWorld(fC.x, fC.y, fC.deg, -0.9, -16.3); t.paint(P.circle(hx, hy, 1.0), hex('#f4a79e')); }

  // ---- 金色 ∞ 双纽线（横贯两张牌） ----
  const infRaw = [];
  for (let i = 0; i <= 48; i++) {
    const th = (i / 48) * Math.PI * 2, s = Math.sin(th), den = 1 + s * s;
    infRaw.push([35.5 + 16.5 * Math.cos(th) / den, 52.5 + 16.5 * s * Math.cos(th) / den]);
  }
  t.paint(P.spine(infRaw.map(([x, y]) => [x, y, 2.4])), ink);
  t.paint(P.spine(infRaw.map(([x, y]) => [x, y, 1.6])), hex('#ffd65a'));
  t.paint(P.spine(infRaw.map(([x, y]) => [x - 0.45, y - 0.75, 0.6])), hex('#fff3b0'));

  t.spark(15.0, 70.0, 2, hex('#ffffff'));
  t.spark(54.0, 66.0, 2, hex('#ffffff'));
  t.spark(48.0, 16.0, 1.6, hex('#ffe58a'));
  t.spark(16.5, 16.0, 1.4, hex('#ffffff'));
  t.flush();
});

// 局部小补丁：给 art 层画圆角矩形描边
function _rrLineArt(t, x0, y0, x1, y1, r, w, col) {
  t.paint(P.and(P.rr(x0, y0, x1, y1, r), P.not(P.rr(x0 + w, y0 + w, x1 - w, y1 - w, Math.max(0.5, r - w * 0.4)))), col);
}
const _origPush = ART.push.bind(ART);
void _origPush;

// ---------------------------------------------------------------- 合成图集
const NAMES = [
  '伶人', '亡灵大麦克', '蕉神小丑', '跳棋', '数字小丑', '股神小丑', '挖矿小丑', '超频小丑', '钻石手',
  '中本聪', '基金经理', '满仓小丑', '空仓王', '波段小丑', '空投小丑', '带货主播', '黄牛小丑', '野生香蕉',
  '变脸小丑', '细菌', '多指', '老虎机',
  '艺术小丑', '卧龙凤雏', '衔尾蛇', '恶灵小丑', '魔盒', '帕玛森干酪', '保险合同', '沙漏', '二律背反',
];

for (let i = 0; i < ART.length; i++) {
  const t = makeTile();
  t.rrLineArt = _rrLineArt.bind(null, t);
  ART[i](t);
  const cx = (i % COLS) * TW, cy = Math.floor(i / COLS) * TH;
  for (let y = 0; y < TH; y++) for (let x = 0; x < TW; x++) {
    const s = (y * TW + x) * 4, d = ((cy + y) * AW + (cx + x)) * 4;
    atlas[d] = t.buf[s]; atlas[d + 1] = t.buf[s + 1]; atlas[d + 2] = t.buf[s + 2]; atlas[d + 3] = t.buf[s + 3];
  }
}

// ---------------------------------------------------------------- PNG
const CRC_TABLE = (() => {
  const tb = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1); tb[n] = c >>> 0; }
  return tb;
})();
function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}
function encodePNG(pixels, w, h) {
  const raw = Buffer.alloc(h * (w * 4 + 1));
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    Buffer.from(pixels.buffer, pixels.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}
const png = encodePNG(atlas, AW, AH);
const out = path.join(__dirname, '..', 'assets', '1x', 'jk_atlas.png');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, png);
console.log('wrote', out, AW + 'x' + AH, png.length + ' bytes, tiles:', NAMES.join(' / '));

// 2x 图集：每个像素放大成 2×2（跟原版 1x/2x 资源同规格，游戏默认 2x 纹理缩放 + 线性过滤用）
{
  const W2 = AW * 2, H2 = AH * 2;
  const px2 = new Uint8Array(W2 * H2 * 4);
  for (let y = 0; y < H2; y++) for (let x = 0; x < W2; x++) {
    const s = ((y >> 1) * AW + (x >> 1)) * 4, d = (y * W2 + x) * 4;
    px2[d] = atlas[s]; px2[d + 1] = atlas[s + 1]; px2[d + 2] = atlas[s + 2]; px2[d + 3] = atlas[s + 3];
  }
  const out2 = path.join(__dirname, '..', 'assets', '2x', 'jk_atlas.png');
  fs.mkdirSync(path.dirname(out2), { recursive: true });
  fs.writeFileSync(out2, encodePNG(px2, W2, H2));
  console.log('wrote', out2, W2 + 'x' + H2);
}

// 预览（3x 放大，写到 TEMP，不进项目）
if (process.env.JK_PREVIEW) {
  const S = 3;
  const w = AW * S, h = AH * S;
  const px = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sx = Math.floor(x / S), sy = Math.floor(y / S);
    const s = (sy * AW + sx) * 4, d = (y * w + x) * 4;
    px[d] = atlas[s]; px[d + 1] = atlas[s + 1]; px[d + 2] = atlas[s + 2]; px[d + 3] = atlas[s + 3];
  }
  const f = path.join(__dirname, '..', 'assets', 'jk_atlas_preview_3x.png');
  fs.writeFileSync(f, encodePNG(px, w, h));
  console.log('preview', f);
}