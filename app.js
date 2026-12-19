// BeyFX 網頁版前端
const $ = (s) => document.querySelector(s);
let API = "";          // 伺服器位址：自己電腦開的版本＝同一個網站（空字串）；GitHub 版由 api.json 指定
const UID = (() => {          // 這個瀏覽器的代號（只看得到自己上傳的影片）
  let u = null;
  try { u = localStorage.getItem("bfx_uid"); } catch (e) {}
  if (!u || !/^[a-z0-9]{16,64}$/.test(u)) { u = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join(""); try { localStorage.setItem("bfx_uid", u); } catch (e) {} }
  return u;
})();
function withUser(o = {}) { return Object.assign({}, o, { headers: Object.assign({}, o.headers || {}, { "X-BFX-User": UID }) }); }
const api = (p, o) => fetch(API + p, withUser(o)).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); });
function med(p) { return API + p + (p.includes("?") ? "&" : "?") + "u=" + UID; }          // 影片／圖片網址（標籤沒辦法帶標頭 → 用網址參數）
const COLORS = ["#ffc828", "#2f8cff", "#3cff78", "#ff50dc", "#ff4040", "#40e6ff", "#ffffff", "#b070ff"];
const STYLES = [
  ["glow", "光帶", "〰"], ["fire", "火焰", "🔥"], ["rainbow", "彩虹", "🌈"],
  ["lightning", "閃電", "⚡"],
];          // 2026-12-17 使用者：拿掉「殘影」和「無」（不要拖尾的陀螺用「隱藏」）
const STYLE_NAME = Object.fromEntries(STYLES.map((s) => [s[0], s[1]]));
function toast(t, ms = 2200) { const e = $("#toast"); e.textContent = t; e.classList.remove("hidden"); clearTimeout(toast.h); toast.h = setTimeout(() => e.classList.add("hidden"), ms); }
function show(id) { for (const p of document.querySelectorAll(".page")) p.classList.toggle("hidden", p.id !== id); window.scrollTo(0, 0); }

// ---------------------------------------------------------------- 首頁
async function goHome() {
  stopPoll(); vid.pause(); history.replaceState(null, "", "#");
  show("home");
  if (LOCAL && vid.src.startsWith("blob:")) { URL.revokeObjectURL(vid.src); vid.removeAttribute("src"); vid.load(); }
  try {
    const jobs = LOCAL ? await localJobs() : await api("/api/jobs");
    $("#recentH").hidden = !jobs.length;
    $("#recent").innerHTML = jobs.map((j) => `
      <div class="jobrow" data-id="${j.id}">
        ${j.thumb ? `<img src="${LOCAL ? j.thumb : med(`/api/job/${j.id}/file/thumb_0.jpg`)}">` : `<div class="ph"></div>`}
        <div class="nm">${esc(j.name)}<div class="st">${new Date(j.time * 1000).toLocaleString()}・${{ ready: "可編輯", running: "分析中", queued: "排隊中", error: "失敗", setup: "等待設定", uploading: "上傳中斷", paused: "分析沒跑完，點進去繼續" }[j.state] || j.state}</div></div>
      </div>`).join("");
    for (const r of document.querySelectorAll(".jobrow")) r.onclick = () => openJob(r.dataset.id);
  } catch (e) { }
}
function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }

// ---------------------------------------------------------------- 分段上傳（每段 50MB；斷線會從斷掉的地方接著傳）
async function uploadChunked(file) {
  const why = async (r) => { try { return (await r.json()).detail; } catch (e) { return "上傳失敗（" + r.status + "）"; } };
  let r = await fetch(API + "/api/upload_init", withUser({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: file.name, size: file.size }) })).catch(() => null);
  if (!r) throw new Error("連不上伺服器，請稍後再試");
  if (!r.ok) throw new Error(await why(r));
  const { id, chunk } = await r.json();
  let off = 0, tries = 0;
  const show = (done) => { const p = Math.round(100 * done / file.size); $("#suUp i").style.width = p + "%"; $("#suUp span").textContent = "上傳中… " + p + "%"; };
  while (off < file.size) {
    const part = file.slice(off, off + chunk);
    const res = await new Promise((ok) => {
      const x = new XMLHttpRequest(); SU.xhr = x;
      x.upload.onprogress = (e) => show(off + e.loaded);
      x.onload = () => ok(x); x.onerror = () => ok(null); x.onabort = () => ok("abort");
      x.open("PUT", API + `/api/upload_chunk/${id}?off=${off}`); x.setRequestHeader("X-BFX-User", UID); x.send(part);
    });
    if (res === "abort") throw new Error("已取消上傳");
    if (!res || res.status >= 500) { if (++tries > 5) throw new Error("網路不穩，上傳失敗"); await new Promise((z) => setTimeout(z, 1500 * tries)); continue; }
    if (res.status !== 200) { let m = "上傳失敗"; try { m = JSON.parse(res.responseText).detail || m; } catch (e) {} throw new Error(m); }
    off = JSON.parse(res.responseText).next; tries = 0; show(off);
  }
  r = await fetch(API + `/api/upload_done/${id}`, withUser({ method: "POST" }));
  if (!r.ok) throw new Error(await why(r));
  return id;
}

// ---------------------------------------------------------------- 分析前設定（場上陀螺數、子彈獅鷲）
const SU = { tops: 2, has: 0, split: 1, jid: null, uploading: false, go: false, xhr: null, re: false };
function suRender() {
  for (const b of document.querySelectorAll("#suTops button")) b.classList.toggle("on", +b.dataset.v === SU.tops);
  for (const b of document.querySelectorAll("#suHas button")) b.classList.toggle("on", +b.dataset.v === SU.has);
  SU.split = Math.min(Math.max(1, SU.split), SU.tops);
  $("#suSplit").innerHTML = Array.from({ length: SU.tops }, (_, i) => `<button data-v="${i + 1}" class="${SU.split === i + 1 ? "on" : ""}">${i + 1}</button>`).join("");
  for (const b of document.querySelectorAll("#suSplit button")) b.onclick = () => { SU.split = +b.dataset.v; suRender(); };
  $("#suSplitWrap").classList.toggle("hidden", !SU.has);
  const n = SU.tops + (SU.has ? SU.split : 0);
  $("#suSum").textContent = SU.has ? `每顆子彈獅鷲最多分成兩顆，所以畫面上最多同時追蹤 ${n} 顆陀螺。` : `畫面上最多同時追蹤 ${n} 顆陀螺。`;
  $("#suGo").textContent = SU.go && SU.uploading ? "上傳完就會開始分析…" : SU.re ? "重新分析" : "開始分析";
  $("#suGo").disabled = SU.go && SU.uploading;
}
for (const b of document.querySelectorAll("#suTops button")) b.onclick = () => { SU.tops = +b.dataset.v; suRender(); };
for (const b of document.querySelectorAll("#suHas button")) b.onclick = () => { SU.has = +b.dataset.v; suRender(); };
function openSetup(opt = {}) {
  Object.assign(SU, { tops: opt.tops || 2, has: opt.split ? 1 : 0, split: opt.split || 1, jid: opt.jid || null, go: false, re: !!opt.re });
  $("#suConsent").checked = opt.consent ?? true;          // 新上傳預設勾選（使用者 2026-12-17 指定）；重新分析時沿用這支影片原本的選擇
  $("#suTitle").textContent = SU.re ? "重新分析：場上的情況" : "分析前，先告訴我場上的情況";
  $("#setupModal").classList.remove("hidden"); suRender();
}
async function suSubmit() {
  if (LOCAL) {
    await LDB.patch(SU.jid, { tops: SU.tops, split: SU.has ? SU.split : 0, consent: $("#suConsent").checked, consent_time: Date.now() / 1000, analysis: null, edits: null, thumbs: null, last_active: Date.now() / 1000 });
    if (LRUN && LRUN.id === SU.jid && LRUN.err) LRUN = null;
    $("#setupModal").classList.add("hidden"); return openJob(SU.jid);
  }
  const body = JSON.stringify({ tops: SU.tops, split: SU.has ? SU.split : 0, consent: $("#suConsent").checked });
  await api(`/api/job/${SU.jid}/setup`, { method: "POST", headers: { "Content-Type": "application/json" }, body });
  $("#setupModal").classList.add("hidden"); openJob(SU.jid);
}
$("#suGo").onclick = () => { SU.go = true; if (SU.jid && !SU.uploading) suSubmit(); else suRender(); };
$("#suCancel").onclick = () => {
  if (SU.uploading && SU.xhr) SU.xhr.abort();
  $("#setupModal").classList.add("hidden"); $("#suUp").classList.add("hidden");
  if (SU.jid && !SU.re) toast("可以之後從「最近的影片」點進去再設定");
};
function videoSeconds(f) {          // 讀影片長度（讀不到回 null，交給伺服器判斷）
  return new Promise((ok) => {
    const v = document.createElement("video"), u = URL.createObjectURL(f);
    const done = (x) => { URL.revokeObjectURL(u); ok(x); };
    v.preload = "metadata"; v.onloadedmetadata = () => done(isFinite(v.duration) ? v.duration : null); v.onerror = () => done(null);
    setTimeout(() => done(null), 8000); v.src = u;
  });
}
$("#fileIn").onchange = async () => {
  const f = $("#fileIn").files[0];
  if (!f) return;
  const info = LOCAL ? { max_sec: LMAX_SEC } : await api("/api/info").catch(() => ({}));
  if (info.max_sec) {
    const sec = await videoSeconds(f);
    if (LOCAL && !sec) { $("#fileIn").value = ""; return toast("這個瀏覽器讀不了這支影片（可能是 HEVC 格式），請改用電腦版 Chrome／Edge，或把影片轉成 H.264", 4500); }
    if (sec && sec > info.max_sec + 1) { $("#fileIn").value = ""; return toast(`影片有 ${Math.floor(sec / 60)} 分 ${Math.round(sec % 60)} 秒，超過 3 分鐘上限，請先剪短再上傳`); }
  }
  if (LOCAL && !navigator.gpu) toast("這個瀏覽器不支援顯示卡加速，分析會比較慢；建議用電腦版 Chrome 或 Edge", 4000);
  openSetup();
  SU.uploading = true; $("#suUp").classList.remove("hidden");
  $("#suUp span").textContent = LOCAL ? "讀取影片中…" : "上傳中…";
  (LOCAL ? localCreate(f) : uploadChunked(f)).then((id) => {
    SU.uploading = false; $("#suUp").classList.add("hidden"); $("#fileIn").value = "";
    SU.jid = id;
    if (SU.go) suSubmit(); else suRender();
  }).catch((msg) => {          // 伺服器拒收：顯示原因（太大、今天上傳太多、不是影片、空間不足、連不上）
    SU.uploading = false; $("#suUp").classList.add("hidden"); $("#fileIn").value = "";
    $("#setupModal").classList.add("hidden"); toast(String(msg && msg.message || msg || "上傳失敗"));
  });
};

