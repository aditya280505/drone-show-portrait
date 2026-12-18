/* DRONE SHOW PORTRAIT - plain JavaScript, one <canvas>, no libraries, everything runs locally. */
(function () {
'use strict';

// ---------- small helpers ----------
const LOOP = 27;                                   // length of the show loop in seconds
const $ = id => document.getElementById(id);
const clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x;
const smooth = x => { x = clamp(x); return x * x * (3 - 2 * x); };                       // smoothstep
const s5 = x => { x = clamp(x); return x * x * x * (x * (6 * x - 15) + 10); };           // smootherstep
const rnd = (a, b) => a + Math.random() * (b - a);
const inOval = (x, y, o) => ((x - o.cx) / o.rx) ** 2 + ((y - o.cy) / o.ry) ** 2 < 1;
const lsGet = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };

const canvas = $('stage'), ctx = canvas.getContext('2d');
let W = 0, H = 0, dpr = 1, skyCanvas = null, skyGrad = null;
let A = null;                 // analysis of the photo (null = no photo, welcome screen)
let drones = [], LY = null;   // the drones and the layout numbers
let start = performance.now(); // show clock start
const qs = new URLSearchParams(location.search);

// ---------- name ----------
let name = (function () {
  if (qs.has('name')) return qs.get('name');
  const v = lsGet('droneName');
  return v === null ? 'RASHII' : v;
})();
const cleanName = s => (s || '').toUpperCase().trim().slice(0, 24);

/* =====================================================================
   1. SCENE: sky gradient + pre-rendered skyline
   ===================================================================== */
function buildSky() {
  skyCanvas = document.createElement('canvas');
  skyCanvas.width = Math.round(W * dpr); skyCanvas.height = Math.round(H * dpr);
  const c = skyCanvas.getContext('2d'); c.scale(dpr, dpr);
  const base = H * 0.965, k = clamp(W / 1100, 0.45, 1);
  // faint city glow behind the buildings
  const g = c.createLinearGradient(0, H * 0.8, 0, base);
  g.addColorStop(0, 'rgba(70,35,90,0)'); g.addColorStop(1, 'rgba(90,45,80,0.45)');
  c.fillStyle = g; c.fillRect(0, H * 0.8, W, base - H * 0.8);
  // buildings side by side
  let x = 0;
  while (x < W) {
    const w = (18 + Math.random() * 55) * k;
    const h = H * (0.03 + Math.random() * Math.random() * (W > H ? 0.10 : 0.07));
    c.fillStyle = '#030306'; c.fillRect(x, base - h, w, h);
    if (Math.random() < 0.12) c.fillRect(x + w / 2 - 1, base - h - H * 0.025, 2, H * 0.025); // antenna
    for (let wy = base - h + 4; wy < base - 4; wy += 7)       // windows on a 6x7 grid, 6% lit
      for (let wx = x + 3; wx < x + w - 3; wx += 6)
        if (Math.random() < 0.06) {
          c.fillStyle = 'rgba(255,' + Math.round(190 + Math.random() * 50) + ',120,' + (0.25 + Math.random() * 0.35).toFixed(2) + ')';
          c.fillRect(wx, wy, 2, 2);
        }
    x += w;
  }
  c.fillStyle = '#000'; c.fillRect(0, base, W, H - base);       // solid black below the base line
  skyGrad = ctx.createLinearGradient(0, 0, 0, base);
  skyGrad.addColorStop(0, '#010207'); skyGrad.addColorStop(1, '#0a0b1a');
}

/* =====================================================================
   2. READING THE PHOTO
   ===================================================================== */
// Copy (a part of) the image onto a small 360 px wide canvas and read its pixels.
function grab(img, crop) {
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  const c = crop || { x: 0, y: 0, w: iw, h: ih };
  const w = 360, h = Math.max(8, Math.round(360 * c.h / c.w));
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const x = cv.getContext('2d', { willReadFrequently: true });
  x.drawImage(img, c.x, c.y, c.w, c.h, 0, 0, w, h);
  return { w, h, d: x.getImageData(0, 0, w, h).data, crop: c, k: c.w / w };
}

// Keep only the biggest connected piece of a mask.
function largest(mask, w, h) {
  const n = w * h, seen = new Uint8Array(n); let best = null;
  for (let s = 0; s < n; s++) {
    if (!mask[s] || seen[s]) continue;
    const st = [s], px = []; seen[s] = 1;
    while (st.length) {
      const i = st.pop(); px.push(i); const x = i % w, y = (i / w) | 0;
      if (x > 0 && mask[i - 1] && !seen[i - 1]) { seen[i - 1] = 1; st.push(i - 1); }
      if (x < w - 1 && mask[i + 1] && !seen[i + 1]) { seen[i + 1] = 1; st.push(i + 1); }
      if (y > 0 && mask[i - w] && !seen[i - w]) { seen[i - w] = 1; st.push(i - w); }
      if (y < h - 1 && mask[i + w] && !seen[i + w]) { seen[i + w] = 1; st.push(i + w); }
    }
    if (!best || px.length > best.length) best = px;
  }
  const out = new Uint8Array(n); if (best) for (const i of best) out[i] = 1; return out;
}

// a) Background removal: learn background colours from the edges, flood-fill from the borders.
function removeBg(g, oval) {
  const { w, h, d } = g, n = w * h, S = [];
  const add = (x, y) => { const i = (y * w + x) * 4; if (d[i + 3] >= 128) S.push([d[i], d[i + 1], d[i + 2]]); };
  for (let y = 0; y < 3; y++) for (let x = 0; x < w; x++) add(x, y);           // top 3 rows
  const yl = Math.floor(h * 0.62);
  for (let y = 3; y < yl; y++) for (let x = 0; x < 3; x++) { add(x, y); add(w - 1 - x, y); } // outer columns, upper 62%
  if (S.length < 12) return null;
  // k-means, k=4, 10 iterations
  const K = Math.min(4, S.length), C = [], cnt = new Array(K).fill(0);
  for (let k = 0; k < K; k++) C.push(S[Math.floor((k + 0.5) * S.length / K)].slice());
  for (let it = 0; it < 10; it++) {
    const sum = C.map(() => [0, 0, 0, 0]);
    for (const p of S) {
      let b = 0, bd = 1e12;
      for (let k = 0; k < K; k++) { const q = C[k], dd = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2; if (dd < bd) { bd = dd; b = k; } }
      const s = sum[b]; s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; s[3]++;
    }
    for (let k = 0; k < K; k++) { cnt[k] = sum[k][3]; if (sum[k][3]) C[k] = [sum[k][0] / sum[k][3], sum[k][1] / sum[k][3], sum[k][2] / sum[k][3]]; }
  }
  let keep = C.filter((c, k) => cnt[k] >= 0.1 * S.length);                       // drop tiny clusters
  if (!keep.length) keep = [C[cnt.indexOf(Math.max(...cnt))]];
  const dist = (r, gg, b) => { let m = 1e12; for (const q of keep) { const dd = (r - q[0]) ** 2 + (gg - q[1]) ** 2 + (b - q[2]) ** 2; if (dd < m) m = dd; } return Math.sqrt(m); };
  const sd = S.map(p => dist(p[0], p[1], p[2])).sort((a, b) => a - b);
  const spread = sd[Math.floor(0.85 * (sd.length - 1))];
  const tol = clamp(spread * 1.6 + 16, 24, 72);
  const bg = new Uint8Array(n), st = [];
  const tryPush = i => {
    if (bg[i]) return;
    const x = i % w, y = (i / w) | 0;
    if (inOval(x, y, oval)) return;                                              // protected oval
    if (d[i * 4 + 3] < 128 || dist(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]) < tol) { bg[i] = 1; st.push(i); }
  };
  for (let x = 0; x < w; x++) { tryPush(x); tryPush((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { tryPush(y * w); tryPush(y * w + w - 1); }
  while (st.length) {
    const i = st.pop(), x = i % w, y = (i / w) | 0;
    if (x > 0) tryPush(i - 1); if (x < w - 1) tryPush(i + 1);
    if (y > 0) tryPush(i - w); if (y < h - 1) tryPush(i + w);
  }
  const sub = new Uint8Array(n); for (let i = 0; i < n; i++) sub[i] = bg[i] ? 0 : 1;
  const m = largest(sub, w, h); let c = 0; for (let i = 0; i < n; i++) c += m[i];
  const frac = c / n;
  return (frac < 0.05 || frac > 0.92) ? null : m;                                // "can't separate"
}

// Soft head-and-shoulders oval used when the background can't be separated.
function softBust(g, f) {
  const { w, h } = g, m = new Uint8Array(w * h);
  const head = { cx: f.cx, cy: f.cy, rx: f.w * 0.75, ry: f.h * 0.72 };
  const body = { cx: f.cx, cy: f.cy + f.h * 1.25, rx: f.w * 1.6, ry: f.h * 0.95 };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (inOval(x, y, head) || inOval(x, y, body)) m[y * w + x] = 1;
  return m;
}

// b) Face finding with a skin test in YCbCr space.
function findFace(g, mask) {
  const { w, h, d } = g, n = w * h, Y = new Float32Array(n), skin = new Uint8Array(n), sy = [];
  let chroma = 0, cnt = 0, minY = h, maxY = 0;
  for (let i = 0; i < n; i++) {
    if (!mask[i]) continue;
    const r = d[i * 4], gg = d[i * 4 + 1], b = d[i * 4 + 2], y = 0.299 * r + 0.587 * gg + 0.114 * b;
    Y[i] = y; cnt++; chroma += Math.max(r, gg, b) - Math.min(r, gg, b);
    const py = (i / w) | 0; if (py < minY) minY = py; if (py > maxY) maxY = py;
    const cb = 128 - 0.1687 * r - 0.3313 * gg + 0.5 * b, cr = 128 + 0.5 * r - 0.4187 * gg - 0.0813 * b;
    if (y > 30 && cr > 136 && cr < 178 && cb > 80 && cb < 132 && r > b) { skin[i] = 1; sy.push(y); }
  }
  if (!cnt) return null;
  const cand = new Uint8Array(n);
  if (chroma / cnt >= 16) {                       // colour photo: bright skin only (drops brown hair)
    if (!sy.length) return null;
    sy.sort((a, b) => a - b);
    const th = 0.55 * sy[Math.floor(0.9 * (sy.length - 1))];
    for (let i = 0; i < n; i++) if (skin[i] && Y[i] > th) cand[i] = 1;
  } else {                                        // black and white: brightest pixels in the upper 70%
    const lim = minY + 0.7 * (maxY - minY + 1), v = [];
    for (let i = 0; i < n; i++) if (mask[i] && (i / w) < lim) v.push(Y[i]);
    v.sort((a, b) => a - b);
    const th = v[Math.floor(0.62 * (v.length - 1))];
    for (let i = 0; i < n; i++) if (mask[i] && (i / w) < lim && Y[i] > th) cand[i] = 1;
  }
  const seen = new Uint8Array(n), minSize = Math.max(30, 0.0004 * n), subH = maxY - minY + 1;
  let best = null, bs = 0;
  for (let s = 0; s < n; s++) {
    if (!cand[s] || seen[s]) continue;
    const st = [s], px = []; seen[s] = 1; let x0 = w, x1 = 0, y0 = h, y1 = 0;
    while (st.length) {
      const i = st.pop(); px.push(i); const x = i % w, y = (i / w) | 0;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x > 0 && cand[i - 1] && !seen[i - 1]) { seen[i - 1] = 1; st.push(i - 1); }
      if (x < w - 1 && cand[i + 1] && !seen[i + 1]) { seen[i + 1] = 1; st.push(i + 1); }
      if (y > 0 && cand[i - w] && !seen[i - w]) { seen[i - w] = 1; st.push(i - w); }
      if (y < h - 1 && cand[i + w] && !seen[i + w]) { seen[i + w] = 1; st.push(i + w); }
    }
    if (px.length < minSize) continue;
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1, asp = bh / bw, fill = px.length / (bw * bh);
    let sc = Math.sqrt(px.length) * ((asp >= 0.7 && asp <= 3) ? 1 : 0.35) * (fill > 0.4 ? 1 : fill > 0.25 ? 0.6 : 0.3);
    if (x0 === 0 || y0 === 0 || x1 === w - 1 || y1 === h - 1) sc *= 0.12;
    if (px.length > 0.25 * n) sc *= 0.1;
    sc *= clamp(1 - Math.abs((x0 + x1) / 2 - w / 2) / (w / 2), 0.15, 1);       // centrality
    sc *= clamp(1 - (y0 - minY) / subH, 0.1, 1);                                // closeness to the top
    if (sc > bs) { bs = sc; best = { px, y0, y1 }; }
  }
  if (!best) return null;
  // size the face from the top 45% of the blob's rows (before the neck / shoulders)
  const rows = Math.max(1, Math.round((best.y1 - best.y0 + 1) * 0.45));
  const rw = new Array(rows).fill(0), rs = new Array(rows).fill(0);
  for (const i of best.px) { const r = ((i / w) | 0) - best.y0; if (r < rows) { rw[r]++; rs[r] += i % w; } }
  const widths = [], cxs = [];
  for (let r = 0; r < rows; r++) if (rw[r]) { widths.push(rw[r]); cxs.push(rs[r] / rw[r]); }
  widths.sort((a, b) => a - b);
  const fw = widths[Math.floor(0.7 * (widths.length - 1))], fh = 1.32 * fw;
  const cx = cxs.reduce((a, b) => a + b, 0) / cxs.length, top = best.y0 - 0.08 * fw;
  return { cx, cy: top + fh / 2, w: fw, h: fh, rx: fw / 2 * 1.06, ry: fh / 2 * 1.06 };
}

// c) one pass over a region of the photo: background, face, exposure, skin map, bust shape.
function analyzeRegion(img, crop) {
  const g = grab(img, crop), { w, h } = g;
  const m1 = removeBg(g, { cx: 0.5 * w, cy: 0.42 * h, rx: 0.13 * w, ry: 0.18 * h }) || new Uint8Array(w * h).fill(1);
  let face = findFace(g, m1) || { cx: 0.5 * w, cy: 0.38 * h, w: 0.2 * w, h: 0.264 * w, rx: 0.106 * w, ry: 0.14 * w };
  let mask = removeBg(g, { cx: face.cx, cy: face.cy, rx: face.rx * 1.2, ry: face.ry * 1.2 }) || softBust(g, face);
  const f2 = findFace(g, mask); if (f2) face = f2;
  return finish(g, mask, face);
}

function analyzeImage(img) {
  let a = analyzeRegion(img, null);
  const f = a.face;
  if (f.h / a.AH < 0.24 && f.w / a.AW < 0.26) {          // small person: crop around the face and redo once
    const k = a.g.k, c = a.g.crop, iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const fwO = f.w * k, fhO = f.h * k, cxO = c.x + f.cx * k, topO = c.y + (f.cy - f.h / 2) * k;
    let cw = 3.6 * fwO, ch = 3.3 * fhO, cx0 = cxO - cw / 2, cy0 = topO - 0.75 * fhO;
    cx0 = clamp(cx0, 0, iw - 8); cy0 = clamp(cy0, 0, ih - 8);
    cw = Math.min(cw, iw - cx0); ch = Math.min(ch, ih - cy0);
    if (cw > 40 && ch > 40) a = analyzeRegion(img, { x: cx0, y: cy0, w: cw, h: ch });
  }
  return a;
}

// d) exposure, e) skin map, f) bust shape, plus helper tables.
function finish(g, mask, face) {
  const { w, h, d } = g, n = w * h;
  const R = new Float32Array(n), G = new Float32Array(n), B = new Float32Array(n), L = new Float32Array(n), lv = [];
  for (let i = 0; i < n; i++) {
    R[i] = d[i * 4]; G[i] = d[i * 4 + 1]; B[i] = d[i * 4 + 2];
    L[i] = (0.299 * R[i] + 0.587 * G[i] + 0.114 * B[i]) / 255; if (mask[i]) lv.push(L[i]);
  }
  lv.sort((a, b) => a - b);
  const lo = lv.length ? lv[Math.floor(0.02 * (lv.length - 1))] : 0, hi = lv.length ? lv[Math.floor(0.985 * (lv.length - 1))] : 1;
  const span = Math.max(0.05, hi - lo), fo = { cx: face.cx, cy: face.cy, rx: face.rx, ry: face.ry }, fl = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (mask[i] && inOval(x, y, fo)) fl.push(clamp((L[i] - lo) / span)); }
  fl.sort((a, b) => a - b);
  const f60 = fl.length ? fl[Math.floor(0.6 * (fl.length - 1))] : 0.5;
  const gamma = Math.log(0.66) / Math.log(clamp(f60, 0.03, 0.97));           // puts the face's 60th percentile at 0.66
  for (let i = 0; i < n; i++) {
    if (!mask[i]) continue;
    const nl = Math.pow(clamp((L[i] - lo) / span), gamma), ratio = Math.min(8, nl / Math.max(L[i], 0.004));
    R[i] = Math.min(255, R[i] * ratio); G[i] = Math.min(255, G[i] * ratio); B[i] = Math.min(255, B[i] * ratio); L[i] = nl;
  }
  // average face colour from the centre half of the face oval
  const co = { cx: face.cx, cy: face.cy, rx: face.rx * 0.5, ry: face.ry * 0.5 };
  let ar = 0, ag = 0, ab = 0, al = 0, ac = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (mask[i] && inOval(x, y, co)) { ar += R[i]; ag += G[i]; ab += B[i]; al += L[i]; ac++; } }
  if (!ac) ac = 1, ar = 200, ag = 160, ab = 140, al = 0.6;
  const avg = [ar / ac, ag / ac, ab / ac], faceL = al / ac, FACE_L = Math.max(0.3, faceL);
  const skin = new Uint8Array(n), bust = new Uint8Array(n), AW = w, AH = h;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x; if (!mask[i]) continue;
    const dd = Math.sqrt((R[i] - avg[0]) ** 2 + (G[i] - avg[1]) ** 2 + (B[i] - avg[2]) ** 2);
    if (dd < 62 && L[i] > 0.6 * faceL) skin[i] = 1;
    const dx = (x - face.cx) / (AW / 2);
    if (y < AH * 0.985 - AH * 0.06 * dx * dx) bust[i] = 1;                   // rounded shoulders instead of a straight cut
  }
  // integral images of brightness (for the 17x17 local average)
  const IW = w + 1, SL = new Float64Array(IW * (h + 1)), SC = new Float64Array(IW * (h + 1));
  for (let y = 0; y < h; y++) { let rl = 0, rc = 0; for (let x = 0; x < w; x++) { const i = y * w + x; if (mask[i]) { rl += L[i]; rc++; }
    SL[(y + 1) * IW + x + 1] = SL[y * IW + x + 1] + rl; SC[(y + 1) * IW + x + 1] = SC[y * IW + x + 1] + rc; } }
  const localAvg = (x, y, r) => {
    const x0 = clamp(x - r, 0, w - 1), x1 = clamp(x + r, 0, w - 1) + 1, y0 = clamp(y - r, 0, h - 1), y1 = clamp(y + r, 0, h - 1) + 1;
    const s = SL[y1 * IW + x1] - SL[y0 * IW + x1] - SL[y1 * IW + x0] + SL[y0 * IW + x0];
    const c = SC[y1 * IW + x1] - SC[y0 * IW + x1] - SC[y1 * IW + x0] + SC[y0 * IW + x0];
    return c ? s / c : 0;
  };
  return { g, w, h, AW, AH, mask, R, G, B, L, skin, bust, face, fo, avg, FACE_L, localAvg };
}

