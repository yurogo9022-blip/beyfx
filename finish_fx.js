// BeyFX 終結動畫（Spin／Over／Burst／Xtreme × 霓虹電競／街頭潮牌／格鬥衝擊／科技全息）
// 提案頁（artifact）和剪輯 App、輸出影片共用同一份程式：draw(ctx, 主題, 終結, 秒) 畫在 960×540 的邏輯座標上（背景透明）
(function () {
// ===================================================================== 共用
const W = 960, H = 540, TAU = Math.PI * 2;
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const seg = (t, a, b) => clamp((t - a) / (b - a));
const eOut = (x) => 1 - Math.pow(1 - x, 3);
const eIn = (x) => x * x * x;
const eExpo = (x) => (x >= 1 ? 1 : 1 - Math.pow(2, -10 * x));
const eBack = (x, s = 1.9) => 1 + (s + 1) * Math.pow(x - 1, 3) + s * Math.pow(x - 1, 2);
const lerp = (a, b, u) => a + (b - a) * u;
function rng(seed) { let s = (Math.floor(seed) * 2654435761) >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return (s % 100000) / 100000; }; }

const FIN = {
  spin:   { key: "spin",   word: "SPIN",   pts: 1, tier: 1, dur: 2.5, zh: "普通", sub: "陀螺轉停" },
  over:   { key: "over",   word: "OVER",   pts: 2, tier: 2, dur: 2.9, zh: "中階", sub: "被擊出場外" },
  burst:  { key: "burst",  word: "BURST",  pts: 2, tier: 2, dur: 2.9, zh: "中階", sub: "陀螺解體" },
  xtreme: { key: "xtreme", word: "XTREME", pts: 3, tier: 3, dur: 3.7, zh: "最強", sub: "被打進極限區" },
};
const ORDER = ["spin", "over", "burst", "xtreme"];

// 文字（逐字排，置中），回傳總寬
function spaced(ctx, str, x, y, sp, how = "fill") {
  const ch = [...str], ws = ch.map((c) => ctx.measureText(c).width);
  const total = ws.reduce((a, b) => a + b, 0) + sp * (ch.length - 1);
  let cx = x - total / 2;
  ctx.textAlign = "left";
  ch.forEach((c, i) => { how === "stroke" ? ctx.strokeText(c, cx, y) : ctx.fillText(c, cx, y); cx += ws[i] + sp; });
  return total;
}
function shakeAt(t, t0, amp, len, seed) {
  const u = (t - t0) / len; if (u < 0 || u > 1) return [0, 0];
  const r = rng(seed + Math.floor(t * 40)), k = amp * Math.pow(1 - u, 2);
  return [(r() * 2 - 1) * k, (r() * 2 - 1) * k];
}
function particles(ctx, t, t0, seed, n, cx, cy, spd, cols, size, life, grav = 0, shape = "dot", spread = TAU, dir = 0) {
  const k = t - t0; if (k < 0) return;
  const r = rng(seed);
  for (let i = 0; i < n; i++) {
    const a = dir + (r() - 0.5) * spread, v = spd * (0.3 + 0.7 * r()), s = size * (0.4 + 0.6 * r()), lf = life * (0.45 + 0.55 * r()), rot = r() * TAU;
    if (k > lf) continue;
    const u = k / lf, x = cx + Math.cos(a) * v * k, y = cy + Math.sin(a) * v * k + grav * k * k;
    ctx.globalAlpha = 1 - u; ctx.fillStyle = cols[i % cols.length];
    if (shape === "sq") { ctx.save(); ctx.translate(x, y); ctx.rotate(rot + k * 6); ctx.fillRect(-s / 2, -s / 2, s, s); ctx.restore(); }
    else if (shape === "tri") { ctx.save(); ctx.translate(x, y); ctx.rotate(rot + k * 8); ctx.beginPath(); ctx.moveTo(0, -s); ctx.lineTo(s * 0.8, s * 0.7); ctx.lineTo(-s * 0.7, s * 0.5); ctx.closePath(); ctx.fill(); ctx.restore(); }
    else { ctx.beginPath(); ctx.arc(x, y, s * (1 - u * 0.5), 0, TAU); ctx.fill(); }
  }
  ctx.globalAlpha = 1;
}
function boltPts(x0, y0, x1, y1, r, rough = 0.28, depth = 5) {
  let p = [[x0, y0], [x1, y1]], d = rough;
  for (let l = 0; l < depth; l++) {
    const np = [p[0]];
    for (let i = 0; i < p.length - 1; i++) {
      const a = p[i], b = p[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1, o = (r() * 2 - 1) * d * L;
      np.push([(a[0] + b[0]) / 2 - dy / L * o, (a[1] + b[1]) / 2 + dx / L * o]); np.push(b);
    }
    p = np; d *= 0.55;
  }
  return p;
}
function strokePts(ctx, p) { ctx.beginPath(); ctx.moveTo(p[0][0], p[0][1]); for (let i = 1; i < p.length; i++) ctx.lineTo(p[i][0], p[i][1]); ctx.stroke(); }
function bolt(ctx, p, col, w, alpha = 1) {
  ctx.save(); ctx.globalAlpha = alpha; ctx.lineJoin = "miter"; ctx.lineCap = "butt";
  ctx.shadowColor = col; ctx.shadowBlur = w * 7; ctx.strokeStyle = col; ctx.lineWidth = w * 2.6; strokePts(ctx, p);
  ctx.shadowBlur = 0; ctx.strokeStyle = "#fff"; ctx.lineWidth = w; strokePts(ctx, p);
  ctx.restore();
}
function radialLines(ctx, t, seed, cx, cy, n, rIn, rOut, col, alpha, w) {
  const r = rng(seed + Math.floor(t * 24));
  ctx.save(); ctx.globalAlpha = alpha; ctx.fillStyle = col;
  for (let i = 0; i < n; i++) {
    const a = r() * TAU, ri = rIn * (0.75 + 0.5 * r()), ro = rOut * (0.8 + 0.4 * r()), ww = w * (0.3 + r()) * 0.012;
    ctx.beginPath(); ctx.moveTo(cx + Math.cos(a) * ri, cy + Math.sin(a) * ri);
    ctx.lineTo(cx + Math.cos(a + ww) * ro, cy + Math.sin(a + ww) * ro); ctx.lineTo(cx + Math.cos(a - ww) * ro, cy + Math.sin(a - ww) * ro); ctx.closePath(); ctx.fill();
  }
  ctx.restore();
}
function ring(ctx, cx, cy, rad, w, col, alpha) { if (alpha <= 0) return; ctx.save(); ctx.globalAlpha = alpha; ctx.strokeStyle = col; ctx.lineWidth = w; ctx.shadowColor = col; ctx.shadowBlur = w * 2; ctx.beginPath(); ctx.arc(cx, cy, rad, 0, TAU); ctx.stroke(); ctx.restore(); }
function fadeOut(f, t) { return 1 - eIn(seg(t, f.dur - 0.4, f.dur)); }

// ===================================================================== A 霓虹電競
const NEON = { spin: "#3ef0ff", over: "#ffae2b", burst: "#ff3fd2", xtreme: "#ffd84a" };
function neonFlick(t, seed, until = 0.45) {
  if (t > until) return 0.93 + 0.07 * Math.sin(t * 57);
  const r = rng(seed + Math.floor(t * 30)); return r() < 0.58 ? 1 : 0.12;
}
function neonText(ctx, str, x, y, size, col, sp, a = 1, font = "900") {
  ctx.font = `${font} ${size}px Orbitron, sans-serif`; ctx.textBaseline = "middle"; ctx.lineJoin = "round";
  ctx.save(); ctx.globalAlpha *= a;
  ctx.shadowColor = col; ctx.shadowBlur = size * 0.42; ctx.strokeStyle = col; ctx.lineWidth = size * 0.075; spaced(ctx, str, x, y, sp, "stroke");
  ctx.shadowBlur = size * 0.12; ctx.strokeStyle = "#ffffff"; ctx.lineWidth = size * 0.024; spaced(ctx, str, x, y, sp, "stroke");
  ctx.restore();
}
function themeNeon(ctx, f, t) {
  const c = NEON[f.key], cx = W / 2, cy = H / 2 - 10, A = fadeOut(f, t);
  ctx.save(); ctx.globalAlpha = A;
  if (f.key === "xtreme") { const s = shakeAt(t, 0.4, 16, 0.6, 3); ctx.translate(s[0], s[1]); }
  const fl = neonFlick(t, f.pts * 17);

  if (f.key === "spin") {          // 霓虹圓環轉一轉慢慢停下（陀螺轉停）
    const ang = 7 * (1 - Math.exp(-1.5 * t)), shown = eOut(seg(t, 0, 0.7)), n = 30;
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(ang); ctx.strokeStyle = c; ctx.shadowColor = c; ctx.shadowBlur = 16; ctx.lineCap = "round";
    for (let i = 0; i < n * shown; i++) { const a0 = i / n * TAU; ctx.globalAlpha = A * (i % 5 === 0 ? 1 : 0.4); ctx.lineWidth = i % 5 === 0 ? 7 : 4; ctx.beginPath(); ctx.arc(0, 0, 210, a0, a0 + TAU / n * 0.5); ctx.stroke(); }
    ctx.restore();
  }
  if (f.key === "over") {          // 箭頭往右衝出畫面
    ctx.save(); ctx.strokeStyle = c; ctx.shadowColor = c; ctx.shadowBlur = 14; ctx.lineWidth = 7; ctx.lineJoin = "miter";
    for (let i = 0; i < 9; i++) {
      const x = ((t * 1100 + i * 140) % 1400) - 220, a = seg(t, 0.15, 0.4) * (0.25 + 0.75 * (i % 3 === 0));
      ctx.globalAlpha = A * a; ctx.beginPath(); ctx.moveTo(x, cy - 150); ctx.lineTo(x + 46, cy - 118); ctx.lineTo(x, cy - 86); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x - 60, cy + 120); ctx.lineTo(x - 14, cy + 152); ctx.lineTo(x - 60, cy + 184); ctx.stroke();
    }
    ctx.restore();
  }
  if (f.key === "burst") particles(ctx, t, 0.16, 9, 70, cx, cy, 620, [c, "#ffffff", "#8a5cff"], 16, 1.1, 120, "sq");
  if (f.key === "xtreme") {
    // 沿加速軌道竄過的閃電 → 衝擊
    const head = eOut(seg(t, 0, 0.36)), r = rng(Math.floor(t * 15) + 5), R = 300;
    if (t < 0.6) {
      const pts = []; for (let k = 0; k <= 24 * head; k++) { const a = Math.PI * (1.08 + 0.84 * (k / 24)); pts.push([cx + Math.cos(a) * R * 1.35, cy + 40 + Math.sin(a) * R * 0.78]); }
      if (pts.length > 1) { const p = []; for (let k = 0; k < pts.length - 1; k++) p.push(...boltPts(pts[k][0], pts[k][1], pts[k + 1][0], pts[k + 1][1], r, 0.35, 2).slice(0, -1)); p.push(pts[pts.length - 1]); bolt(ctx, p, "#8fd3ff", 3, 1 - seg(t, 0.4, 0.6)); }
    }
    const fl2 = 1 - seg(t, 0.38, 0.62);
    if (fl2 > 0 && t > 0.38) { ctx.save(); const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, 520); g.addColorStop(0, `rgba(255,255,255,${0.95 * fl2})`); g.addColorStop(0.5, `rgba(255,220,120,${0.4 * fl2})`); g.addColorStop(1, "rgba(255,80,40,0)"); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); ctx.restore(); }
    if (t > 0.38) {
      for (let k = 0; k < 7; k++) { const rr = rng(k * 31 + Math.floor(t * 14)), a = k / 7 * TAU + rr() * 0.4; bolt(ctx, boltPts(cx, cy, cx + Math.cos(a) * 470, cy + Math.sin(a) * 300, rr, 0.3, 5), "#ff5b3b", 2, (1 - seg(t, 0.4, 1.3)) * 0.9); }
      const s = eBack(seg(t, 0.38, 0.75));          // 背後的大 X
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(-0.08 + t * 0.03); ctx.scale(s, s); ctx.strokeStyle = "#ff3b3b"; ctx.shadowColor = "#ff3b3b"; ctx.shadowBlur = 40; ctx.lineWidth = 30; ctx.globalAlpha = A * 0.55; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(-200, -190); ctx.lineTo(200, 190); ctx.moveTo(200, -190); ctx.lineTo(-200, 190); ctx.stroke(); ctx.restore();
      ring(ctx, cx, cy, 80 + 700 * eOut(seg(t, 0.38, 1.1)), 10, "#ffd84a", 1 - seg(t, 0.38, 1.1));
      particles(ctx, t, 0.4, 21, 60, cx, cy + 40, 260, ["#ffd84a", "#ff7a3b", "#ffffff"], 6, 2.6, -40);
    }
  }

  // 主文字
  let ox = 0;
  if (f.key === "over") ox = -(1 - eExpo(seg(t, 0.05, 0.5))) * 760;
  const vis = f.key === "xtreme" ? (t > 0.38 ? 1 : 0) : 1;
  const big = f.key === "xtreme" ? 128 : 136;
  if (vis) {
    const drawMain = (dx, a) => {
      neonText(ctx, f.word, cx + dx, cy - 40, big, c, 10, a * fl);
      neonText(ctx, "FINISH", cx + dx, cy + 72, 62, f.key === "xtreme" ? "#ff5b3b" : "#ffffff", 26, a * fl, "700");
    };
    if (f.key === "over") for (let k = 4; k >= 1; k--) { const ox2 = -(1 - eExpo(seg(t - k * 0.03, 0.05, 0.5))) * 760; drawMain(ox2, 0.18 / k); }
    if (f.key === "burst" && t < 0.85) {          // 故障切片
      const r = rng(Math.floor(t * 24) + 77);
      for (let s = 0; s < 7; s++) { const y0 = cy - 120 + s * 40; ctx.save(); ctx.beginPath(); ctx.rect(0, y0, W, 40); ctx.clip(); const dx = (r() * 2 - 1) * 46 * (1 - seg(t, 0.4, 0.85)); drawMain(dx, 1); ctx.restore(); }
      ctx.save(); ctx.globalCompositeOperation = "lighter"; ctx.globalAlpha = A * 0.5 * (1 - seg(t, 0.3, 0.85)); neonText(ctx, f.word, cx - 8, cy - 40, big, "#ff2a2a", 10); neonText(ctx, f.word, cx + 8, cy - 40, big, "#2affff", 10); ctx.restore();
    } else drawMain(ox, 1);
    // 分數
    const pa = seg(t, f.key === "xtreme" ? 0.8 : 0.5, f.key === "xtreme" ? 1.0 : 0.7);
    if (pa > 0) { ctx.save(); ctx.globalAlpha = A * pa; ctx.font = "700 30px Orbitron, sans-serif"; ctx.textBaseline = "middle"; ctx.fillStyle = c; ctx.shadowColor = c; ctx.shadowBlur = 12; spaced(ctx, `+${f.pts} PT${f.pts > 1 ? "S" : ""}`, cx + ox, cy + 150, 8); ctx.restore(); }
  }
  ctx.restore();
}