// ---------------------------------------------------------------- 分析中
let pollT = null;
function stopPoll() { clearTimeout(pollT); pollT = null; }
const jobStatus = (id) => (LOCAL ? localStatus(id) : api(`/api/job/${id}`)).catch(() => null);
async function openJob(id) {
  stopPoll(); history.replaceState(null, "", "#" + id);
  const st = await jobStatus(id);
  if (!st) { toast("找不到這支影片"); return goHome(); }
  if (st.state === "ready") return openEditor(id);
  if (st.state === "setup") { goHome(); return openSetup({ jid: id }); }
  show("analyzing");
  const tick = async () => {
    const s = await jobStatus(id);
    if (!s) { pollT = setTimeout(tick, 1500); return; }
    if (s.state === "ready") return openEditor(id);
    if (s.state === "error") { $("#anStage").textContent = "分析失敗：" + (s.error || ""); return; }
    $("#anStage").textContent = s.stage || "排隊中";
    $("#anBar").style.width = (s.pct || 0) + "%"; $("#anPct").textContent = Math.round(s.pct || 0) + "%";
    pollT = setTimeout(tick, 1000);
  };
  tick();
}

// ---------------------------------------------------------------- 編輯器狀態
const vid = $("#vid"), fx = $("#fx"), fxCtx = fx.getContext("2d"), tl = $("#timeline"), tctx = tl.getContext("2d");
let ctx = fxCtx;          // 特效畫在哪個畫布（輸出時暫時換成輸出畫布）
let THUMBS = {};          // 本機模式：個體縮圖
let JOB = null, D = null;          // D＝analysis.json
let T = [];          // [{id, pts: Map(f → [x,y,r]), style, color, hidden}]
let sel = 0, curF = 0;
let opts = { trail_sec: 0.3, ring: false, spark_on: true, spark_size: 1.0, spark_sizes: { A: 1.0, B: 1.0 }, smooth: 0.5 };
let spKind = "A";          // 火花分頁目前選的款式
function sparkSize(k) { return (opts.spark_sizes && opts.spark_sizes[k] != null) ? opts.spark_sizes[k] : (opts.spark_size ?? 1.0); }
let finishes = [];          // 終結動畫：[{f, kind, theme}]
let spk = { off: [], manual: [] };          // off：被刪掉的自動火花（frame）；manual：[f,x,y,ang,kind,scale]
let sparks = [];          // 目前生效的（自動－刪除＋手動）
let mode = null;          // null | "fix" | "addspark"
let fixK = 8;          // 校準影響前後幾格
const undo = [], redo = [];

const SPR = { meta: null, img: {} };
fetch("spark/sparks.json").then((r) => r.json()).then((m) => {
  SPR.meta = m;
  for (const k in m) { SPR.img[k] = []; for (let f = 0; f < m[k].frames; f++) { const im = new Image(); im.src = `spark/${k}/${String(f).padStart(3, "0")}.png`; SPR.img[k].push(im); } }
});

async function openEditor(id) {
  JOB = id; stopPoll();
  let meta = null, rec = null;
  if (LOCAL) {
    rec = await LDB.get(id);
    D = Object.assign({}, rec.analysis, { edits: rec.edits || null }); meta = rec; THUMBS = rec.thumbs || {};
    LDB.patch(id, { last_active: Date.now() / 1000 }).catch(() => {});
  } else {
    D = await api(`/api/job/${id}/analysis`);
    meta = await api("/api/jobs").then((js) => js.find((j) => j.id === id));
  }
  $("#eTitle").textContent = meta ? meta.name : "";
  fx.width = D.w; fx.height = D.h;
  const E = D.edits;
  T = D.tracks.map((t, i) => ({ id: t.id, pts: new Map(t.pts.map((p) => [p[0], [p[1], p[2], p[3]]])), style: "glow", color: COLORS[i % COLORS.length], hidden: false }));
  opts.trim = null; opts.trail_sec = 0.3; opts.smooth = 0.5; opts.finish_sound = true; finishes = [];
  if (E) {
    T = E.tracks.map((t) => ({ id: t.id, pts: new Map(t.pts.map((p) => [p[0], [p[1], p[2], p[3]]])), style: STYLE_NAME[t.style] ? t.style : "glow", color: t.color, hidden: !!t.hidden, trail_sec: t.trail_sec ?? null, fixed: new Set(t.fixed || []) }));
    Object.assign(opts, E.opts || {});
    if (opts.trail_sec === 1.0) opts.trail_sec = 0.3;          // 舊版預設 1 秒 → 新預設 0.3 秒
    spk = E.spk || spk;
    finishes = E.finishes || [];
  }
  sel = 0; mode = null; undo.length = 0; redo.length = 0; syncUndoBtns();
  if (vid.src.startsWith("blob:")) URL.revokeObjectURL(vid.src);
  vid.src = LOCAL ? URL.createObjectURL(rec.file) : med(`/api/job/${id}/file/preview.mp4`);
  vid.currentTime = 0;
  show("editor");
  syncOpts(); recomputeSparks(); renderChips(); renderPanel(); resizeTL(); draw();
}

// ---------------------------------------------------------------- 時間
const fps = () => D.fps;
function frameOf(t) { return Math.max(0, Math.min(D.frames - 1, Math.floor(t * fps() + 0.01))); }
function seekF(f) { f = Math.max(0, Math.min(D.frames - 1, f)); curF = f; vid.currentTime = (f + 0.3) / fps(); draw(); }
function fmt(f) { const t = f / fps(); const m = Math.floor(t / 60); return m + ":" + (t % 60).toFixed(2).padStart(5, "0"); }
$("#bPlay").onclick = () => {
  if (vid.paused) {
    unlockFinishAudio();
    setMode(null);
    if (opts.trim && (curF < opts.trim[0] || curF >= opts.trim[1])) seekF(opts.trim[0]);
    vid.play();
  } else vid.pause();
};
function trimStop() { if (opts.trim && !vid.paused && curF >= opts.trim[1]) { vid.pause(); seekF(opts.trim[1]); return true; } return false; }
$("#bPrev").onclick = () => { vid.pause(); seekF(curF - 1); };
$("#bNext").onclick = () => { vid.pause(); seekF(curF + 1); };
$("#bMute").onclick = () => { vid.muted = !vid.muted; if (vid.muted) stopFinishAudio(); $("#bMute").textContent = vid.muted ? "🔇" : "🔊"; };
vid.onplay = () => { $("#bPlay").textContent = "❚❚"; prevPlayF = curF; finishAudio(curF, true); loop(); };
vid.onpause = () => { $("#bPlay").textContent = "▶"; stopFinishAudio(); curF = frameOf(vid.currentTime); draw(); };
vid.onseeked = () => { if (vid.paused) draw(); };
vid.onended = () => { $("#bPlay").textContent = "▶"; };
function loop() {
  if (vid.paused) return;
  if (vid.requestVideoFrameCallback) vid.requestVideoFrameCallback((now, md) => { curF = frameOf(md.mediaTime); if (trimStop()) return; finishAudio(curF); draw(); loop(); });
  else requestAnimationFrame(() => { curF = frameOf(vid.currentTime); if (trimStop()) return; finishAudio(curF); draw(); loop(); });
}