// average colour and statistics of a small square patch of the (exposure-fixed) photo
function patch(x, y, rad) {
  let r = 0, g = 0, b = 0, l = 0, n = 0, sk = 0, dk = 0, wh = 0;
  const FL = A.FACE_L;
  for (let yy = y - rad; yy <= y + rad; yy++) for (let xx = x - rad; xx <= x + rad; xx++) {
    if (xx < 0 || yy < 0 || xx >= A.w || yy >= A.h) continue;
    const i = yy * A.w + xx; if (!A.mask[i]) continue;
    n++; r += A.R[i]; g += A.G[i]; b += A.B[i]; l += A.L[i]; sk += A.skin[i];
    if (A.L[i] < FL * 0.38) dk++;
    const mx = Math.max(A.R[i], A.G[i], A.B[i]), mn = Math.min(A.R[i], A.G[i], A.B[i]);
    if (A.L[i] > FL * 1.1 && (mx - mn) / (mx || 1) < 0.25) wh++;
  }
  if (!n) return null;
  return { r: r / n, g: g / n, b: b / n, l: l / n, skin: sk / n, dark: dk / n, white: wh / n };
}
function isLips(p) {                       // red-ish and saturated = lips, keep them lit
  const mx = Math.max(p.r, p.g, p.b), mn = Math.min(p.r, p.g, p.b), d = mx - mn; if (!d) return false;
  let hh = mx === p.r ? ((p.g - p.b) / d) % 6 : mx === p.g ? (p.b - p.r) / d + 2 : (p.r - p.g) / d + 4;
  hh = (hh * 60 + 360) % 360; return (hh < 15 || hh > 335) && d / mx > 0.3;
}