// ===================================================================== B 街頭潮牌
const STREET = {
  spin:   { band: "#3ef0ff", c: "#00b6d6", ink: "#0b0d12" },
  over:   { band: "#ff8a1f", c: "#ff5a1f", ink: "#0b0d12" },
  burst:  { band: "#ff3f9e", c: "#c1137a", ink: "#0b0d12" },
  xtreme: { band: "#ff2e2e", c: "#ffd24a", ink: "#0b0d12" },
};
function stickerText(ctx, str, x, y, size, P, s, gold, t) {
  ctx.save(); ctx.translate(x, y); ctx.scale(s, s); ctx.transform(1, 0, -0.2, 1, 0, 0);
  ctx.font = `${size}px Anton, Impact, sans-serif`; ctx.textBaseline = "middle"; ctx.lineJoin = "round";
  ctx.fillStyle = P.ink; spaced(ctx, str, 12, 12, 4);
  ctx.fillStyle = P.c; spaced(ctx, str, 6, 6, 4);
  ctx.lineWidth = size * 0.08; ctx.strokeStyle = P.ink; spaced(ctx, str, 0, 0, 4, "stroke");
  if (gold) { const g = ctx.createLinearGradient(-300, -size / 2, 300, size / 2); const sh = ((t * 0.9) % 1.4) - 0.2; g.addColorStop(0, "#ffb21a"); g.addColorStop(clamp(sh - 0.08), "#ffe27a"); g.addColorStop(clamp(sh), "#ffffff"); g.addColorStop(clamp(sh + 0.08), "#ffe27a"); g.addColorStop(1, "#d98a00"); ctx.fillStyle = g; }
  else ctx.fillStyle = "#ffffff";
  spaced(ctx, str, 0, 0, 4);
  ctx.restore();
}
function star4(ctx, x, y, r, col, rot) { ctx.save(); ctx.translate(x, y); ctx.rotate(rot); ctx.fillStyle = col; ctx.beginPath(); for (let i = 0; i < 8; i++) { const a = i / 8 * TAU, rr = i % 2 ? r * 0.28 : r; ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); } ctx.closePath(); ctx.fill(); ctx.restore(); }
function themeStreet(ctx, f, t) {
  const P = STREET[f.key], cx = W / 2, cy = H / 2, A = fadeOut(f, t);
  ctx.save(); ctx.globalAlpha = A;
  if (f.key === "xtreme") { const s = shakeAt(t, 0.32, 12, 0.45, 8); ctx.translate(s[0], s[1]); }
  if (f.key === "xtreme" && t > 0.25) {          // 旋轉放射光
    const a = eOut(seg(t, 0.25, 0.6)); ctx.save(); ctx.translate(cx, cy); ctx.rotate(t * 0.5); ctx.globalAlpha = A * 0.5 * a;
    for (let i = 0; i < 18; i++) { ctx.fillStyle = i % 2 ? "#ffd24a" : "#ff2e2e"; ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, 640 * a, i / 18 * TAU, (i + 0.5) / 18 * TAU); ctx.closePath(); ctx.fill(); }
    ctx.restore();
  }
  // 色帶（從右邊滑進來）
  const bands = f.key === "xtreme" ? [[-0.12, P.band, 0], [0.1, "#0b0d12", 0.08]] : [[-0.07, P.band, 0]];
  for (const [rot, col, delay] of bands) {
    const u = eExpo(seg(t, delay, 0.32 + delay));
    ctx.save(); ctx.translate(cx + (1 - u) * W * 1.3, cy); ctx.rotate(rot);
    ctx.fillStyle = col; ctx.beginPath(); ctx.rect(-W, -78, W * 2, 156); ctx.fill();
    ctx.clip();
    if (f.key === "over") { ctx.fillStyle = "#0b0d12"; for (let x = -W; x < W; x += 56) { ctx.beginPath(); ctx.moveTo(x + t * 120, -78); ctx.lineTo(x + 26 + t * 120, -78); ctx.lineTo(x - 30 + t * 120, 78); ctx.lineTo(x - 56 + t * 120, 78); ctx.closePath(); ctx.globalAlpha = A * 0.35; ctx.fill(); } }
    if (f.key === "burst" || f.key === "spin") { ctx.fillStyle = "#0b0d12"; ctx.globalAlpha = A * 0.18; for (let y = -70; y < 80; y += 14) for (let x = -W; x < W; x += 14) { const rr = 2 + 3 * (0.5 + 0.5 * Math.sin(x * 0.01 + y * 0.03)); ctx.beginPath(); ctx.arc(x + (y / 14 % 2) * 7, y, rr, 0, TAU); ctx.fill(); } }
    ctx.restore();
  }
  if (f.key === "burst") {          // 噴漆爆點
    const r = rng(41);
    for (let i = 0; i < 16; i++) { const a = r() * TAU, d = 150 + r() * 260, s = eBack(seg(t, 0.2 + i * 0.02, 0.45 + i * 0.02)), rad = (14 + r() * 30) * s; ctx.save(); ctx.globalAlpha = A * 0.9; ctx.fillStyle = i % 3 ? "#ff3f9e" : "#ffffff"; ctx.beginPath(); ctx.arc(cx + Math.cos(a) * d, cy + Math.sin(a) * d * 0.62, rad, 0, TAU); ctx.fill(); ctx.restore(); }
  }
  if (f.key === "over") {          // 大箭頭衝出去
    const u = seg(t, 0.1, 0.65);
    if (u > 0 && u < 1) { ctx.save(); ctx.globalAlpha = A * (1 - u); ctx.fillStyle = "#ffffff"; for (let k = 0; k < 3; k++) { const x = lerp(-300, W + 300, eOut(u)) - k * 110; ctx.beginPath(); ctx.moveTo(x, cy - 150); ctx.lineTo(x + 90, cy); ctx.lineTo(x, cy + 150); ctx.lineTo(x - 40, cy + 150); ctx.lineTo(x + 50, cy); ctx.lineTo(x - 40, cy - 150); ctx.closePath(); ctx.fill(); } ctx.restore(); }
  }
  // 文字貼紙（字一個詞一個詞彈出來）
  const s1 = eBack(seg(t, 0.18, 0.42)), s2 = eBack(seg(t, 0.3, 0.54));
  if (s1 > 0) stickerText(ctx, f.word, cx - 30, cy - 40, f.key === "xtreme" ? 158 : 168, P, s1, f.key === "xtreme", t);
  if (s2 > 0) stickerText(ctx, "FINISH", cx + 70, cy + 92, 92, P, s2, false, t);
  // 小星星
  const r = rng(f.pts * 13 + f.word.length);
  for (let i = 0; i < (f.tier === 3 ? 9 : 5); i++) { const x = 140 + r() * 680, y = 70 + r() * 400, s = eBack(seg(t, 0.4 + i * 0.05, 0.6 + i * 0.05)) * (1 - seg(t, 1.4 + i * 0.05, 1.8)); if (s > 0) star4(ctx, x, y, 22 * s, i % 2 ? "#ffffff" : P.band, t * 2 + i); }
  // 分數貼紙
  const sb = eBack(seg(t, 0.55, 0.8));
  if (sb > 0) {
    ctx.save(); ctx.translate(cx + 300, cy - 120); ctx.rotate(0.22 - (f.key === "spin" ? 0 : 0)); ctx.scale(sb, sb);
    ctx.fillStyle = "#0b0d12"; ctx.beginPath(); ctx.arc(6, 6, 64, 0, TAU); ctx.fill();
    ctx.fillStyle = f.tier === 3 ? "#ff2e2e" : "#ffffff"; ctx.beginPath(); ctx.arc(0, 0, 64, 0, TAU); ctx.fill();
    ctx.setLineDash([10, 8]); ctx.lineDashOffset = -t * 40; ctx.strokeStyle = "#0b0d12"; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(0, 0, 52, 0, TAU); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = f.tier === 3 ? "#ffffff" : "#0b0d12"; ctx.textBaseline = "middle"; ctx.textAlign = "center"; ctx.font = "56px Anton, Impact, sans-serif"; ctx.fillText("+" + f.pts, 0, -8); ctx.font = "20px Anton, Impact, sans-serif"; ctx.fillText(f.pts > 1 ? "POINTS" : "POINT", 0, 32);
    ctx.restore();
  }
  if (f.key === "xtreme" && t > 0.3) {          // 白色塗鴉閃電
    const r2 = rng(Math.floor(t * 10) + 3);
    for (const [x0, y0, x1, y1] of [[120, 90, 250, 190], [840, 420, 720, 330], [830, 80, 720, 170]]) { ctx.save(); ctx.globalAlpha = A * (1 - seg(t, 1.6, 2.2)); ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 7; ctx.lineJoin = "miter"; strokePts(ctx, boltPts(x0, y0, x1, y1, r2, 0.3, 2)); ctx.restore(); }
  }
  ctx.restore();
}