// ---------------------------------------------------------------- 特效繪製（與 engine.py draw_trail 對應）
function prng(seed) { const x = Math.sin(seed * 12.9898) * 43758.5453; return x - Math.floor(x); }
function rgba(hex, a) { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; }
// 拖尾畫在離屏畫布（一般疊加，同一條光帶不會在接縫處重複變亮）→ 整張帶柔光貼回畫面
const trc = document.createElement("canvas"), trx = trc.getContext("2d");
function hexRGB(hex) { const n = parseInt(hex.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; }
function trailSeg(t, i, TR) {          // 只取最後一段連續的（中間斷超過 3 格就不連）
  let seg = [];
  for (let k = i - TR; k <= i; k++) {
    const p = t.pts.get(k); if (!p) continue;
    if (seg.length && k - seg[seg.length - 1][0] > 3) seg = [];
    seg.push([k, p[0], p[1], p[2]]);
  }
  return seg;
}
// 連續光帶：頭粗尾細；colorAt(u, k) 回傳 [r,g,b,a]
function ribbon(c, seg, i, TR, wHead, colorAt) {
  const n = seg.length, L = [], R = [], U = [];
  for (let j = 0; j < n; j++) {
    const a = seg[Math.max(0, j - 1)], b = seg[Math.min(n - 1, j + 1)];
    let dx = b[1] - a[1], dy = b[2] - a[2]; const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
    const u = Math.max(0, 1 - (i - seg[j][0]) / TR), w = wHead * (0.12 + 0.88 * u) / 2;
    L.push([seg[j][1] - dy * w, seg[j][2] + dx * w]); R.push([seg[j][1] + dy * w, seg[j][2] - dx * w]); U.push(u);
  }
  for (let j = 1; j < n; j++) {
    const [r, g, b, al] = colorAt(U[j], seg[j][0]);
    c.fillStyle = `rgba(${r},${g},${b},${al})`;
    c.beginPath(); c.moveTo(L[j - 1][0], L[j - 1][1]); c.lineTo(L[j][0], L[j][1]); c.lineTo(R[j][0], R[j][1]); c.lineTo(R[j - 1][0], R[j - 1][1]); c.closePath(); c.fill();
  }
  // 頭部圓頭（只有頭一個，不會一顆一顆）
  const h = seg[n - 1];
  if (h[0] === i) { const [r, g, b, al] = colorAt(1, h[0]); c.fillStyle = `rgba(${r},${g},${b},${al})`; c.beginPath(); c.arc(h[1], h[2], wHead / 2, 0, 7); c.fill(); }          // 頭部圓點只在陀螺這格還在時畫
}
// 閃電（移植自武俠遊戲 _bolt_path：中點位移＋分叉，每 2 格重新隨機一次＝閃爍）
function boltPath(pts, seedBase, rough, depth) {
  let p = pts.slice(), cnt = 0;
  let disp = rough;
  for (let lv = 0; lv < depth; lv++) {
    const np = [p[0]];
    for (let j = 0; j < p.length - 1; j++) {
      const a = p[j], b = p[j + 1]; let dx = b[0] - a[0], dy = b[1] - a[1]; const l = Math.hypot(dx, dy) || 1;
      const o = (prng(seedBase + cnt++ * 1.37) * 2 - 1) * disp * l;
      np.push([(a[0] + b[0]) / 2 - dy / l * o, (a[1] + b[1]) / 2 + dx / l * o, (a[2] + b[2]) / 2]); np.push(b);
    }
    p = np; disp *= 0.55;
  }
  return p;
}
function strokePoly(c, p, from, to) { c.beginPath(); c.moveTo(p[from][0], p[from][1]); for (let j = from + 1; j <= to; j++) c.lineTo(p[j][0], p[j][1]); c.stroke(); }
// 軌跡順滑：大拐角（碰撞、彈開）保留原樣，其他地方高斯平滑＋曲線細分（消掉一段一段的直角）
function smoothSeg(seg, level, rm) {
  const n = seg.length;
  if (level <= 0 || n < 3) return seg;
  const brk = [0];
  for (let j = 2; j < n - 2; j++) {          // 前後 2 格的移動方向夾角 > 約 57°、而且真的有在動 → 大拐角，不平滑
    const ax = seg[j][1] - seg[j - 2][1], ay = seg[j][2] - seg[j - 2][2], bx = seg[j + 2][1] - seg[j][1], by = seg[j + 2][2] - seg[j][2];
    const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
    if (la < rm * 0.3 || lb < rm * 0.3) continue;
    if ((ax * bx + ay * by) / (la * lb) < 0.55 && j - brk[brk.length - 1] >= 2) brk.push(j);
  }
  brk.push(n - 1);
  const sig = level * 3, out = [];
  const cr = (a, b, c, d, t) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t);
  for (let b = 0; b < brk.length - 1; b++) {
    const s = brk[b], e = brk[b + 1];
    const sm = [];
    for (let j = s; j <= e; j++) {          // 兩端固定（頭部一定貼著陀螺、拐角點不動）
      const h = Math.min(Math.ceil(sig * 2), j - s, e - j);
      let wx = 0, wy = 0, wr = 0, ws = 0;
      for (let d = -h; d <= h; d++) { const w = Math.exp(-d * d / (2 * sig * sig)); const q = seg[j + d]; wx += q[1] * w; wy += q[2] * w; wr += q[3] * w; ws += w; }
      sm.push([seg[j][0], wx / ws, wy / ws, wr / ws]);
    }
    for (let j = 0; j < sm.length - 1; j++) {
      const p0 = sm[Math.max(0, j - 1)], p1 = sm[j], p2 = sm[j + 1], p3 = sm[Math.min(sm.length - 1, j + 2)];
      for (let q = 0; q < 4; q++) {
        const t = q / 4;
        out.push([p1[0] + (p2[0] - p1[0]) * t, cr(p0[1], p1[1], p2[1], p3[1], t), cr(p0[2], p1[2], p2[2], p3[2], t), p1[3] + (p2[3] - p1[3]) * t]);
      }
    }
    if (b === brk.length - 2) out.push(sm[sm.length - 1]);
  }
  return out;
}
function drawBolt(c, seg, i, TR, t, rm) {
  const [cr, cg, cb] = hexRGB(t.color);
  const seed = Math.floor(i / 2) * 31.7 + t.id * 977.3;
  const anc = [];
  let acc = 1e9;
  for (let j = seg.length - 1; j >= 0; j--) {
    if (j < seg.length - 1) acc += Math.hypot(seg[j][1] - seg[j + 1][1], seg[j][2] - seg[j + 1][2]);
    if (acc >= rm * 0.7 || j === 0) { anc.unshift([seg[j][1], seg[j][2], Math.max(0, 1 - (i - seg[j][0]) / TR)]); acc = 0; }
  }
  if (anc.length < 2) return;
  const main = boltPath(anc, seed, 0.22, 4);
  const branches = [];
  const nb = 1 + (prng(seed + 5) < 0.5 ? 1 : 0);
  for (let b = 0; b < nb; b++) {
    const j0 = Math.floor(main.length * (0.45 + 0.5 * prng(seed + 11 + b)));
    const p = main[Math.min(main.length - 1, j0)], q = main[Math.max(0, j0 - 4)];
    let dx = p[0] - q[0], dy = p[1] - q[1]; const l = Math.hypot(dx, dy) || 1;
    const ang = Math.atan2(dy, dx) + (prng(seed + 21 + b) < 0.5 ? -1 : 1) * (0.5 + 0.6 * prng(seed + 31 + b));
    const len = rm * (0.7 + 0.8 * prng(seed + 41 + b));
    branches.push(boltPath([p, [p[0] + Math.cos(ang) * len, p[1] + Math.sin(ang) * len, p[2] * 0.6]], seed + 100 + b * 50, 0.22, 2));
  }
  c.lineCap = "butt"; c.lineJoin = "miter"; c.miterLimit = 3;
  for (const [p, wm] of [[main, 1], ...branches.map(b => [b, 0.6])]) {
    const CH = 4;          // 分 4 段由尾到頭漸亮
    for (let s = 0; s < CH; s++) {
      const from = Math.floor((p.length - 1) * s / CH), to = Math.floor((p.length - 1) * (s + 1) / CH);
      const u = p[to][2];
      if (u <= 0.02) continue;
      c.strokeStyle = `rgba(${cr},${cg},${cb},${0.7 * u})`; c.lineWidth = rm * 0.2 * wm; strokePoly(c, p, from, to);          // 彩色光暈
      c.strokeStyle = `rgba(255,255,255,${0.95 * u})`; c.lineWidth = Math.max(1, rm * 0.05 * wm); strokePoly(c, p, from, to);          // 白色亮芯
    }
  }
}
function trailSecOf(t) { return t.trail_sec != null ? t.trail_sec : (t.style === "lightning" ? 0.3 : opts.trail_sec); }
function drawTrail(t, i, TR) {
  if (t.style === "none") return;
  TR = Math.max(2, Math.round(fps() * trailSecOf(t)));          // 每顆可以各自調長度
  const seg0 = trailSeg(t, i, TR);
  if (seg0.length < 2 || seg0[seg0.length - 1][0] < i - 2) return;          // 陀螺已經不在場上 → 整條拖尾直接消失，不留光點
  const rm = D.r_med;
  const seg = smoothSeg(seg0, opts.smooth ?? 0.5, rm);
  const cv0 = ctx.canvas;
  if (trc.width !== cv0.width || trc.height !== cv0.height) { trc.width = cv0.width; trc.height = cv0.height; }
  trx.setTransform(ctx.getTransform()); trx.clearRect(0, 0, D.w, D.h);
  const [cr, cg, cb] = hexRGB(t.color);
  if (t.style === "glow") {
    ribbon(trx, seg, i, TR, rm * 0.3, u => [cr, cg, cb, 0.6 * u]);
    ribbon(trx, seg, i, TR, rm * 0.09, u => [Math.round(cr + (255 - cr) * 0.75), Math.round(cg + (255 - cg) * 0.75), Math.round(cb + (255 - cb) * 0.75), 0.95 * u]);
  } else if (t.style === "fire") {
    const mixW = (w, d) => [Math.round((cr + (255 - cr) * w) * d), Math.round((cg + (255 - cg) * w) * d), Math.round((cb + (255 - cb) * w) * d)];          // 往白色混 w、再乘亮度 d
    ribbon(trx, seg, i, TR, rm * 0.33, u => [...mixW(0.3 * u * u, 0.55 + 0.45 * u), 0.6 * u]);
    ribbon(trx, seg, i, TR, rm * 0.1, u => [...mixW(0.55 + 0.35 * u, 1), 0.95 * u]);
    for (let j = 2; j < seg.length; j += 3) {
      const k1 = seg[j][0]; if (prng(k1 * 7 + t.id) > 0.6) continue;
      const u = Math.max(0, 1 - (i - k1) / TR);
      const ox = (prng(k1 * 3 + 1 + t.id) - 0.5) * rm * 0.8 * (1 - u), oy = (prng(k1 * 5 + 2 + t.id) - 0.5) * rm * 0.8 * (1 - u) - rm * 0.3 * (1 - u);
      const ec = mixW(0.5 * u, 1); trx.fillStyle = `rgba(${ec[0]},${ec[1]},${ec[2]},${u})`; trx.beginPath(); trx.arc(seg[j][1] + ox, seg[j][2] + oy, rm * 0.06 + 0.5, 0, 7); trx.fill();
    }
  } else if (t.style === "rainbow") {
    ribbon(trx, seg, i, TR, rm * 0.3, (u, k) => { const c = hsl2rgb((k * 6) % 360, 1, 0.55); return [c[0], c[1], c[2], 0.6 * u]; });
    ribbon(trx, seg, i, TR, rm * 0.08, u => [255, 255, 255, 0.85 * u]);
  } else if (t.style === "lightning") {
    drawBolt(trx, seg, i, TR, t, rm);
  } else if (t.style === "ghost") {
    for (const [k1, x1, y1, r1] of seg) if (k1 % 6 === 0) {
      const u = Math.max(0, 1 - (i - k1) / TR);
      trx.strokeStyle = rgba(t.color, u * 0.8); trx.lineWidth = Math.max(1, rm * 0.05); trx.beginPath(); trx.arc(x1, y1, r1, 0, 7); trx.stroke();
    }
  }
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.shadowColor = t.style === "rainbow" ? "rgba(255,255,255,0.6)" : rgba(t.color, 0.9);
  ctx.shadowBlur = rm * (t.style === "lightning" ? 0.3 : 0.45) * (cv0.width / D.w);          // 柔光（Safari 也支援）
  ctx.drawImage(trc, 0, 0);
  ctx.restore();
}
function hsl2rgb(h, s, l) {
  const k = n => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [Math.round(255 * f(0)), Math.round(255 * f(8)), Math.round(255 * f(4))];
}
// ---------------------------------------------------------------- 終結動畫（finish_fx.js；輸出時同一份程式逐格畫）
const FIN_ZH = { spin: "轉停", over: "擊飛", burst: "爆裂", xtreme: "極限" };
const FIN_THEME_ZH = { neon: "霓虹電競", street: "街頭潮牌", ko: "格鬥衝擊", hud: "科技全息" };
let fnPick = { kind: "spin", theme: "neon" };
try { const v = JSON.parse(localStorage.getItem("bfx_fnpick") || "null"); if (v && FIN_ZH[v.kind] && FIN_THEME_ZH[v.theme]) fnPick = v; } catch (e) {}
function drawFinishes(i) {
  if (!window.FINISH) return;
  for (const fn of finishes) {
    const t = (i - fn.f) / fps(), f = FINISH.FIN[fn.kind];
    if (!f || t < 0 || t > f.dur) continue;
    const s = Math.min(D.w / FINISH.W, D.h / FINISH.H);          // 16:9 動畫放進畫面正中間（直式影片就貼齊寬度）
    ctx.save(); ctx.translate((D.w - FINISH.W * s) / 2, (D.h - FINISH.H * s) / 2); ctx.scale(s, s);          // 疊在目前的縮放上（輸出畫布比預覽大）
    FINISH.draw(ctx, fn.theme, fn.kind, t);
    ctx.restore();
  }
}
const FAUD = {};
function faud(fn) { const k = fn.theme + "_" + fn.kind; if (!FAUD[k]) { FAUD[k] = new Audio(`finish/sfx/${k}.mp3`); FAUD[k].preload = "auto"; } return FAUD[k]; }
function stopFinishAudio() { for (const k in FAUD) { try { FAUD[k].pause(); } catch (e) {} } }
function unlockFinishAudio() {          // 手機瀏覽器：要在按播放的當下先「解鎖」音效，之後才能自動播
  if (!opts.finish_sound) return;
  for (const fn of finishes) { const a = faud(fn); if (a._ok) continue; a.muted = true; a.play().then(() => { a.pause(); a.muted = false; a._ok = true; }).catch(() => { a.muted = false; }); }
}
let prevPlayF = -1;
function finishAudio(i, starting = false) {
  if (vid.paused || !opts.finish_sound || vid.muted || !window.FINISH) { prevPlayF = i; return; }
  for (const fn of finishes) {
    const off = (i - fn.f) / fps(), dur = FINISH.FIN[fn.kind].dur;
    const hit = starting ? (off >= 0 && off < dur) : (prevPlayF < fn.f && i >= fn.f && i - fn.f < 6);
    if (hit) { const a = faud(fn); try { a.currentTime = Math.max(0, off); } catch (e) {} a.play().catch(() => {}); }
  }
  prevPlayF = i;
}
function renderFinTab() {
  if (!$("#fnList")) return;
  $("#fnSnd").checked = opts.finish_sound !== false;
  for (const b of document.querySelectorAll("#fnKind button")) b.classList.toggle("on", b.dataset.v === fnPick.kind);
  for (const b of document.querySelectorAll("#fnTheme button")) b.classList.toggle("on", b.dataset.v === fnPick.theme);
  const L = [...finishes].map((fn, n) => [fn, n]).sort((a, b) => a[0].f - b[0].f);
  $("#fnList").innerHTML = L.length ? L.map(([fn, n]) => `
    <div class="fn-item ${curF >= fn.f && (curF - fn.f) / fps() <= FINISH.FIN[fn.kind].dur ? "on" : ""}">
      <div class="fn-txt"><b>${fmtS(fn.f)}</b>${fn.kind.toUpperCase()} FINISH<small>${FIN_ZH[fn.kind]}・${FIN_THEME_ZH[fn.theme]}</small></div>
      <button class="ghost sm" data-act="go" data-n="${n}">跳到</button>
      <button class="ghost sm" data-act="set" data-n="${n}">改成上面選的</button>
      <button class="ghost sm" data-act="del" data-n="${n}">刪除</button>
    </div>`).join("") : `<p class="muted">還沒有加終結動畫。</p>`;
  for (const b of document.querySelectorAll("#fnList button")) b.onclick = () => {
    const n = +b.dataset.n, fn = finishes[n];
    if (b.dataset.act === "go") { vid.pause(); seekF(fn.f); renderFinTab(); }
    if (b.dataset.act === "set") { snap(); fn.kind = fnPick.kind; fn.theme = fnPick.theme; changed(); toast("已改成 " + fn.kind.toUpperCase() + " FINISH・" + FIN_THEME_ZH[fn.theme]); }
    if (b.dataset.act === "del") { snap(); finishes.splice(n, 1); changed(); toast("已刪除終結動畫"); }
  };
}
function savePick() { try { localStorage.setItem("bfx_fnpick", JSON.stringify(fnPick)); } catch (e) {} }
for (const b of document.querySelectorAll("#fnKind button")) b.onclick = () => { fnPick.kind = b.dataset.v; savePick(); renderFinTab(); };
for (const b of document.querySelectorAll("#fnTheme button")) b.onclick = () => { fnPick.theme = b.dataset.v; savePick(); renderFinTab(); };
$("#fnAdd").onclick = () => {
  snap(); finishes.push({ f: curF, kind: fnPick.kind, theme: fnPick.theme }); changed();
  toast("已在 " + fmtS(curF) + " 加上 " + fnPick.kind.toUpperCase() + " FINISH");
};
$("#fnSnd").onchange = (e) => { opts.finish_sound = e.target.checked; if (!opts.finish_sound) stopFinishAudio(); clearTimeout(saveT); saveT = setTimeout(save, 800); };
if (document.fonts) ["900 40px Orbitron", "700 40px Orbitron", "40px Anton", '40px "Black Ops One"', "700 40px Rajdhani"].forEach((f) => document.fonts.load(f).catch(() => {}));
let spDemo = null, demoRaf = 0;
function demoTick() {          // 示範火花：在畫面中央循環播 1.5 秒
  cancelAnimationFrame(demoRaf);
  if (!spDemo || performance.now() > spDemo.until) { spDemo = null; draw(); return; }
  draw(); demoRaf = requestAnimationFrame(demoTick);
}
function drawSparkDemo() {
  if (!spDemo || !SPR.meta) return;
  const m = SPR.meta[spDemo.kind], fi = Math.floor((performance.now() / 1000) * m.fps) % m.frames, im = SPR.img[spDemo.kind][fi];
  if (!im || !im.complete) return;
  const Dm = D.r_med * (spDemo.kind === "A" ? 5.5 : 5.0) * sparkSize(spDemo.kind);
  ctx.save(); ctx.globalCompositeOperation = "lighter"; ctx.translate(D.w / 2, D.h / 2); ctx.rotate(-m.dir * Math.PI / 180);
  ctx.drawImage(im, -Dm / 2, -Dm / 2, Dm, Dm); ctx.restore();
}
function drawSpark(s, i) {
  if (!SPR.meta) return;
  const [sf, x, y, ang, kind, sc] = s, m = SPR.meta[kind];
  const fi = Math.floor((i - sf) * m.fps / fps());
  if (fi < 0 || fi >= m.frames) return;
  const im = SPR.img[kind][fi];
  if (!im.complete) return;
  const Dm = D.r_med * (kind === "A" ? 5.5 : 5.0) * sparkSize(kind) * sc;
  ctx.save(); ctx.globalCompositeOperation = "lighter";
  ctx.translate(x, y); ctx.rotate((ang - m.dir) * Math.PI / 180);
  ctx.drawImage(im, -Dm / 2, -Dm / 2, Dm, Dm); ctx.restore();
}
let showRings = true;
try { showRings = localStorage.getItem("bfx_rings") !== "0"; } catch (e) {}
function syncRingBtn() { const b = $("#bRings"); if (b) { b.classList.toggle("off", !showRings); b.title = showRings ? "隱藏追蹤圈" : "顯示追蹤圈"; } }
$("#bRings").onclick = () => { showRings = !showRings; try { localStorage.setItem("bfx_rings", showRings ? "1" : "0"); } catch (e) {} syncRingBtn(); draw(); };
syncRingBtn();
function drawEffects(i, forExport = false) {          // 拖尾＋火花＋終結動畫（預覽和本機輸出共用）
  const TR = Math.round(fps() * opts.trail_sec);
  for (const t of T) if (!t.hidden) drawTrail(t, i, TR);
  if (opts.spark_on) for (const s of sparks) if (i >= s[0] && i - s[0] < fps()) drawSpark(s, i);
  if (!forExport) drawSparkDemo();
  drawFinishes(i);
}
function draw() {
  if (!D) return;
  const i = curF;
  ctx.clearRect(0, 0, fx.width, fx.height);
  drawEffects(i);
  // 外圈＋編號（編輯時一定顯示，方便校準；輸出時看設定）
  T.forEach((t, n) => {
    if (t.hidden) return;
    if (!showRings && !(mode === "fix" && n === sel)) return;          // 隱藏追蹤圈（校準中的那顆照樣顯示）
    const p = t.pts.get(i); if (!p) return;
    ctx.save();
    ctx.strokeStyle = t.color; ctx.lineWidth = n === sel ? 3 : 1.5; ctx.globalAlpha = n === sel ? 1 : 0.6;
    if (n === sel && mode === "fix") ctx.setLineDash([6, 4]);
    ctx.beginPath(); ctx.arc(p[0], p[1], p[2] * 1.05, 0, 7); ctx.stroke();
    ctx.fillStyle = t.color; ctx.font = "bold 15px sans-serif"; ctx.fillText("#" + (n + 1), p[0] + p[2], p[1] - p[2]);
    ctx.restore();
  });
  if (spDrag) { ctx.save(); ctx.strokeStyle = "#fff"; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(spDrag.x, spDrag.y); ctx.lineTo(spDrag.x2, spDrag.y2); ctx.stroke(); ctx.restore(); }
  $("#tTime").textContent = fmt(i) + "  /  第 " + i + " 格";
  drawTL();
}