// colours like an ASCII-art portrait: rich and bright
function tint(r, g, b) {
  let c = [r * 1.35 + 30, g * 1.35 + 20, b * 1.35 + 25];
  const m = (c[0] + c[1] + c[2]) / 3; c = c.map(v => Math.max(0, m + (v - m) * 1.45));
  const mx = Math.max(c[0], c[1], c[2]) || 1; return c.map(v => v * 255 / mx);
}
const skinCol = (p, L) => { const c = tint(p.r, p.g, p.b), v = Math.min(1, 0.5 + 0.7 * Math.pow(L, 0.9)); return c.map(x => x * v); };
const lineCol = p => tint(p.r, p.g, p.b).map(x => x * 0.62 + 255 * 0.3);
const rgbStr = c => 'rgb(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ')';
const toWhite = c => c.map(x => x * 0.3 + 255 * 0.7);

/* =====================================================================
   3-4. LAYOUT + BUILDING THE DRONES
   ===================================================================== */
// Single-stroke drone font: letters in a 4x6 box, y down.
const O_ = [[1,0],[3,0],[4,1],[4,5],[3,6],[1,6],[0,5],[0,1],[1,0]], P_ = [[0,6],[0,0],[3,0],[4,1],[4,2],[3,3],[0,3]];
const FONT = {
  A:[[[0,6],[2,0],[4,6]],[[.7,4],[3.3,4]]], B:[[[0,6],[0,0],[3,0],[4,1],[4,2],[3,3],[0,3]],[[3,3],[4,4],[4,5],[3,6],[0,6]]],
  C:[[[4,1],[3,0],[1,0],[0,1],[0,5],[1,6],[3,6],[4,5]]], D:[[[0,0],[0,6],[2.5,6],[4,4.5],[4,1.5],[2.5,0],[0,0]]],
  E:[[[4,0],[0,0],[0,6],[4,6]],[[0,3],[3,3]]], F:[[[4,0],[0,0],[0,6]],[[0,3],[3,3]]],
  G:[[[4,1],[3,0],[1,0],[0,1],[0,5],[1,6],[3,6],[4,5],[4,3.5],[2.5,3.5]]], H:[[[0,0],[0,6]],[[4,0],[4,6]],[[0,3],[4,3]]],
  I:[[[1,0],[3,0]],[[2,0],[2,6]],[[1,6],[3,6]]], J:[[[4,0],[4,5],[3,6],[1,6],[0,5]]],
  K:[[[0,0],[0,6]],[[4,0],[0,3.5]],[[1.3,2.6],[4,6]]], L:[[[0,0],[0,6],[4,6]]], M:[[[0,6],[0,0],[2,3],[4,0],[4,6]]],
  N:[[[0,6],[0,0],[4,6],[4,0]]], O:[O_], P:[P_], Q:[O_,[[2.5,4.5],[4,6]]], R:[P_,[[2,3],[4,6]]],
  S:[[[4,1],[3,0],[1,0],[0,1],[0,2],[1,3],[3,3],[4,4],[4,5],[3,6],[1,6],[0,5]]], T:[[[0,0],[4,0]],[[2,0],[2,6]]],
  U:[[[0,0],[0,5],[1,6],[3,6],[4,5],[4,0]]], V:[[[0,0],[2,6],[4,0]]], W:[[[0,0],[1,6],[2,3],[3,6],[4,0]]],
  X:[[[0,0],[4,6]],[[4,0],[0,6]]], Y:[[[0,0],[2,3],[4,0]],[[2,3],[2,6]]], Z:[[[0,0],[4,0],[0,6],[4,6]]],
  '0':[O_], '1':[[[1,1],[2,0],[2,6]],[[1,6],[3,6]]], '2':[[[0,1],[1,0],[3,0],[4,1],[4,2],[0,6],[4,6]]],
  '3':[[[0,1],[1,0],[3,0],[4,1],[4,2],[3,3],[1.5,3]],[[3,3],[4,4],[4,5],[3,6],[1,6],[0,5]]], '4':[[[3,6],[3,0],[0,4],[4,4]]],
  '5':[[[4,0],[0,0],[0,3],[3,3],[4,4],[4,5],[3,6],[0,6]]], '6':[[[4,.5],[3,0],[1,0],[0,1],[0,5],[1,6],[3,6],[4,5],[4,4],[3,3],[0,3]]],
  '7':[[[0,0],[4,0],[1.5,6]]], '8':[[[1,3],[0,2],[0,1],[1,0],[3,0],[4,1],[4,2],[3,3],[1,3],[0,4],[0,5],[1,6],[3,6],[4,5],[4,4],[3,3]]],
  '9':[[[4,3],[1,3],[0,2],[0,1],[1,0],[3,0],[4,1],[4,5],[3,6],[1,6]]], '-':[[[1,3],[3,3]]], '!':[[[2,0],[2,4.2]],[[2,6],[2,6]]],
  '.':[[[2,6],[2,6]]], '\u2665':[[[2,6],[0,3],[0,1],[1,0],[2,1],[3,0],[4,1],[4,3],[2,6]]]
};