// ===================================================================== C 格鬥衝擊
const KO = {
  spin:   ["#ffffff", "#7fe9ff", "#1a8fd6"],
  over:   ["#fff6d8", "#ffb12e", "#e2511b"],
  burst:  ["#ffe6fb", "#ff5bd6", "#8a2be2"],
  xtreme: ["#fffbe0", "#ffd24a", "#ff2a1a"],
};
function slamScale(t, ti) { if (t < ti - 0.2) return 0; if (t < ti) return lerp(3.4, 1, eIn(seg(t, ti - 0.2, ti))); const k = t - ti; return 1 + 0.08 * Math.exp(-k * 9) * Math.cos(k * 38); }
function koText(ctx, str, x, y, size, cols, s, a = 1) {
  if (s <= 0) return;
  ctx.save(); ctx.translate(x, y); ctx.scale(s, s); ctx.globalAlpha *= a * clamp((3.4 - s) / 1.2 + 0.25);
  ctx.font = `${size}px "Black Ops One", Impact, sans-serif`; ctx.textBaseline = "middle"; ctx.lineJoin = "round";
  ctx.fillStyle = "rgba(0,0,0,.55)"; spaced(ctx, str, 8, 10, 6);
  ctx.lineWidth = size * 0.16; ctx.strokeStyle = "#0b0d12"; spaced(ctx, str, 0, 0, 6, "stroke");
  ctx.lineWidth = size * 0.05; ctx.strokeStyle = cols[2]; spaced(ctx, str, 0, 0, 6, "stroke");
  const g = ctx.createLinearGradient(0, -size / 2, 0, size / 2); g.addColorStop(0, cols[0]); g.addColorStop(0.5, cols[1]); g.addColorStop(1, cols[2]); ctx.fillStyle = g; spaced(ctx, str, 0, 0, 6);
  ctx.restore();
}
function impactFX(ctx, t, ti, cx, cy, cols, power, seed) {
  const k = t - ti; if (k < 0) return;
  const fl = 1 - seg(k, 0, 0.18);
  if (fl > 0) { const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, 480 * power); g.addColorStop(0, `rgba(255,255,255,${0.9 * fl})`); g.addColorStop(1, "rgba(255,255,255,0)"); ctx.save(); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); ctx.restore(); }
  radialLines(ctx, t, seed, cx, cy, Math.round(26 * power), 150, 620, cols[1], 0.75 * (1 - seg(k, 0.05, 0.6)), 4 * power);
  ring(ctx, cx, cy, 60 + 520 * power * eOut(seg(k, 0, 0.55)), 14 * power, cols[1], 1 - seg(k, 0, 0.55));
  particles(ctx, t, ti, seed, Math.round(34 * power), cx, cy, 700 * power, [cols[1], "#ffffff", cols[2]], 10, 0.9, 500, "sq");
}
let _koOff = null;
function koOff() { if (!_koOff) { _koOff = document.createElement("canvas"); _koOff.width = 1920; _koOff.height = 1080; } return _koOff; }
// 裂痕：撞擊點放射出鋸齒主裂縫（會分岔），再用三圈不規則環狀裂縫把主裂縫連起來（玻璃／面板碎裂的蜘蛛網樣子）
function nearR(pts, R) { for (const p of pts) if (Math.hypot(p[0], p[1] / 0.82) >= R) return p; return null; }
function crackNet() {
  if (crackNet.cache) return crackNet.cache;
  const r = rng(4242), rays = [], N = 11;
  for (let i = 0; i < N; i++) {
    const a0 = i / N * TAU + (r() - 0.5) * 0.35, len = 240 + r() * 260, pts = [[0, 0, 0]];
    let a = a0, x = 0, y = 0, d = 0;
    while (d < len) { const st = 9 + r() * 16; a += (r() - 0.5) * 0.5; a = a0 + clamp(a - a0, -0.35, 0.35); x += Math.cos(a) * st; y += Math.sin(a) * st * 0.82; d += st; pts.push([x, y, d]); }
    const br = [];
    for (let k = 3; k < pts.length - 3; k++) if (r() < 0.16) {          // 分岔
      const ba = a0 + (r() < 0.5 ? -1 : 1) * (0.45 + r() * 0.5), bl = 40 + r() * 90;
      let bx = pts[k][0], by = pts[k][1], bd = 0; const bp = [[bx, by, pts[k][2]]];
      while (bd < bl) { const st = 7 + r() * 10; bx += Math.cos(ba + (r() - 0.5) * 0.6) * st; by += Math.sin(ba + (r() - 0.5) * 0.6) * st * 0.82; bd += st; bp.push([bx, by, pts[k][2] + bd]); }
      br.push(bp);
    }
    rays.push({ pts, br });
  }
  const rings = [];
  for (const R of [46, 105, 175]) {          // 環狀裂縫：相鄰兩條主裂縫在半徑 R 附近的點，用歪斜的短線連起來
    for (let i = 0; i < N; i++) {
      if (r() < 0.3) continue;
      const pa = nearR(rays[i].pts, R * (0.85 + r() * 0.3)), pb = nearR(rays[(i + 1) % N].pts, R * (0.85 + r() * 0.3));
      if (!pa || !pb) continue;
      const mx = (pa[0] + pb[0]) / 2 * (1.06 + r() * 0.12), my = (pa[1] + pb[1]) / 2 * (1.06 + r() * 0.12);
      rings.push({ p: [pa, [mx + (r() - 0.5) * 8, my + (r() - 0.5) * 8], pb], d: Math.max(pa[2], pb[2]) });
    }
  }
  return (crackNet.cache = { rays, rings });
}
function crackStroke(c, pts, upto) {
  const q = pts.filter((p) => p[2] === undefined || p[2] <= upto); if (q.length < 2) return;
  c.beginPath(); c.moveTo(q[0][0], q[0][1]); for (let i = 1; i < q.length; i++) c.lineTo(q[i][0], q[i][1]); c.stroke();
}
function drawCracks(c, k, x, y) {
  const net = crackNet(), grow = 520 * eOut(seg(k, 0, 0.16));          // 裂縫在 0.16 秒內從撞擊點爆開
  c.save(); c.translate(x, y); c.lineJoin = "miter"; c.lineCap = "round";
  const pass = (col, w, dx, dy) => {
    c.strokeStyle = col; c.lineWidth = w; c.save(); c.translate(dx, dy);
    for (const ray of net.rays) { crackStroke(c, ray.pts, grow); for (const b of ray.br) crackStroke(c, b, grow * 0.9); }
    for (const rg of net.rings) if (rg.d < grow * 0.85) crackStroke(c, rg.p.map((p) => [p[0], p[1]]), 1e9);
    c.restore();
  };
  pass("rgba(255,255,255,0.7)", 2, 1.6, 1.6);           // 裂縫下緣的反光
  pass("rgba(8,8,12,0.5)", 6, 0, 0);                    // 裂縫邊緣的陰影
  pass("rgba(8,8,12,0.95)", 2.6, 0, 0);                 // 裂縫本體（深色）
  const g = c.createRadialGradient(0, 0, 0, 0, 0, 70); g.addColorStop(0, "rgba(255,255,255,0.9)"); g.addColorStop(1, "rgba(255,255,255,0)");          // 撞擊點的粉碎白點
  c.fillStyle = g; c.globalAlpha = 0.9 * (1 - seg(k, 0.1, 0.5)) + 0.25; c.beginPath(); c.arc(0, 0, 70, 0, TAU); c.fill();
  c.restore();
}
function themeKO(ctx, f, t) {
  const C = KO[f.key], cx = W / 2, cy = H / 2, A = fadeOut(f, t), X = f.key === "xtreme";
  ctx.save(); ctx.globalAlpha = A;
  const t1 = 0.22, t2 = X ? 0.58 : 0.22;
  const sh1 = shakeAt(t, t1, f.tier * 9, 0.4, 5), sh2 = X ? shakeAt(t, t2, 26, 0.6, 6) : [0, 0];
  ctx.translate(sh1[0] + sh2[0], sh1[1] + sh2[1]);
  if (X && t > t1) { const g = ctx.createRadialGradient(cx, cy, 120, cx, cy, 620); g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, `rgba(40,0,0,${0.55 * seg(t, t1, t1 + 0.3)})`); ctx.fillStyle = g; ctx.fillRect(-40, -40, W + 80, H + 80); }
  if (f.key === "over" && t > t1) {          // 水平速度線
    const r = rng(Math.floor(t * 24) + 9); ctx.save(); ctx.globalAlpha = A * 0.7 * (1 - seg(t, t1 + 0.2, t1 + 0.9)); ctx.fillStyle = C[1];
    for (let i = 0; i < 22; i++) { const y = r() * H, x = r() * W - 200, w = 160 + r() * 360; ctx.fillRect(x, y, w, 2 + r() * 5); } ctx.restore();
  }
  impactFX(ctx, t, t1, cx, cy - 30, C, f.tier === 1 ? 0.75 : 1, 13);
  if (X) {
    impactFX(ctx, t, t2, cx, cy + 70, C, 1.35, 29);
    if (t > t2) for (let k = 0; k < 6; k++) { const rr = rng(k * 13 + Math.floor(t * 16)), a = -Math.PI / 2 + (k - 2.5) * 0.55; bolt(ctx, boltPts(cx, cy, cx + Math.cos(a) * 520, cy + Math.sin(a) * 420, rr, 0.3, 5), "#ff4a1a", 2.4, 0.9 * (1 - seg(t, t2 + 0.2, t2 + 0.9))); }
    particles(ctx, t, t2, 55, 70, cx, cy + 120, 200, ["#ffd24a", "#ff6a1a", "#ffffff"], 5, 3, -60);
  }
  const ox = f.key === "over" ? -(1 - eExpo(seg(t, t1 - 0.2, t1))) * 300 : 0;
  if (f.key === "burst") {          // 字先畫到離屏畫布，再把裂痕「只」刻在字上
    const off = koOff(), o = off.getContext("2d");
    o.setTransform(1, 0, 0, 1, 0, 0); o.clearRect(0, 0, off.width, off.height); o.setTransform(off.width / W, 0, 0, off.height / H, 0, 0);
    koText(o, f.word, cx, cy - 34, 160, C, slamScale(t, t1));
    koText(o, "FINISH", cx, cy + 86, 92, C, slamScale(t, t1 + 0.12));
    if (t > t1) { o.globalCompositeOperation = "source-atop"; drawCracks(o, t - t1, cx + 36, cy - 30); o.globalCompositeOperation = "source-over"; }
    ctx.save(); ctx.globalAlpha = A; ctx.drawImage(off, 0, 0, W, H); ctx.restore();
  } else if (X) {
    koText(ctx, "XTREME", cx, cy - 46, 150, C, slamScale(t, t1));
    koText(ctx, "FINISH", cx, cy + 82, 104, C, slamScale(t, t2));
  } else {
    koText(ctx, f.word, cx + ox, cy - 34, f.key === "burst" ? 160 : 168, C, slamScale(t, t1));
    koText(ctx, "FINISH", cx + ox, cy + 86, 92, C, slamScale(t, t1 + 0.12));
  }
  if (f.key === "burst" && t > t1) {          // 裂開時從裂痕中心噴出的小碎塊
    particles(ctx, t, t1 + 0.02, 88, 34, cx + 36, cy - 30, 560, [C[1], "#ffffff", "#0b0d12"], 14, 1.1, 520, "tri");
  }
  // 分數
  const pa = eBack(seg(t, X ? 0.95 : 0.6, X ? 1.15 : 0.8));
  if (pa > 0) { ctx.save(); ctx.translate(cx, cy + 172); ctx.scale(pa, pa); ctx.font = `34px "Black Ops One", Impact, sans-serif`; ctx.textBaseline = "middle"; ctx.lineWidth = 8; ctx.strokeStyle = "#0b0d12"; spaced(ctx, `+${f.pts} POINT${f.pts > 1 ? "S" : ""}`, 0, 0, 6, "stroke"); ctx.fillStyle = C[1]; spaced(ctx, `+${f.pts} POINT${f.pts > 1 ? "S" : ""}`, 0, 0, 6); ctx.restore(); }
  ctx.restore();
}