// ---------------------------------------------------------------- 時間軸（每顆一列＋火花刻度）
function resizeTL() { const r = tl.getBoundingClientRect(); tl.width = r.width * devicePixelRatio; tl.height = r.height * devicePixelRatio; }
window.addEventListener("resize", () => { if (D) { resizeTL(); draw(); } });
let tlVer = 0, tlCache = null, tlKey = "";
function drawTL() {
  const W = tl.width, H = tl.height, dp = devicePixelRatio, N = D.frames;
  const pad = 12 * dp, x = (f) => pad + (W - 2 * pad) * f / Math.max(1, N - 1);
  const key = [tlVer, sel, W, H, T.length, T.map((t) => t.color + (t.hidden ? 1 : 0)).join()].join("|");
  if (!tlCache || key !== tlKey) {
    tlKey = key; tlCache = tlCache || document.createElement("canvas"); tlCache.width = W; tlCache.height = H;
    const c = tlCache.getContext("2d");
    c.clearRect(0, 0, W, H); c.fillStyle = "#11141b"; c.fillRect(0, 0, W, H);
    const rows = T.length, top = 14 * dp, rh = Math.min(9 * dp, (H - top - 4 * dp) / Math.max(1, rows));
    T.forEach((t, n) => {
      c.fillStyle = t.hidden ? "#333" : t.color; c.globalAlpha = n === sel ? 1 : 0.55;
      const y = top + n * rh;
      let run = null;
      const fl = () => { if (run) c.fillRect(x(run[0]), y, Math.max(dp, x(run[1]) - x(run[0])), rh - 2 * dp); };
      const ks = [...t.pts.keys()].sort((a, b) => a - b);
      for (const k of ks) { if (run && k === run[1] + 1) run[1] = k; else { fl(); run = [k, k]; } }
      fl();
    });
    c.globalAlpha = 1;
  }
  tctx.clearRect(0, 0, W, H); tctx.drawImage(tlCache, 0, 0);
  if (opts.spark_on) { tctx.fillStyle = "#ffd36a"; for (const s of sparks) tctx.fillRect(x(s[0]) - dp, 2 * dp, 2 * dp, 9 * dp); }
  if (window.FINISH) { tctx.fillStyle = "#b48cff"; for (const fn of finishes) { const d = FINISH.FIN[fn.kind].dur * fps(); tctx.fillRect(x(fn.f), 0, Math.max(3 * dp, x(fn.f + d) - x(fn.f)), 4 * dp); } }
  if (opts.trim) {
    const [a, b] = opts.trim;
    tctx.fillStyle = "rgba(0,0,0,0.68)"; tctx.fillRect(0, 0, x(a), H); tctx.fillRect(x(b), 0, W - x(b), H);
    tctx.fillStyle = "#ff6a3d"; tctx.fillRect(x(a) - dp, 0, 3 * dp, H); tctx.fillRect(x(b) - 2 * dp, 0, 3 * dp, H);
  }
  tctx.fillStyle = "#fff"; tctx.fillRect(x(curF) - dp, 0, 2 * dp, H);
}
let tlDrag = false;
function tlSeek(e) { const r = tl.getBoundingClientRect(), pad = 12; const u = (e.clientX - r.left - pad) / (r.width - 2 * pad); vid.pause(); seekF(Math.round(u * (D.frames - 1))); }
tl.onpointerdown = (e) => { tlDrag = true; tl.setPointerCapture(e.pointerId); tlSeek(e); };
tl.onpointermove = (e) => { if (tlDrag) tlSeek(e); };
tl.onpointerup = () => { tlDrag = false; };