// Points along one polyline every `step` units (carrying the remainder from segment to segment).
function strokePoints(poly, step) {
  const out = [poly[0].slice()]; let carry = 0;
  for (let i = 1; i < poly.length; i++) {
    const a = poly[i - 1], b = poly[i], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let pos = step - carry;
    while (pos <= len + 1e-9) { out.push([a[0] + (b[0] - a[0]) * pos / len, a[1] + (b[1] - a[1]) * pos / len]); pos += step; }
    carry = len - (pos - step);
  }
  return out;
}

const GLOBE_Z = 1.6;
function buildShow() {
  drones = []; LY = null;
  if (!A) return;
  const nm = cleanName(name);
  const horizon = H * 0.965;
  const textH = nm ? Math.min(H * 0.06, W * 0.1) : 0, gap = nm ? H * 0.02 : 0;
  const room = horizon - H * (W > H ? 0.14 : 0.11);
  const sc = Math.min(W * 0.9 / A.AW, (room - textH - gap) / A.AH);
  const pw = A.AW * sc, ph = A.AH * sc, spare = room - ph - gap - textH;
  let top = W > H ? spare - H * 0.04 : spare * 0.45; top = Math.max(top, H * 0.025);
  const left = (W - pw) / 2, blockH = ph + gap + textH;
  const fc = A.face;
  // skin area -> drone spacing
  let skinArea = 0;
  for (let y = 0; y < A.h; y++) for (let x = 0; x < A.w; x++) { const i = y * A.w + x; if (A.bust[i] && (A.skin[i] || inOval(x, y, A.fo))) skinArea++; }
  const sp = Math.max(5, Math.sqrt(skinArea * sc * sc / (2400 * 0.62 * clamp(pw / 900, 0.6, 1))));
  const rad = Math.max(1, Math.round(sp / sc * 0.4));
  const R = Math.max(1.4, sp * 0.2);
  const skinAvg = skinCol({ r: A.avg[0], g: A.avg[1], b: A.avg[2] }, A.FACE_L);
  const faceTop = fc.cy - fc.h / 2;

  // spatial hash so no two drones get closer than the distance asked for
  const cell = sp, hash = new Map();
  const near = (x, y, dm) => {
    const cx = Math.floor(x / cell), cy = Math.floor(y / cell);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      const l = hash.get((cx + a) + ',' + (cy + b)); if (!l) continue;
      for (const p of l) if ((p[0] - x) ** 2 + (p[1] - y) ** 2 < dm * dm) return true;
    } return false;
  };
  const put = (x, y) => { const k = Math.floor(x / cell) + ',' + Math.floor(y / cell); (hash.get(k) || hash.set(k, []).get(k)).push([x, y]); };
  // a drone: lx,ly = position in portrait pixels, p = colour patch, kind 0 = skin/face, 1 = lines (hair / clothes / outline)
  const addDrone = (lx, ly, px, py, p, kind, eye) => {
    const col = kind === 0 ? skinCol(p, p.l) : lineCol(p);
    const inF = inOval(px, py, A.fo);
    // hair sways: dark, non-face drones above the chin; weight grows with distance below the top of the head
    let hw = 0, side = 0;
    if (kind === 1 && !p.skin && !inF && p.l < A.FACE_L * 0.7 && py < fc.cy + fc.h * 0.75) {
      const dOut = Math.sqrt(((px - fc.cx) / fc.rx) ** 2 + ((py - fc.cy) / fc.ry) ** 2) - 1;
      hw = clamp((py - faceTop) / (fc.h * 1.7)) * smooth(dOut / 0.5); side = px < fc.cx ? -1 : 1;
    }
    drones.push({ x: left + lx, y: top + ly, kind, col, cc: toWhite(col), cs: rgbStr(col), ccs: rgbStr(toWhite(col)),
      fade: 0.12 + 0.88 * smooth((A.AH * 0.985 - py) / (A.AH * 0.2)), eye, hw, side, d: Math.random() * 0.22 });
    put(lx, ly);
  };

  // 1) SILHOUETTE: drones spaced along the real edge between subject and background
  const w = A.w, h = A.h, pts = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x; if (!A.bust[i]) continue;
    if ((x > 0 && !A.mask[i - 1]) || (x < w - 1 && !A.mask[i + 1]) || (y > 0 && !A.mask[i - w]) || (y < h - 1 && !A.mask[i + w])) pts.push([x, y]);
  }
  if (pts.length) {
    const used = new Uint8Array(pts.length); let cur = 0;
    for (let i = 1; i < pts.length; i++) if (pts[i][1] < pts[cur][1]) cur = i;      // start at the top and walk along the edge
    for (let k = 0; k < pts.length; k++) {
      used[cur] = 1; const [px, py] = pts[cur];
      const lx = px * sc, ly = py * sc;
      if (!near(lx, ly, 0.92 * sp)) {
        let vx = 0, vy = 0;                                                       // which way is "inside"?
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
          const xx = px + dx, yy = py + dy;
          if (xx >= 0 && yy >= 0 && xx < w && yy < h && !A.mask[yy * w + xx]) { vx += dx; vy += dy; }
        }
        const m = Math.hypot(vx, vy) || 1, ix = clamp(Math.round(px - vx / m * 2.2 * rad), 0, w - 1), iy = clamp(Math.round(py - vy / m * 2.2 * rad), 0, h - 1);
        const p = patch(ix, iy, rad) || patch(px, py, rad);
        if (p) addDrone(lx, ly, px, py, p, p.skin > 0.5 ? 0 : 1, 0);
      }
      let bi = -1, bd = 1e9;
      for (let j = 0; j < pts.length; j++) if (!used[j]) { const dd = (pts[j][0] - px) ** 2 + (pts[j][1] - py) ** 2; if (dd < bd) { bd = dd; bi = j; } }
      if (bi < 0) break; cur = bi;
    }
  }
  // 2) SKIN FILL: clean hex grid, with gaps drawing eyes, brows, nostrils and smile
  const step = sp / sc, rowStep = step * 0.866;
  for (let row = 0, y = 0; y < h; row++, y = row * rowStep) {
    for (let x = (row % 2) * step / 2; x < w; x += step) {
      const ix = Math.round(x), iy = Math.round(y); if (ix >= w || iy >= h) continue;
      const i = iy * w + ix; if (!A.bust[i]) continue;
      const inF = inOval(ix, iy, A.fo), p = patch(ix, iy, rad); if (!p) continue;
      if (!(inF || p.skin > 0.5)) continue;
      const lx = x * sc, ly = y * sc;
      if (near(lx, ly, 0.62 * sp)) continue;
      const fy = (iy - faceTop) / fc.h, eyeZone = inF && fy > 0.12 && fy < 0.5;
      if (inF) {
        let gapSpot = p.dark > 0.3 || p.l < A.FACE_L * 0.6;
        if (!gapSpot && p.l < 0.8 * A.localAvg(ix, iy, 8) && !isLips(p)) gapSpot = true;
        if (gapSpot) {
          if (eyeZone && p.dark > 0.3) {          // hidden drone that only lights up as an eyelid while blinking
            drones.push({ x: left + lx, y: top + ly, kind: 0, col: skinAvg, cc: toWhite(skinAvg), cs: rgbStr(skinAvg), ccs: rgbStr(toWhite(skinAvg)),
              fade: 1, eye: 2, hw: 0, side: 0, d: Math.random() * 0.22 });
          }
          continue;
        }
      }
      addDrone(lx, ly, ix, iy, p, 0, (eyeZone && p.dark > 0.08 && p.white > 0.08) ? 1 : 0);
    }
  }
  // 3) HAIR AND CLOTHES AS LINES: strongest brightness edges of the non-skin bust
  const bl = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    let s = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += A.L[(y + dy) * w + x + dx]; bl[y * w + x] = s / 9;
  }
  const cands = [];
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
    const i = y * w + x; if (!A.bust[i] || A.skin[i] || inOval(x, y, A.fo)) continue;
    const gx = bl[i + 1] - bl[i - 1], gy = bl[i + w] - bl[i - w]; cands.push([Math.abs(gx) + Math.abs(gy), x, y]);
  }
  if (cands.length) {
    const sorted = cands.map(c => c[0]).sort((a, b) => a - b), cut = sorted[Math.floor(0.62 * (sorted.length - 1))];
    const strong = cands.filter(c => c[0] >= cut).sort((a, b) => b[0] - a[0]);
    for (const [, x, y] of strong) {
      const lx = x * sc, ly = y * sc; if (near(lx, ly, 0.98 * sp)) continue;
      const p = patch(x, y, rad); if (p) addDrone(lx, ly, x, y, p, 1, 0);
    }
  }
  // NAME: single-stroke letters made of drones evenly spaced along each stroke
  if (nm) {
    let u = textH / 6; const total = u2 => nm.length * 4 * u2 + (nm.length - 1) * 1.6 * u2;
    if (total(u) > W * 0.82) u = W * 0.82 / (nm.length * 4 + (nm.length - 1) * 1.6);
    const x0 = (W - total(u)) / 2, y0 = top + ph + gap + (textH - 6 * u) / 2, np = [];
    for (let k = 0; k < nm.length; k++) {
      const strokes = FONT[nm[k]]; if (!strokes) continue;
      const ox = x0 + k * 5.6 * u;
      for (const s of strokes) for (const q of strokePoints(s, 0.78)) {
        const X = ox + q[0] * u, Y = y0 + q[1] * u;
        if (np.some(o => (o[0] - X) ** 2 + (o[1] - Y) ** 2 < (0.7 * 0.78 * u) ** 2)) continue;
        np.push([X, Y]);
      }
    }
    const nc = [255, 196, 140];
    for (const [X, Y] of np) drones.push({ x: X, y: Y, kind: 2, col: nc, cc: toWhite(nc), cs: rgbStr(nc), ccs: rgbStr(toWhite(nc)), fade: 1, eye: 0, hw: 0, side: 0, d: Math.random() * 0.22 });
  }

  // launch spots behind the skyline (sorted left to right by target x, 10 rows)
  const N = drones.length, order = drones.map((_, i) => i).sort((a, b) => drones[a].x - drones[b].x), cols = Math.max(1, Math.ceil(N / 10));
  order.forEach((di, i) => { const col = Math.floor(i / 10), row = i % 10; drones[di].lx = W * 0.06 + col / cols * W * 0.88; drones[di].ly = H * 0.975 + row * H * 0.0016; });
  // Fibonacci globe, matched to the picture: bands by y, then by x inside each band
  const sph = [], ga = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < N; i++) { const y = 1 - 2 * (i + 0.5) / N, r = Math.sqrt(1 - y * y), th = i * ga; sph.push({ x: Math.cos(th) * r, y, z: Math.sin(th) * r }); }
  const byY = drones.map((_, i) => i).sort((a, b) => drones[a].y - drones[b].y);
  const bands = Math.max(1, Math.round(Math.sqrt(N) / 1.4)), per = Math.ceil(N / bands);
  for (let b = 0; b < bands; b++) {
    const da = byY.slice(b * per, (b + 1) * per).sort((p, q) => drones[p].x - drones[q].x);
    const sa = []; for (let i = b * per; i < Math.min(N, (b + 1) * per); i++) sa.push(i);
    sa.sort((p, q) => sph[p].x - sph[q].x);
    da.forEach((di, k) => { const s = sph[sa[k]]; drones[di].gx = s.x; drones[di].gy = s.y; drones[di].gz = s.z; });
  }
  const pad = 0.1 * Math.min(W, H);
  LY = { left, top, pw, ph, sc, sp, R, blockH, horizon,
    gcx: W / 2, gcy: top + 0.47 * blockH, GR: 0.4 * Math.min(pw, blockH),
    box: { x0: left - pad, x1: left + pw + pad, y0: top - pad, y1: top + blockH + pad },
    faceS: { cx: left + fc.cx * sc, cy: top + fc.cy * sc, rx: fc.rx * sc * 1.3, ry: fc.ry * sc * 1.3 },
    pivot: [left + fc.cx * sc, top + (fc.cy + fc.h / 2) * sc], headTop: top + faceTop * sc };
}