// ===================================================================== D 科技全息
const HUD = { spin: "#3ef0ff", over: "#ffb12e", burst: "#b48cff", xtreme: "#ff3b3b" };
const GLYPH = "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789#%&<>/";
function hudDecode(str, t, t0, step, seed) {
  return [...str].map((ch, i) => { if (t >= t0 + i * step) return ch; if (t < t0 + i * step - 0.35) return " "; const r = rng(seed + i * 7 + Math.floor(t * 22)); return GLYPH[Math.floor(r() * GLYPH.length)]; }).join("");
}
function themeHUD(ctx, f, t) {
  const c = HUD[f.key], X = f.key === "xtreme", cx = W / 2, cy = H / 2, A = fadeOut(f, t), bw = 640, bh = 250;
  ctx.save(); ctx.globalAlpha = A;
  if (X) { const s = shakeAt(t, 0.5, 6, 0.4, 2); ctx.translate(s[0], s[1]); }
  const x0 = cx - bw / 2, y0 = cy - bh / 2;
  // 底板
  ctx.save(); ctx.globalAlpha = A * 0.55 * eOut(seg(t, 0.1, 0.4)); ctx.fillStyle = "#05070b"; ctx.fillRect(x0, y0, bw, bh); ctx.restore();
  // 四角框（畫出來）
  const L = 70 * eOut(seg(t, 0, 0.3));
  ctx.save(); ctx.strokeStyle = c; ctx.lineWidth = 4; ctx.shadowColor = c; ctx.shadowBlur = 10;
  for (const [x, y, sx, sy] of [[x0, y0, 1, 1], [x0 + bw, y0, -1, 1], [x0, y0 + bh, 1, -1], [x0 + bw, y0 + bh, -1, -1]]) { ctx.beginPath(); ctx.moveTo(x + sx * L, y); ctx.lineTo(x, y); ctx.lineTo(x, y + sy * L); ctx.stroke(); }
  ctx.globalAlpha = A * 0.35; ctx.lineWidth = 1; ctx.strokeRect(x0 + 10, y0 + 10, (bw - 20) * eOut(seg(t, 0.1, 0.5)), bh - 20);
  ctx.restore();
  // 掃描線
  const sl = seg(t, 0.12, 0.55); if (sl > 0 && sl < 1) { ctx.save(); ctx.fillStyle = c; ctx.globalAlpha = A * 0.8; ctx.shadowColor = c; ctx.shadowBlur = 18; ctx.fillRect(x0, y0 + bh * sl, bw, 3); ctx.restore(); }
  // 標籤
  ctx.save(); ctx.fillStyle = c; ctx.textBaseline = "middle"; ctx.font = "700 18px Rajdhani, sans-serif"; ctx.globalAlpha = A * seg(t, 0.2, 0.35);
  ctx.textAlign = "left"; ctx.fillText(hudDecode(`// FINISH TYPE  0${ORDER.indexOf(f.key) + 1}`, t, 0.2, 0.012, 3), x0 + 20, y0 + 26);
  ctx.textAlign = "right"; ctx.fillText(hudDecode({ spin: "SPIN STOPPED", over: "OUT OF BOUNDS", burst: "PARTS SEPARATED", xtreme: "XTREME ZONE" }[f.key], t, 0.3, 0.015, 9), x0 + bw - 20, y0 + 26);
  ctx.restore();
  // 各終結方式的大圖示：放在英文字後方（半透明，當背景）
  {
    const ga = eOut(seg(t, 0.2, 0.6));
    ctx.save(); ctx.translate(cx, cy + 4); ctx.globalAlpha = A * ga * 0.42; ctx.strokeStyle = c; ctx.fillStyle = c; ctx.shadowColor = c; ctx.shadowBlur = 14; ctx.lineWidth = 5;
    if (f.key === "spin") {          // 轉速錶：一圈刻度＋轉速弧慢慢歸零
      const v = Math.exp(-1.8 * t);
      for (let i = 0; i < 48; i++) { const a = i / 48 * TAU; ctx.lineWidth = i % 4 ? 2 : 4; ctx.beginPath(); ctx.moveTo(Math.cos(a) * 178, Math.sin(a) * 178); ctx.lineTo(Math.cos(a) * (i % 4 ? 188 : 198), Math.sin(a) * (i % 4 ? 188 : 198)); ctx.stroke(); }
      ctx.globalAlpha = A * ga * 0.5; ctx.lineWidth = 12; ctx.beginPath(); ctx.arc(0, 0, 165, -Math.PI / 2, -Math.PI / 2 + TAU * v); ctx.stroke();
      ctx.save(); ctx.rotate(-Math.PI / 2 + TAU * v); ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(150, 0); ctx.stroke(); ctx.restore();
      ctx.globalAlpha = A * ga * 0.85; ctx.font = "700 22px Rajdhani, sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText("RPM " + String(Math.round(9000 * v)).padStart(4, "0"), 0, 214);
    }
    if (f.key === "over") {          // 場地邊界＋陀螺衝出界外的軌跡
      ctx.globalAlpha = A * ga * 0.3; ctx.beginPath(); ctx.ellipse(0, 0, 230, 150, 0, 0, TAU); ctx.stroke();
      ctx.setLineDash([10, 10]); ctx.beginPath(); ctx.ellipse(0, 0, 200, 128, 0, 0, TAU); ctx.stroke(); ctx.setLineDash([]);
      const u = eOut(seg(t, 0.4, 1.1)), px = -120 + u * 470, py = 40 - u * 190;
      ctx.globalAlpha = A * ga * 0.55; ctx.setLineDash([14, 10]); ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(-120, 40); ctx.lineTo(px, py); ctx.stroke(); ctx.setLineDash([]);
      ctx.beginPath(); ctx.arc(px, py, 20, 0, TAU); ctx.fill();
      const ang = Math.atan2(-190, 470); ctx.save(); ctx.translate(px, py); ctx.rotate(ang); ctx.beginPath(); ctx.moveTo(44, 0); ctx.lineTo(22, -14); ctx.lineTo(22, 14); ctx.closePath(); ctx.fill(); ctx.restore();
    }
    if (f.key === "burst") {          // 六角零件往外散開
      const r = rng(5);
      for (let i = 0; i < 9; i++) { const a = i / 9 * TAU + r() * 0.3, d = 30 + eOut(seg(t, 0.45, 1.3)) * (150 + r() * 110); ctx.save(); ctx.translate(Math.cos(a) * d * 1.2, Math.sin(a) * d * 0.75); ctx.rotate(t * (i % 2 ? 1.6 : -1.6) + i); ctx.beginPath(); for (let k = 0; k < 6; k++) ctx.lineTo(Math.cos(k / 6 * TAU) * 42, Math.sin(k / 6 * TAU) * 42); ctx.closePath(); ctx.stroke(); ctx.restore(); }
    }
    if (X) {          // 巨大警示三角形閃爍
      const blink = Math.floor(t * 6) % 2 ? 1 : 0.45; ctx.globalAlpha = A * ga * 0.45 * blink; ctx.lineWidth = 10; ctx.lineJoin = "round";
      ctx.beginPath(); ctx.moveTo(0, -200); ctx.lineTo(220, 170); ctx.lineTo(-220, 170); ctx.closePath(); ctx.stroke();
      ctx.font = "700 220px Rajdhani, sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.globalAlpha = A * ga * 0.3 * blink; ctx.fillText("!", 0, 40);
    }
    ctx.restore();
  }
  // 主文字（解碼）
  ctx.save(); ctx.textBaseline = "middle"; ctx.fillStyle = "#ffffff"; ctx.shadowColor = c; ctx.shadowBlur = 24; ctx.font = "700 118px Rajdhani, sans-serif";
  const w1 = hudDecode(f.word + " FINISH", t, 0.3, 0.045, 31);
  if (X && t < 0.9) { const r = rng(Math.floor(t * 30)); ctx.save(); ctx.globalAlpha = A * 0.6; ctx.fillStyle = "#ff2a2a"; spaced(ctx, w1, cx - 6 + (r() - 0.5) * 10, cy + 4, 4); ctx.fillStyle = "#2affff"; spaced(ctx, w1, cx + 6, cy + 4, 4); ctx.restore(); }
  spaced(ctx, w1, cx, cy + 4, 4);
  ctx.restore();
  // 分數格
  const segs = 3, sw = 46, gap = 10, sx = cx - (segs * sw + (segs - 1) * gap) / 2, sy = y0 + bh - 40;
  ctx.save(); ctx.font = "700 18px Rajdhani, sans-serif"; ctx.textBaseline = "middle"; ctx.textAlign = "right"; ctx.fillStyle = c; ctx.globalAlpha = A * seg(t, 0.8, 0.95); ctx.fillText("POINTS", sx - 16, sy + 7);
  for (let i = 0; i < segs; i++) { const on = i < f.pts && t > 0.95 + i * 0.14; ctx.globalAlpha = A * seg(t, 0.8, 0.95); ctx.strokeStyle = c; ctx.lineWidth = 2; ctx.strokeRect(sx + i * (sw + gap), sy, sw, 14); if (on) { ctx.fillStyle = c; ctx.shadowColor = c; ctx.shadowBlur = 12; ctx.fillRect(sx + i * (sw + gap) + 3, sy + 3, sw - 6, 8); ctx.shadowBlur = 0; } }
  ctx.textAlign = "left"; ctx.fillStyle = "#ffffff"; ctx.globalAlpha = A * seg(t, 1.0 + f.pts * 0.14, 1.2 + f.pts * 0.14); ctx.font = "700 26px Rajdhani, sans-serif"; ctx.fillText(`+${f.pts}`, sx + segs * (sw + gap) + 8, sy + 7);
  ctx.restore();
  // 最強：上下警示條紋
  if (X) {
    const u = eExpo(seg(t, 0.05, 0.4));
    for (const [y, dir] of [[y0 - 46, 1], [y0 + bh + 18, -1]]) {
      ctx.save(); ctx.beginPath(); ctx.rect(cx - bw / 2 * u - 120 * u, y, (bw + 240) * u, 28); ctx.clip();
      ctx.fillStyle = "#ffd24a"; ctx.fillRect(0, y, W, 28); ctx.fillStyle = "#0b0d12";
      for (let x = -80; x < W + 80; x += 36) { const xx = x + (dir * t * 120) % 36; ctx.beginPath(); ctx.moveTo(xx, y); ctx.lineTo(xx + 18, y); ctx.lineTo(xx + 4, y + 28); ctx.lineTo(xx - 14, y + 28); ctx.closePath(); ctx.fill(); }
      ctx.restore();
    }
    if (t > 0.5) particles(ctx, t, 0.5, 4, 40, cx, cy, 520, ["#ff3b3b", "#ffd24a", "#ffffff"], 6, 1.2, 0, "sq");
  }
  ctx.restore();
}


const THEMES = [
  { id: "neon", name: "霓虹電競", fn: themeNeon },
  { id: "street", name: "街頭潮牌", fn: themeStreet },
  { id: "ko", name: "格鬥衝擊", fn: themeKO },
  { id: "hud", name: "科技全息", fn: themeHUD },
];
const SPEED = 1.35;          // 動作加快倍率
const FIN_REAL = {};          // 實際播放長度＝原本的一半
for (const k in FIN) FIN_REAL[k] = Object.assign({}, FIN[k], { dur: Math.round(FIN[k].dur * 50) / 100 });
function draw(ctx, theme, kind, t) {
  const th = THEMES.find((x) => x.id === theme), f = FIN_REAL[kind];
  if (!th || !f || t < 0 || t > f.dur) return;
  ctx.save(); ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over"; ctx.shadowBlur = 0;
  try { th.fn(ctx, Object.assign({}, FIN[kind], { dur: f.dur * SPEED }), t * SPEED); } catch (e) { console.error(e); }
  ctx.restore();
}
window.FINISH = { W, H, FIN: FIN_REAL, ORDER, THEMES, draw, SPEED };
})();