// ---------------------------------------------------------------- 陀螺列表＋面板
function renderChips() {
  $("#chips").innerHTML = T.map((t, n) => `
    <div class="chip ${n === sel ? "on" : ""} ${t.hidden ? "off" : ""}" style="--c:${t.color}" data-n="${n}">
      <img src="${LOCAL ? (THUMBS[t.id] || "data:,") : med(`/api/job/${JOB}/file/thumb_${t.id}.jpg`)}" onerror="this.style.visibility='hidden'">
      <div class="nm">#${n + 1}</div><div class="sty">${t.hidden ? "已隱藏" : STYLE_NAME[t.style]}</div>
    </div>`).join("");
  for (const c of document.querySelectorAll(".chip")) c.onclick = () => { sel = +c.dataset.n; renderChips(); renderPanel(); draw(); };
}
function spanText(t) {
  const ks = [...t.pts.keys()];
  if (!ks.length) return "目前沒有任何位置";
  const a = Math.min(...ks), b = Math.max(...ks);
  return "目前：" + fmtS(a) + " ～ " + fmtS(b) + "（" + ((b - a + 1) / fps()).toFixed(1) + " 秒）";
}
// 延長到第 f 格：在最後一格之後 → 用最後位置補；在第一格之前 → 用第一個位置補；在中間的空檔 → 前後直線補
function extendTo(t, f) {
  if (t.pts.has(f)) return 0;
  snap();
  const ks = [...t.pts.keys()].sort((a, b) => a - b);
  if (!ks.length) { undo.pop(); return 0; }
  let n = 0;
  const prev = ks.filter((k) => k < f).pop(), next = ks.find((k) => k > f);
  if (prev !== undefined && next !== undefined) {
    const pa = t.pts.get(prev), pb = t.pts.get(next);
    for (let k = prev + 1; k < next; k++) { const u = (k - prev) / (next - prev); t.pts.set(k, [pa[0] + (pb[0] - pa[0]) * u, pa[1] + (pb[1] - pa[1]) * u, pa[2] + (pb[2] - pa[2]) * u]); n++; }
  } else if (prev !== undefined) {
    const p = t.pts.get(prev); for (let k = prev + 1; k <= f; k++) { t.pts.set(k, [...p]); n++; }
  } else {
    const p = t.pts.get(next); for (let k = f; k < next; k++) { t.pts.set(k, [...p]); n++; }
  }
  return n;
}
function smoothName(v) { return v <= 0 ? "關閉" : Math.round(v * 100) + "%"; }
function renderPanel() {
  const t = T[sel];
  if (!t) { $("#beyPanel").innerHTML = `<p class="hint">沒有偵測到陀螺。</p>`; return; }
  const others = T.map((o, n) => n).filter((n) => n !== sel);
  $("#beyPanel").innerHTML = `
    <div class="sect"><h4>#${sel + 1} 追蹤校準</h4>
      <div class="tools">
        <button id="tFix" class="${mode === "fix" ? "on" : ""}">✋ 拖曳校準位置</button>
        <button id="tDelF">這格沒有它</button>
        <button id="tSplit">從這格拆成新個體</button>
        <button id="tHide">${t.hidden ? "顯示" : "隱藏（誤判）"}</button>
      </div>
      <div class="row">影響前後 <input type="range" id="fixK" min="0" max="30" step="1" value="${fixK}"><b>${fixK} 格</b></div>
      ${others.length ? `<div class="row">合併：把 #${sel + 1} 併入 <select id="mTo">${others.map((n) => `<option value="${n}">#${n + 1}</option>`).join("")}</select><button class="ghost" id="tMerge">合併</button></div>` : ""}
      <p class="hint"><b class="warn">自動追蹤還在持續進步中，激烈碰撞時可能追錯或斷掉，請善用這裡的手動功能修正。</b><br>追蹤跑掉：暫停 → 開「拖曳校準」→ 在畫面上按住陀螺真正的位置拖，前後幾格會跟著平順修正。追錯人（編號換了）：用「拆成新個體」再「合併」接回正確的那顆。</p>
    </div>
    <div class="sect"><h4>在場上的時間</h4>
      <div class="row muted">${spanText(t)}</div>
      <div class="tools">
        <button id="tExtend">⇥ 延長到這格</button>
        <button id="tDelBefore">刪除這格之前</button>
        <button id="tDelAfter">刪除這格之後</button>
      </div>
      <p class="hint">延長：先跳到要延長到的那一格再按，中間會先用最近的位置補上，之後用「拖曳校準」把位置拉對。縮短：用「刪除這格之前／之後」。</p>
    </div>
    <div class="sect"><h4>拖尾特效</h4>
      <div class="styles">${STYLES.map(([k, nm, ic]) => `<button data-s="${k}" class="${t.style === k ? "on" : ""}"><i>${ic}</i>${nm}</button>`).join("")}</div></div>
    <div class="sect"><h4>顏色</h4><div class="colors">${COLORS.map((c) => `<button data-c="${c}" class="${t.color === c ? "on" : ""}" style="background:${c}"></button>`).join("")}<label class="cpick ${COLORS.includes(t.color) ? "" : "on"}" title="自訂顏色" style="--cc:${t.color}"><input type="color" id="tColor" value="${t.color}"><span>色盤</span></label></div></div>
    <div class="sect"><h4>拖尾長度</h4><div class="row"><input type="range" id="tLen" min="0.1" max="3" step="0.05" value="${trailSecOf(t)}"><b id="tLenV">${trailSecOf(t).toFixed(2)} 秒</b><button class="ghost sm" id="tLenAll">套用到全部</button></div></div>
    <div class="sect"><h4>軌跡順滑（全部陀螺）</h4><div class="row"><input type="range" id="tSmooth" min="0" max="1" step="0.05" value="${opts.smooth ?? 0.5}"><b id="tSmoothV">${smoothName(opts.smooth ?? 0.5)}</b></div><p class="hint">把一段一段的直角修成圓滑曲線；碰撞、彈開這種大拐角會保留原樣。</p></div>`;
  for (const b of document.querySelectorAll(".styles button")) b.onclick = () => { snap(); t.style = b.dataset.s; changed(); };
  for (const b of document.querySelectorAll(".colors button")) b.onclick = () => { snap(); t.color = b.dataset.c; changed(); };
  {          // 色盤：拖動時即時預覽，放開才存（只記一次「上一步」）
    const ci = $("#tColor"); let snapped = false;
    ci.oninput = () => { if (!snapped) { snap(); snapped = true; } t.color = ci.value; ci.parentElement.style.setProperty("--cc", ci.value); draw(); };
    ci.onchange = () => { snapped = false; t.color = ci.value; changed(); };
  }
  $("#tSmooth").oninput = (e) => { opts.smooth = +e.target.value; $("#tSmoothV").textContent = smoothName(opts.smooth); draw(); clearTimeout(saveT); saveT = setTimeout(save, 800); };
  $("#tLen").oninput = (e) => { t.trail_sec = +e.target.value; $("#tLenV").textContent = t.trail_sec.toFixed(2) + " 秒"; draw(); clearTimeout(saveT); saveT = setTimeout(save, 800); };
  $("#tLenAll").onclick = () => { snap(); const v = trailSecOf(t); for (const o of T) o.trail_sec = v; changed(); toast("全部陀螺拖尾長度設為 " + v.toFixed(2) + " 秒"); };
  $("#tFix").onclick = () => setMode(mode === "fix" ? null : "fix");
  $("#tDelF").onclick = () => { snap(); t.pts.delete(curF); changed(true); };
  $("#tDelAfter").onclick = () => { snap(); for (const k of [...t.pts.keys()]) if (k >= curF) t.pts.delete(k); changed(true); };
  $("#tExtend").onclick = () => { const n = extendTo(t, curF); if (!n) return toast("這格已經有它了"); changed(true); toast("已延長 " + n + " 格，記得用拖曳校準把位置拉對"); };
  $("#tDelBefore").onclick = () => { snap(); for (const k of [...t.pts.keys()]) if (k <= curF) t.pts.delete(k); changed(true); };
  $("#tSplit").onclick = () => {
    snap(); const nt = { id: Math.max(...T.map((o) => o.id)) + 1, pts: new Map(), style: t.style, color: COLORS[T.length % COLORS.length], hidden: false };
    for (const [k, p] of [...t.pts]) if (k >= curF) { nt.pts.set(k, p); t.pts.delete(k); }
    if (!nt.pts.size) { undo.pop(); return toast("這格之後沒有軌跡可以拆"); }
    T.push(nt); sel = T.length - 1; changed(true); toast(`已拆出 #${sel + 1}`);
  };
  $("#tHide").onclick = () => { snap(); t.hidden = !t.hidden; changed(true); };
  $("#fixK").oninput = (e) => { fixK = +e.target.value; e.target.nextElementSibling.textContent = fixK + " 格"; };
  if ($("#tMerge")) $("#tMerge").onclick = () => {
    const to = +$("#mTo").value; snap();
    for (const [k, p] of t.pts) if (!T[to].pts.has(k)) T[to].pts.set(k, p);
    T.splice(sel, 1); sel = to > sel ? to - 1 : to; changed(true); toast("已合併");
  };
}
function setMode(m) {
  mode = m;
  $("#modeBadge").classList.toggle("hidden", !m);
  $("#modeBadge").textContent = m === "fix" ? `校準 #${sel + 1}：在畫面上拖到正確位置` : m === "addspark" ? "加火花：按住撞擊點，往噴的方向拖" : "";
  $("#spAdd").classList.toggle("on", m === "addspark");
  if (m) vid.pause();
  renderPanel(); draw();
}
function stateStr() { return JSON.stringify({ T: T.map((t) => ({ ...t, pts: [...t.pts], fixed: [...(t.fixed || [])] })), sel, spk, finishes }); }
function loadState(s) {
  const o = JSON.parse(s);
  T = o.T.map((t) => ({ ...t, pts: new Map(t.pts), fixed: new Set(t.fixed || []) })); sel = Math.min(o.sel, T.length - 1); spk = o.spk; finishes = o.finishes || [];
}
function snap() {
  undo.push(stateStr());
  if (undo.length > 60) undo.shift();
  redo.length = 0;          // 做了新的修改 → 「下一步」清空
  syncUndoBtns();
}
function doUndo() {
  const s = undo.pop(); if (!s) return toast("沒有可以回到的上一步");
  redo.push(stateStr()); loadState(s);
  changed(true, true); syncUndoBtns();
}
function doRedo() {
  const s = redo.pop(); if (!s) return toast("沒有下一步");
  undo.push(stateStr()); loadState(s);
  changed(true, true); syncUndoBtns();
}
function syncUndoBtns() { const u = $("#bUndo"), r = $("#bRedo"); if (u) u.disabled = !undo.length; if (r) r.disabled = !redo.length; }
$("#bUndo").onclick = doUndo; $("#bRedo").onclick = doRedo;
let saveT = null;
function changed(structural = false, fromUndo = false) {
  tlVer++; recomputeSparks(); renderChips(); renderPanel(); renderFinTab(); draw();
  clearTimeout(saveT); saveT = setTimeout(save, 800);
}
function editsBody() {
  return {
    tracks: T.map((t) => ({ id: t.id, style: t.style, color: t.color, hidden: t.hidden, trail_sec: t.trail_sec ?? null, fixed: [...(t.fixed || [])], pts: [...t.pts].sort((a, b) => a[0] - b[0]).map(([k, p]) => [k, +p[0].toFixed(1), +p[1].toFixed(1), +p[2].toFixed(1)]) })),
    sparks: opts.spark_on ? sparks : [], spk, opts, finishes,
  };
}
function save() {
  if (!JOB) return;
  if (LOCAL) return LDB.patch(JOB, { edits: editsBody(), last_active: Date.now() / 1000 }).catch((e) => toast(String(e.message || e)));
  fetch(API + `/api/job/${JOB}/edits`, withUser({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(editsBody()) })); }