/* =====================================================================
   5. THE SHOW TIMELINE
   ===================================================================== */
const BLINKS = [1.2, 5.1, 5.45, 9.6, 13.4];
function blinkAmount(t) {
  const T = t % 15.5;
  for (const b of BLINKS) { const u = (T - b) / 0.26; if (u > 0 && u < 1) return Math.pow(Math.sin(Math.PI * u), 0.7); }
  return 0;
}
const ease = (t, t0, t1, d) => s5(((t - t0) / (t1 - t0) - d) / (1 - d));   // per-drone staggered smootherstep

function drawDrones(c, t) {
  if (!drones.length) return;
  const rot = 2 * Math.PI * (s5((t - 1.5) / 6.5) + s5((t - 19.6) / 6.5)), cosT = Math.cos(rot), sinT = Math.sin(rot);
  // alive while holding: breathing, hair sway, blinking
  const bph = Math.sin(2 * Math.PI * t / 4.8), bs = 1 + 0.007 * bph, lift = -0.003 * LY.ph * bph;
  const env = s5((t - 6) / 2.3) * (1 - s5((t - 19.3) / 2));
  const blink = blinkAmount(t), [pvx, pvy] = LY.pivot, R = LY.R;
  for (let i = 0; i < drones.length; i++) {
    const dr = drones[i], d = dr.d;
    // portrait position, with the "alive" motion
    let px = dr.x, py = dr.y;
    if (dr.kind < 2) {
      px = pvx + (px - pvx) * bs; py = pvy + (py - pvy) * bs + lift;
      if (dr.hw > 0 && env > 0) {
        const w = dr.hw * env;
        px += w * (3.4 * Math.sin(1.1 * t - py * 0.011) + Math.sin(2.3 * t + py * 0.03)) + w * dr.side * 1.1 * Math.sin(0.55 * t - py * 0.0055);
        py += w * 0.6 * Math.sin(1.1 * t - py * 0.011 + 1.3);
      }
    }
    // globe position (rotating about the vertical axis, with perspective)
    const x1 = dr.gx * cosT + dr.gz * sinT, z1 = -dr.gx * sinT + dr.gz * cosT, pp = 1 / (GLOBE_Z - z1 * 0.5);
    const gxs = LY.gcx + x1 * LY.GR * pp * 1.25, gys = LY.gcy - dr.gy * LY.GR * pp * 1.25, gb = 0.35 + 0.65 * (z1 + 1) / 2;
    let x, y, a, b, pw = 0, q;
    if (t < 1.2) { x = dr.lx; y = dr.ly; a = 0.5 * s5((t - d * 2.5) / 0.5); b = 1; }
    else if (t < 4) { q = ease(t, 1.2, 4, d); x = dr.lx + (gxs - dr.lx) * q; y = dr.ly + (gys - dr.ly) * q; a = 0.5 + 0.5 * q; b = 1 + (gb - 1) * q; }
    else if (t < 4.8) { x = gxs; y = gys; a = 1; b = gb; }
    else if (t < 8.3) { q = ease(t, 4.8, 8.3, d); x = gxs + (px - gxs) * q; y = gys + (py - gys) * q; a = 1; b = gb + (1 - gb) * q; pw = q; }
    else if (t < 19.3) { x = px; y = py; a = 1; b = 1; pw = 1; }
    else if (t < 22.8) { q = ease(t, 19.3, 22.8, d); x = px + (gxs - px) * q; y = py + (gys - py) * q; a = 1; b = 1 + (gb - 1) * q; pw = 1 - q; }
    else if (t < 26.2) { q = ease(t, 22.8, 26.2, d); x = gxs + (dr.lx - gxs) * q; y = gys + (dr.ly - gys) * q; a = 1 - 0.5 * q; b = gb + (1 - gb) * q; }
    else { x = dr.lx; y = dr.ly; a = 0.5; b = 1; }
    if (t > 26) a *= 1 - (t - 26);
    a *= b * (1 + (dr.fade - 1) * pw);
    let cs = dr.cs, ccs = dr.ccs;
    if (dr.eye === 1 && blink > 0.01) {                 // eye drones fade to skin colour while blinking
      const m = dr.col.map((v, k) => v + (drones.skinMix[k] - v) * blink); cs = rgbStr(m); ccs = rgbStr(toWhite(m));
    } else if (dr.eye === 2) { if (blink < 0.01) continue; a *= blink; }
    if (a < 0.01) continue;
    c.globalAlpha = a;
    c.fillStyle = cs; c.beginPath(); c.arc(x, y, R, 0, 6.2832); c.fill();          // solid dot
    c.fillStyle = ccs; c.beginPath(); c.arc(x, y, R * 0.58, 0, 6.2832); c.fill();   // brighter centre
  }
  c.globalAlpha = 1;
}

/* =====================================================================
   6. FIREWORKS
   ===================================================================== */
const PALETTE = [[0, 30], [45, 55], [120, 160], [190, 210], [280, 320], [330, 350]];
class Fireworks {
  constructor(silent) { this.rockets = []; this.sparks = []; this.flashes = []; this.next = 0.8; this.silent = silent; this.auto = true; }
  launch(t) {
    const box = LY ? LY.box : null; let tx, ty;
    for (let k = 0; k < 30; k++) {                         // re-pick to avoid the portrait
      tx = W * rnd(0.04, 0.96); ty = H * 0.965 * rnd(0.08, 0.8);
      if (!box || tx < box.x0 || tx > box.x1 || ty < box.y0 || ty > box.y1) break;
    }
    const flight = rnd(0.9, 1.5);
    this.rockets.push({ x0: tx + rnd(-30, 30), y0: H * 0.965, tx, ty, flight, age: 0 });
    if (!this.silent && sfx.on) sfx.launch(tx, flight);
  }
  burst(x, y, quiet) {
    const m = Math.min(W, H), s0 = m * rnd(0.2, 0.32), u = Math.random();
    const ring = u < 0.3, willow = !ring && u < 0.48, count = Math.round(rnd(110, 190));
    const pal = PALETTE[(Math.random() * PALETTE.length) | 0], hue = rnd(pal[0], pal[1]);
    for (let i = 0; i < count; i++) {
      const ang = ring ? i / count * 6.2832 : Math.random() * 6.2832, sp = ring ? s0 : s0 * Math.max(0.15, Math.sqrt(Math.random()));
      this.sparks.push({ x, y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, life: 0,
        max: willow ? rnd(2.6, 3.6) : rnd(1.3, 2.2), drag: willow ? 1.6 : 1.1,
        col: willow ? 'rgb(255,200,120)' : 'hsl(' + hue.toFixed(0) + ',100%,64%)' });
    }
    this.flashes.push({ x, y, age: 0 });
    if (!this.silent && !quiet && sfx.on) sfx.burst(x, y, willow);
  }
  step(dt, t) {
    if (this.auto) {
      this.next -= dt;
      if (this.next <= 0) {
        const busy = t >= 6 && t <= 20;
        this.launch(t); if (busy && Math.random() < 0.3) this.launch(t);
        this.next = busy ? rnd(0.3, 0.8) : rnd(0.9, 2.2);
      }
    }
    for (const r of this.rockets) { r.age += dt; if (!r.done && r.age >= r.flight) { r.done = true; this.burst(r.tx, r.ty); } }
    this.rockets = this.rockets.filter(r => !r.done);
    const g = H * 0.09;
    for (const s of this.sparks) { s.life += dt; const k = Math.exp(-s.drag * dt); s.vx *= k; s.vy = s.vy * k + g * dt; s.x += s.vx * dt; s.y += s.vy * dt; }
    this.sparks = this.sparks.filter(s => s.life < s.max);
    for (const f of this.flashes) f.age += dt;
    this.flashes = this.flashes.filter(f => f.age < 0.6);
  }
  draw(c) {
    c.save(); c.globalCompositeOperation = 'lighter'; c.lineCap = 'round';
    for (const f of this.flashes) {                       // soft flash at each burst
      const r = 0.32 * Math.min(W, H), g = c.createRadialGradient(f.x, f.y, 0, f.x, f.y, r), a = 0.22 * (1 - f.age / 0.6);
      g.addColorStop(0, 'rgba(255,230,200,' + a.toFixed(3) + ')'); g.addColorStop(1, 'rgba(255,230,200,0)');
      c.fillStyle = g; c.fillRect(f.x - r, f.y - r, 2 * r, 2 * r);
    }
    c.lineWidth = 2; c.strokeStyle = 'rgba(255,220,180,0.8)';
    for (const r of this.rockets) {                       // rockets rise with ease-out
      const e = u => 1 - (1 - clamp(u)) ** 2, u = r.age / r.flight, e1 = e(u), e0 = e(u - 0.06);
      c.beginPath(); c.moveTo(r.x0 + (r.tx - r.x0) * e0, r.y0 + (r.ty - r.y0) * e0); c.lineTo(r.x0 + (r.tx - r.x0) * e1, r.y0 + (r.ty - r.y0) * e1); c.stroke();
    }
    c.lineWidth = 1.8;
    for (const s of this.sparks) {
      if (LY && inOval(s.x, s.y, LY.faceS)) continue;     // never on the face
      const f = s.life / s.max; let a = Math.pow(1 - f, 1.5); if (f > 0.6) a *= 0.6 + 0.4 * Math.sin(40 * s.life);
      c.globalAlpha = clamp(a); c.strokeStyle = s.col;
      c.beginPath(); c.moveTo(s.x - s.vx * 0.07, s.y - s.vy * 0.07); c.lineTo(s.x, s.y); c.stroke();
    }
    c.restore();
  }
}