// ---------------------------------------------------------------- 校準：在畫面上拖
function toCanvas(e) { const r = fx.getBoundingClientRect(); return [(e.clientX - r.left) * fx.width / r.width, (e.clientY - r.top) * fx.height / r.height]; }
function median(a) { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)] || D.r_med; }
function setPoint(t, f, x, y) {
  if (!t.fixed) t.fixed = new Set();
  const old = t.pts.get(f);
  if (old) {
    const dx = x - old[0], dy = y - old[1];
    // 前後各自的影響範圍：預設 fixK 格；中間碰到已經校準過的格就停在那裡（校好的位置不會再被拉走）
    let L = fixK + 1, R = fixK + 1;
    for (const a of t.fixed) { if (a < f && f - a < L) L = f - a; if (a > f && a - f < R) R = a - f; }
    for (let k = f - L + 1; k <= f + R - 1; k++) {
      const p = t.pts.get(k); if (!p) continue;
      const d = k - f, span = d < 0 ? L : R;
      const w = d === 0 ? 1 : 0.5 + 0.5 * Math.cos(Math.PI * Math.abs(d) / span);
      t.pts.set(k, [p[0] + dx * w, p[1] + dy * w, p[2]]);
    }
  } else {
    const r = median([...t.pts.values()].map((p) => p[2]));
    t.pts.set(f, [x, y, r]);
    const ks = [...t.pts.keys()].sort((a, b) => a - b), at = ks.indexOf(f);
    const lim = fps() * 1.0;
    for (const nb of [ks[at - 1], ks[at + 1]]) {          // 跟前後最近的點之間補直線
      if (nb === undefined || Math.abs(nb - f) > lim) continue;
      const a = Math.min(nb, f), b = Math.max(nb, f), pa = t.pts.get(a), pb = t.pts.get(b);
      for (let k = a + 1; k < b; k++) { const u = (k - a) / (b - a); t.pts.set(k, [pa[0] * (1 - u) + pb[0] * u, pa[1] * (1 - u) + pb[1] * u, pa[2] * (1 - u) + pb[2] * u]); }
    }
  }
  t.fixed.add(f);
}
let fixDrag = false, spDrag = null;
fx.onpointerdown = (e) => {
  const [x, y] = toCanvas(e);
  if (mode === "fix" && T[sel]) {
    vid.pause(); snap(); fixDrag = true; fx.setPointerCapture(e.pointerId);
    setPoint(T[sel], curF, x, y); draw(); return;
  }
  if (mode === "addspark") { vid.pause(); fx.setPointerCapture(e.pointerId); spDrag = { x, y, x2: x + 40, y2: y }; draw(); return; }
  // 一般模式：點陀螺＝選它
  let best = -1, bd = 1e9;
  T.forEach((t, n) => { const p = t.pts.get(curF); if (!p || t.hidden) return; const d = Math.hypot(p[0] - x, p[1] - y); if (d < p[2] * 1.8 && d < bd) { bd = d; best = n; } });
  if (best >= 0) { sel = best; switchTab("tBeys"); renderChips(); renderPanel(); draw(); }
};
fx.onpointermove = (e) => {
  const [x, y] = toCanvas(e);
  if (fixDrag) { setPoint(T[sel], curF, x, y); draw(); }
  else if (spDrag) { spDrag.x2 = x; spDrag.y2 = y; draw(); }
};
fx.onpointerup = () => {
  if (fixDrag) { fixDrag = false; changed(); }
  if (spDrag) {
    snap();
    const ang = Math.atan2(spDrag.y2 - spDrag.y, spDrag.x2 - spDrag.x) * 180 / Math.PI;
    spk.manual.push([curF, spDrag.x, spDrag.y, ang, spKind, 1.0]); spDrag = null; setMode(null); changed(); toast("已加" + (spKind === "A" ? "大爆" : "小爆") + "火花");
  }
};