/* =====================================================================
   7. FIRECRACKER SOUND (Web Audio, synthesised live, no files)
   ===================================================================== */
const sfx = {
  ac: null, master: null, noise: null, on: false,
  init() {
    if (this.ac) return true;
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return false;
    this.ac = new AC();
    const comp = this.ac.createDynamicsCompressor(); comp.threshold.value = -16; comp.ratio.value = 6;
    this.master = this.ac.createGain(); this.master.gain.value = 0.7; this.master.connect(comp); comp.connect(this.ac.destination);
    const len = this.ac.sampleRate * 2, buf = this.ac.createBuffer(1, len, this.ac.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.noise = buf; return true;
  },
  out(x) {                                               // pan left/right by x position
    if (!this.ac.createStereoPanner) return this.master;
    const p = this.ac.createStereoPanner(); p.pan.value = clamp(x / W * 2 - 1, -1, 1); p.connect(this.master); return p;
  },
  tone(f0, f1, t0, dur, gain, dest) {
    const o = this.ac.createOscillator(), g = this.ac.createGain(); o.type = 'sine';
    o.frequency.setValueAtTime(f0, t0); o.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
    g.gain.setValueAtTime(gain, t0); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(dest); o.start(t0); o.stop(t0 + dur + 0.02);
  },
  hit(type, f0, f1, t0, dur, gain, dest, q) {
    const s = this.ac.createBufferSource(); s.buffer = this.noise;
    const f = this.ac.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(f0, t0); f.frequency.exponentialRampToValueAtTime(f1, t0 + dur); if (q) f.Q.value = q;
    const g = this.ac.createGain(); g.gain.setValueAtTime(gain, t0); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    s.connect(f); f.connect(g); g.connect(dest); s.start(t0, Math.random() * 1.5, dur + 0.02);
  },
  launch(x, flight) {
    if (!this.ac || Math.random() > 0.55) return;
    const t0 = this.ac.currentTime, o = this.out(x);
    this.tone(rnd(700, 1000), rnd(1800, 2700), t0, flight, 0.035, o);          // whistle
    this.hit('bandpass', 2500, 5000, t0, flight, 0.05, o, 1.5);                // hiss
  },
  burst(x, y, willow) {
    if (!this.ac) return;
    const far = clamp(1 - y / H, 0, 1) * 0.6 + Math.abs(x / W - 0.5) * 0.4, t0 = this.ac.currentTime + 0.04 + far * 0.18, v = 1 - 0.5 * far, o = this.out(x);
    this.tone(95, 38, t0, 0.45, 0.7 * v, o);                                   // thump
    this.hit('lowpass', 1200, 160, t0, rnd(1.2, 2), 0.5 * v, o);               // rumble
    this.hit('highpass', 2500, 2500, t0, 0.12, 0.5 * v, o);                    // crack
    if (willow || Math.random() < 0.35) {                                      // crackle: many tiny pops
      const n = Math.round(rnd(26, 56)), st = t0 + (willow ? 1.4 : 0.8);
      for (let i = 0; i < n; i++) this.hit('highpass', 4000, 4000, st + Math.random() * 1.1, rnd(0.012, 0.032), rnd(0.05, 0.16) * v, o);
    }
  }
};
const SND_ON = 'M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z';
const SND_OFF = 'M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z';
function setSound(on) {
  if (on && !sfx.init()) on = false;
  sfx.on = on; if (on && sfx.ac.state === 'suspended') sfx.ac.resume();
  lsSet('droneSound', on ? '1' : '0'); $('snd-path').setAttribute('d', on ? SND_ON : SND_OFF);
}

/* =====================================================================
   MAIN LOOP, PHOTO LOADING, SAVE
   ===================================================================== */
let fw = new Fireworks(false), last = performance.now();
function renderFrame(c, t, f) {
  c.fillStyle = skyGrad; c.fillRect(0, 0, W, H);          // sky is repainted every frame (no trails)
  f.draw(c);                                              // fireworks behind the drones
  drawDrones(c, t);
  c.drawImage(skyCanvas, 0, 0, W, H);                     // skyline on top of everything
}
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  const t = ((now - start) / 1000) % LOOP;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  fw.step(dt, t);
  renderFrame(ctx, t, fw);
  requestAnimationFrame(frame);
}

function resize() {
  dpr = Math.min(window.devicePixelRatio || 1, 2); W = innerWidth; H = innerHeight;
  canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
  buildSky(); rebuild();
}
function rebuild() {
  buildShow();
  if (drones.length) drones.skinMix = skinCol({ r: A.avg[0], g: A.avg[1], b: A.avg[2] }, A.FACE_L);
}
function setPhoto(src) {
  const img = new Image();
  if (/^https?:/i.test(src)) img.crossOrigin = 'anonymous';
  img.onload = () => {
    try { A = analyzeImage(img); } catch (e) { console.error(e); A = null; alert('Sorry, that photo could not be read.'); }
    $('welcome').hidden = !!A; rebuild(); start = performance.now(); fw = new Fireworks(false);
  };
  img.onerror = () => { A = null; $('welcome').hidden = false; rebuild(); };
  img.src = src;
}
function loadFile(f) {
  if (!f || !/^image\//.test(f.type)) return;
  const r = new FileReader(); r.onload = () => setPhoto(r.result); r.readAsDataURL(f);
}

// Save: the complete drone view (held portrait, name, six fresh silent bursts, skyline)
function save() {
  const cv = document.createElement('canvas'); cv.width = canvas.width; cv.height = canvas.height;
  const c = cv.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0);
  const f = new Fireworks(true); f.auto = false;
  const cx = LY ? W / 2 : W / 2, cy = LY ? LY.top + LY.blockH / 2 : H * 0.4;
  const rx = LY ? Math.min(W * 0.46, LY.pw * 0.62 + 40) : W * 0.3, ry = LY ? Math.min(LY.blockH * 0.62, H * 0.42) : H * 0.25;
  for (let i = 0; i < 6; i++) { const a = i / 6 * 6.2832 + 0.5; f.burst(clamp(cx + Math.cos(a) * rx, 20, W - 20), clamp(cy + Math.sin(a) * ry, 20, H * 0.85), true); }
  for (let i = 0; i < 11; i++) f.step(0.05, 14);          // advance ~0.55 s so the bursts are open
  renderFrame(c, 14, f);
  cv.toBlob(b => { const a = document.createElement('a'); a.href = URL.createObjectURL(b);
    a.download = (cleanName(name).toLowerCase() || 'my') + '-drone-show.png'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); }, 'image/png');
}
function askName() {
  const v = prompt('Name to write in drones (leave empty for none):', name);
  if (v === null) return; name = v; lsSet('droneName', name); $('welcome-name').value = name; rebuild();
}
const replay = () => { start = performance.now(); fw = new Fireworks(false); };

// ---------- UI wiring ----------
$('btn-photo').onclick = () => $('file').click();
$('welcome-choose').onclick = () => $('file').click();
$('file').onchange = e => { loadFile(e.target.files[0]); e.target.value = ''; };
$('btn-name').onclick = askName; $('btn-replay').onclick = replay; $('btn-save').onclick = save;
$('btn-sound').onclick = () => setSound(!sfx.on);
$('welcome-name').value = name;
$('welcome-name').oninput = e => { name = e.target.value; lsSet('droneName', name); rebuild(); };
canvas.addEventListener('click', () => { start = performance.now() - 4800; });          // jump to the reveal
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); loadFile(e.dataTransfer.files[0]); });
addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT' || e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === 'u') $('file').click(); else if (k === 'n') askName(); else if (k === 'r') replay();
  else if (k === 's') save(); else if (k === 'm') setSound(!sfx.on);
});
// control bar fades out 2.8 s after the last movement
let barTimer; const bar = $('bar');
function wake() { bar.classList.remove('hide'); clearTimeout(barTimer); barTimer = setTimeout(() => bar.classList.add('hide'), 2800); }
['mousemove', 'pointerdown', 'touchstart', 'keydown'].forEach(ev => addEventListener(ev, wake, { passive: true }));
// browsers need a click before sound: resume the remembered choice on the first one
const wantSound = lsGet('droneSound') === '1';
$('snd-path').setAttribute('d', SND_OFF);
if (wantSound) {
  const first = e => {
    if (e.target.closest && e.target.closest('#btn-sound')) return;
    if (e.type === 'keydown' && e.key.toLowerCase() === 'm') return;
    removeEventListener('pointerdown', first); removeEventListener('keydown', first); setSound(true);
  };
  addEventListener('pointerdown', first); addEventListener('keydown', first);
}
let rz; addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(resize, 120); });

// ---------- go ----------
resize(); wake();
const src = qs.get('photo') || window.PHOTO_SRC;
if (src) setPhoto(src); else $('welcome').hidden = false;
requestAnimationFrame(frame);
})();