// ---------------------------------------------------------------- 火花自動偵測（與 track_render.py 同邏輯）
function autoSparks() {
  // 使用者規則：大火花（A）＝爆擊（碰撞後一方被打飛很遠）；一般碰撞＝小火花（B）；貼著磨＝更小、更密的火花
  // 2026-12-17 使用者：小火花太容易觸發（只是靠近就出現）→ 收緊：
  //   真的貼在一起才算碰到（中心距離 ≤ 兩顆半徑和 × 0.95）
  //   一般碰撞還要「有反彈」：碰撞前後 3 格，至少一顆的速度向量改變夠大（擦身而過不算）
  //   磨擦要連續貼住 ≥ 4 格、兩顆都在動，才開始冒
  const res = [], last = {}, grind = {}, touchN = {}, r = D.r_med, vis = T.filter((t) => !t.hidden);
  const F = fps(), NFLY = Math.round(F * 0.3), GRIND = Math.max(2, Math.round(F / 6));
  const vel = (t, i, k = 3) => { const a = t.pts.get(i - k), b = t.pts.get(i); return a && b ? [(b[0] - a[0]) / k, (b[1] - a[1]) / k] : null; };
  const velAfter = (t, i, k = 3) => { const a = t.pts.get(i), b = t.pts.get(i + k); return a && b ? [(b[0] - a[0]) / k, (b[1] - a[1]) / k] : null; };
  const travel = (t, i) => { const a = t.pts.get(i); let m = 0; for (let k = 1; k <= NFLY; k++) { const b = t.pts.get(i + k); if (b) m = Math.max(m, Math.hypot(b[0] - a[0], b[1] - a[1])); } return m; };
  const bounce = (t, i) => { const v0 = vel(t, i), v1 = velAfter(t, i); return v0 && v1 ? Math.hypot(v1[0] - v0[0], v1[1] - v0[1]) / r : 0; };
  for (let i = 0; i < D.frames; i++) {
    const cur = vis.map((t) => [t, t.pts.get(i)]).filter((c) => c[1]);
    const seen = new Set();
    for (let a = 0; a < cur.length; a++) for (let b = a + 1; b < cur.length; b++) {
      const [ta, pa] = cur[a], [tb, pb] = cur[b], key = ta.id + "_" + tb.id;
      const dx = pb[0] - pa[0], dy = pb[1] - pa[1], dd = Math.hypot(dx, dy);
      if (dd > (pa[2] + pb[2]) * 0.95) continue;          // 沒貼在一起
      if (dd < (pa[2] + pb[2]) * 0.55) continue;          // 兩個圈幾乎疊在一起＝同一顆被追成兩個（實心陀螺不會互相重疊）→ 不是碰撞
      seen.add(key); touchN[key] = (touchN[key] || 0) + 1;
      const va = vel(ta, i) || [0, 0], vb = vel(tb, i) || [0, 0], sa = Math.hypot(...va), sb = Math.hypot(...vb);
      if (Math.max(sa, sb) < 0.12 * r) continue;          // 兩顆都幾乎沒在動（停住、被手拿著）
      const rvx = va[0] - vb[0], rvy = va[1] - vb[1];
      const nx = dx / Math.max(dd, 1e-3), ny = dy / Math.max(dd, 1e-3), closing = rvx * nx + rvy * ny, rel = Math.hypot(rvx, rvy) / r;
      const u = pa[2] / Math.max(pa[2] + pb[2], 1e-3), cx = pa[0] + dx * u, cy = pa[1] + dy * u;
      const hit = (closing > 0.25 * r || rel >= 0.2) && Math.max(bounce(ta, i), bounce(tb, i)) > 0.15;          // 衝上去＋真的有反彈
      if (hit && i - (last[key] ?? -99) >= 10) {
        // 爆擊＝被打飛：碰撞後速度「突然變快」很多（陀螺平常就跑很快，只看移動距離會太容易觸發）
        const gain = (t, s0) => { const v1 = velAfter(t, i); return v1 ? (Math.hypot(...v1) - s0) / r : 0; };
        const g = Math.max(gain(ta, sa), gain(tb, sb)), fly = Math.max(travel(ta, i), travel(tb, i)) / r;
        const ang = Math.hypot(rvx, rvy) > 0.5 ? (sa >= sb ? Math.atan2(rvy, rvx) : Math.atan2(-rvy, -rvx)) : Math.atan2(ny, nx);
        if (g > 0.3 && fly > 3) res.push([i, cx, cy, ang * 180 / Math.PI, "A", Math.min(1.3, 0.85 + g * 0.3)]);          // 爆擊
        else res.push([i, cx, cy, ang * 180 / Math.PI, "B", 0.85]);
        last[key] = i; grind[key] = i;
        continue;
      }
      if (touchN[key] >= 4 && Math.min(sa, sb) >= 0.05 * r && i - (grind[key] ?? -99) >= GRIND && i - (last[key] ?? -99) >= GRIND) {          // 貼著磨
        const side = (Math.floor(i / GRIND) % 2) ? 90 : -90;
        res.push([i, cx, cy, Math.atan2(ny, nx) * 180 / Math.PI + side, "B", 0.5]);
        grind[key] = i;
      }
    }
    for (const k in touchN) if (!seen.has(k)) touchN[k] = 0;          // 分開了 → 重新計算貼住的格數
  }
  return res;
}
function recomputeSparks() {
  const auto = autoSparks().filter((s) => !spk.off.some((f) => Math.abs(f - s[0]) <= 3));
  sparks = auto.concat(spk.manual).sort((a, b) => a[0] - b[0]);
  $("#spInfo").textContent = `目前 ${sparks.length} 個火花（大爆 ${sparks.filter((s) => s[4] === "A").length}、小爆 ${sparks.filter((s) => s[4] === "B").length}）`;
}
$("#spOn").onchange = (e) => { opts.spark_on = e.target.checked; changed(); };
$("#spSize").oninput = (e) => {
  opts.spark_sizes = { A: sparkSize("A"), B: sparkSize("B") };
  opts.spark_sizes[spKind] = +e.target.value; $("#spSizeV").textContent = opts.spark_sizes[spKind].toFixed(2);
  spDemo = { kind: spKind, until: performance.now() + 1500 }; demoTick();
  draw(); clearTimeout(saveT); saveT = setTimeout(save, 800);
};
for (const b of document.querySelectorAll("#spKinds button")) b.onclick = () => { spKind = b.dataset.k; syncSpKind(); };
function syncSpKind() {
  for (const b of document.querySelectorAll("#spKinds button")) b.classList.toggle("on", b.dataset.k === spKind);
  $("#spSizeL").textContent = (spKind === "A" ? "大爆" : "小爆") + "的大小";
  $("#spSize").value = sparkSize(spKind); $("#spSizeV").textContent = sparkSize(spKind).toFixed(2);
}
$("#spDel").onclick = () => {
  const near = sparks.filter((s) => curF >= s[0] - 2 && curF - s[0] < fps());
  if (!near.length) return toast("目前畫面沒有火花");
  snap();
  for (const s of near) {
    const mi = spk.manual.indexOf(s);
    if (mi >= 0) spk.manual.splice(mi, 1); else spk.off.push(s[0]);
  }
  changed(); toast(`已刪除 ${near.length} 個火花`);
};
$("#spAdd").onclick = () => setMode(mode === "addspark" ? null : "addspark");
$("#spReset").onclick = () => { snap(); spk = { off: [], manual: [] }; changed(); toast("已恢復自動偵測"); };
$("#spRedo").onclick = () => {
  snap(); const before = sparks.length;
  spk = { off: [], manual: spk.manual }; changed();
  toast(`已依目前的軌跡重新判定：${sparks.length} 個火花（原本 ${before} 個）`);
};
$("#trSec").oninput = (e) => { opts.trail_sec = +e.target.value; $("#trSecV").textContent = opts.trail_sec.toFixed(2) + " 秒"; draw(); clearTimeout(saveT); saveT = setTimeout(save, 800); };
$("#ringOn").onchange = (e) => { opts.ring = e.target.checked; clearTimeout(saveT); saveT = setTimeout(save, 800); };
function syncTrim() {
  const N = D ? D.frames : 0, info = $("#trInfo");
  if (!info) return;
  if (!opts.trim) { info.textContent = "完整影片 " + fmtS(N); $("#trClr").classList.add("hidden"); }
  else { const [a, b] = opts.trim; info.textContent = fmtS(a) + " ～ " + fmtS(b) + "（" + ((b - a) / fps()).toFixed(1) + " 秒）"; $("#trClr").classList.remove("hidden"); }
}
function fmtS(f) { const t = f / fps(); return Math.floor(t / 60) + ":" + (t % 60).toFixed(1).padStart(4, "0"); }
function setTrim(a, b) {
  const N = D.frames - 1;
  opts.trim = (a <= 0 && b >= N) ? null : [a, b];
  syncTrim(); draw(); clearTimeout(saveT); saveT = setTimeout(save, 800);
}
$("#trIn").onclick = () => { const N = D.frames - 1; let b = opts.trim ? opts.trim[1] : N; if (curF >= b) b = N; if (curF >= b) return toast("開頭要在結尾之前"); setTrim(curF, b); toast("開頭設在 " + fmtS(curF)); };
$("#trOut").onclick = () => { let a = opts.trim ? opts.trim[0] : 0; if (curF <= a) a = 0; if (curF <= a) return toast("結尾要在開頭之後"); setTrim(a, curF); toast("結尾設在 " + fmtS(curF)); };
$("#trClr").onclick = () => { setTrim(0, D.frames - 1); toast("已取消裁切"); };
function syncOpts() {
  syncTrim();
  $("#spOn").checked = opts.spark_on; syncSpKind();
  $("#trSec").value = opts.trail_sec; $("#trSecV").textContent = (+opts.trail_sec).toFixed(2) + " 秒"; $("#ringOn").checked = opts.ring;
}

// ---------------------------------------------------------------- 分頁
function switchTab(id) {
  for (const b of document.querySelectorAll(".tabs button")) b.classList.toggle("on", b.dataset.tab === id);
  for (const t of document.querySelectorAll(".tab")) t.classList.toggle("hidden", t.id !== id);
}
for (const b of document.querySelectorAll(".tabs button")) b.onclick = () => switchTab(b.dataset.tab);

// ---------------------------------------------------------------- 輸出
let exT = null;
$("#exportBtn").onclick = async () => {
  vid.pause(); setMode(null);
  if (LOCAL) {
    $("#exModal").classList.remove("hidden"); $("#exDone").classList.add("hidden");
    $("#exBar").style.width = "0%"; $("#exPct").textContent = "準備中…"; $("#exClose").textContent = "取消";
    save(); keepAwake(true);
    try {
      const blob = await localExport((s, p) => { $("#exBar").style.width = p + "%"; $("#exPct").textContent = s; });
      const a = $("#exLink"); if (a.href.startsWith("blob:")) URL.revokeObjectURL(a.href);
      a.href = URL.createObjectURL(blob); a.download = "BeyFX_" + ($("#eTitle").textContent || "video").replace(/\.[^.]+$/, "") + ".mp4";
      $("#exBar").style.width = "100%"; $("#exPct").textContent = "完成（" + (blob.size / 1048576).toFixed(0) + " MB）"; $("#exDone").classList.remove("hidden");
    } catch (e) { console.error(e); $("#exPct").textContent = "失敗：" + (e.message || e); }
    finally { keepAwake(false); $("#exClose").textContent = "關閉"; }
    return;
  }
  await api(`/api/job/${JOB}/export`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(editsBody()) });
  $("#exModal").classList.remove("hidden"); $("#exDone").classList.add("hidden");
  $("#exBar").style.width = "0%"; $("#exPct").textContent = "排隊中…";
  const tick = async () => {
    const s = await api(`/api/job/${JOB}`).catch(() => ({}));
    if (s.export_state === "done") {
      $("#exBar").style.width = "100%"; $("#exPct").textContent = "完成";
      $("#exLink").href = med(`/api/job/${JOB}/file/result.mp4?t=${Date.now()}`); $("#exDone").classList.remove("hidden"); return;
    }
    if (s.export_state === "error") { $("#exPct").textContent = "失敗：" + (s.error || ""); return; }
    $("#exBar").style.width = (s.export_pct || 0) + "%"; $("#exPct").textContent = Math.round(s.export_pct || 0) + "%";
    exT = setTimeout(tick, 1000);
  };
  tick();
};
$("#exClose").onclick = () => { clearTimeout(exT); if (LOCAL) exCancel = true; $("#exModal").classList.add("hidden"); };

$("#reAn").onclick = async () => {
  vid.pause();
  const st = (await jobStatus(JOB)) || {};
  openSetup({ jid: JOB, tops: st.tops || 2, split: st.split || 0, consent: st.consent, re: true });
};

// ---------------------------------------------------------------- 開始
document.addEventListener("keydown", (e) => {
  if ($("#editor").classList.contains("hidden") || e.target.tagName === "INPUT") return;
  if (e.key === " ") { e.preventDefault(); $("#bPlay").click(); }
  else if (e.key === "ArrowLeft") $("#bPrev").click();
  else if (e.key === "ArrowRight") $("#bNext").click();
  else if ((e.ctrlKey || e.metaKey) && e.key === "z") doUndo();
});
function boot() { if (location.hash.length > 1) openJob(location.hash.slice(1)); else goHome(); }
fetch("api.json?t=" + Date.now(), { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((j) => {
  if (j && j.api) API = String(j.api).replace(/\/$/, "");
  if (LOCAL) {          // 本機模式的說明文字；之前存著沒送出的訓練素材，開網頁時補送到雲端硬碟
    $("#terms").innerHTML = "影片不會上傳，分析和輸出都在你自己的裝置上進行；每支 3 分鐘以內。<br>影片暫存在這個瀏覽器，7 天沒動會自動清掉，輸出的成品請記得下載保存。";
    $("#anHint").innerHTML = "分析在你自己的裝置上進行：電腦大約跟影片差不多長，手機會久很多。<br>分析時請不要關掉這個分頁；手機請保持螢幕亮著、不要切到別的 App。";
    $("#suConsentTxt").innerHTML = "同意輸出時，把裁切範圍內的部分畫面和我校正後的陀螺位置傳回 BeyFX，用來改善自動追蹤（選填）。<small>只會傳部分畫面和陀螺位置，整支影片不會上傳。</small>";
    setTimeout(flushOutbox, 3000);
  }
  boot();
});

