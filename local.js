// BeyFX 本機模式（GitHub 網頁版）：分析、輸出都在玩家自己的裝置上跑，影片不上傳
// 2026-12-18 使用者指定改成用對方的設備運算。演算法對應 engine.py 的 analyze()/track()/fix_swaps()/group_tracks() 和 rail_detect.py，
// 改那邊的判斷要同步改這裡。訓練素材（同意才有）輸出時只把裁切範圍內的部分畫面＋校正後位置送到站長的 Google 雲端硬碟（DRIVE_URL）。
"use strict";
const LOCAL = location.hostname.endsWith("github.io") || /[?&]local=1/.test(location.search);
const LMAX_SEC = 180, LKEEP_DAYS = 7, AN_LONG = 960, AN_FPS_MAX = 30;

const lsleep = (ms) => new Promise((r) => setTimeout(r, ms));
function loadScript(src) { return new Promise((ok, no) => { const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = () => no(new Error("載入失敗：" + src)); document.head.appendChild(s); }); }
function medianOf(a) { if (!a.length) return NaN; const s = Float64Array.from(a).sort(); const n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; }
function mulberry(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function minKey(m) { let v = Infinity; for (const k of m.keys()) if (k < v) v = k; return v; }
function maxKey(m) { let v = -Infinity; for (const k of m.keys()) if (k > v) v = k; return v; }
const r1 = (x) => Math.round(x * 10) / 10;

// ---------------------------------------------------------------- 瀏覽器裡的資料庫（影片、分析結果、編輯都存在這台裝置）
const LDB = {
  db: null,
  open() {
    if (this.db) return Promise.resolve(this.db);
    return new Promise((ok, no) => {
      const r = indexedDB.open("beyfx", 1);
      r.onupgradeneeded = () => { const d = r.result; d.createObjectStore("jobs", { keyPath: "id" }); d.createObjectStore("outbox", { keyPath: "id" }); };
      r.onsuccess = () => ok((this.db = r.result)); r.onerror = () => no(r.error);
    });
  },
  async tx(store, mode, fn) {
    const d = await this.open();
    return new Promise((ok, no) => {
      const t = d.transaction(store, mode), q = fn(t.objectStore(store)); let res;
      if (q) q.onsuccess = () => { res = q.result; };
      t.oncomplete = () => ok(res);
      t.onerror = t.onabort = () => no(t.error && t.error.name === "QuotaExceededError" ? new Error("瀏覽器的儲存空間不夠，請先清掉一些舊影片") : (t.error || new Error("儲存失敗")));
    });
  },
  get(id, store = "jobs") { return this.tx(store, "readonly", (s) => s.get(id)); },
  put(rec, store = "jobs") { return this.tx(store, "readwrite", (s) => s.put(rec)); },
  del(id, store = "jobs") { return this.tx(store, "readwrite", (s) => s.delete(id)); },
  all(store = "jobs") { return this.tx(store, "readonly", (s) => s.getAll()); },
  async patch(id, o) { const r = await this.get(id); if (!r) return null; Object.assign(r, o); await this.put(r); return r; },
};
let LRUN = null;          // 目前在跑的分析 {id, stage, pct, err}

async function localJobs() {
  const all = await LDB.all().catch(() => []), now = Date.now() / 1000, res = [];
  for (const r of all) {
    if (now - (r.last_active || r.time) > LKEEP_DAYS * 86400 && !(LRUN && LRUN.id === r.id)) { LDB.del(r.id).catch(() => {}); continue; }          // 7 天沒動 → 清掉（省瀏覽器空間）
    res.push({ id: r.id, name: r.name, time: r.time, state: localState(r).state, thumb: r.thumbs && r.thumbs[0] ? r.thumbs[0] : null });
  }
  return res.sort((a, b) => b.time - a.time).slice(0, 20);
}
function localState(r) {
  if (LRUN && LRUN.id === r.id) return LRUN.err ? { state: "error", error: LRUN.err } : { state: "running", stage: LRUN.stage, pct: LRUN.pct };
  if (r.analysis) return { state: "ready" };
  if (r.tops == null) return { state: "setup" };
  return { state: "paused" };
}
async function localStatus(id) {
  const r = await LDB.get(id);
  if (!r) return null;
  const st = localState(r);
  if (st.state === "paused") {          // 有設定、還沒分析（或上次分析到一半關掉）→ 現在開始
    if (LRUN && !LRUN.err) return { state: "queued", stage: "等另一支影片分析完", pct: 0 };
    localStart(r); return { state: "running", stage: "準備中", pct: 0 };
  }
  return { ...st, tops: r.tops, split: r.split || 0, consent: !!r.consent, name: r.name };
}
async function localCreate(file) {
  const id = Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, "0")).join("");
  const t = Date.now() / 1000;
  await LDB.put({ id, name: file.name, time: t, last_active: t, file, tops: null });
  try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) {}
  return id;
}
let wakeLock = null;
async function keepAwake(on) {
  try {
    if (on && !wakeLock && navigator.wakeLock) wakeLock = await navigator.wakeLock.request("screen");
    if (!on && wakeLock) { wakeLock.release(); wakeLock = null; }
  } catch (e) {}
}
function localStart(r) {
  LRUN = { id: r.id, stage: "準備中", pct: 0, err: null };
  keepAwake(true);
  localAnalyze(r, (s, p) => { LRUN.stage = s; LRUN.pct = p; }).then(async (res) => {
    await LDB.patch(r.id, { analysis: res.data, thumbs: res.thumbs, edits: null, last_active: Date.now() / 1000 });
    LRUN = null; keepAwake(false);
  }).catch((e) => { console.error(e); LRUN.err = String((e && e.message) || e); keepAwake(false); });
}

// ---------------------------------------------------------------- 讀影片：mp4/mov 用 WebCodecs 硬體解碼（快）；其他格式用 <video> 一格一格跳（慢）
async function topBoxes(file) {
  const out = []; let off = 0;
  while (off + 8 <= file.size && out.length < 64) {
    const dv = new DataView(await file.slice(off, off + 16).arrayBuffer());
    let size = dv.getUint32(0); const type = String.fromCharCode(dv.getUint8(4), dv.getUint8(5), dv.getUint8(6), dv.getUint8(7));
    if (size === 1) size = Number(dv.getBigUint64(8)); else if (size === 0) size = file.size - off;
    if (size < 8) break;
    out.push({ type, off, size }); off += size;
  }
  return out;
}
function boxDesc(entry) {
  const box = entry.avcC || entry.hvcC || entry.vpcC || entry.av1C;
  if (!box) return undefined;
  const st = new DataStream(undefined, 0, DataStream.BIG_ENDIAN); box.write(st);
  return new Uint8Array(st.buffer, 8);
}
function aacDesc(entry) {
  try { const d = entry.esds.esd.descs[0].descs[0].data; return d ? new Uint8Array(d) : undefined; } catch (e) { return undefined; }
}
async function demux(file) {
  if (!window.MP4Box) await loadScript("vendor/mp4box.all.min.js");
  const boxes = await topBoxes(file);
  if (!boxes.some((b) => b.type === "moov")) return null;
  const parts = [];
  for (const b of boxes) if (b.type === "ftyp" || b.type === "moov") parts.push(await file.slice(b.off, b.off + b.size).arrayBuffer());
  const buf = new Uint8Array(parts.reduce((s, p) => s + p.byteLength, 0)); let o = 0;
  for (const p of parts) { buf.set(new Uint8Array(p), o); o += p.byteLength; }          // 只餵 ftyp＋moov（樣本位置表裡是整個檔案的絕對位置，資料之後直接從檔案讀）
  const mp4 = MP4Box.createFile(); let info = null;
  mp4.onReady = (i) => { info = i; }; mp4.onError = () => {};
  const ab = buf.buffer; ab.fileStart = 0; mp4.appendBuffer(ab); mp4.flush();
  if (!info || !info.videoTracks.length) return null;
  const vt = info.videoTracks[0], vtrak = mp4.getTrackById(vt.id), ts = vtrak.mdia.mdhd.timescale;
  const S = (vtrak.samples || []).map((s) => ({ off: s.offset, size: s.size, t: s.cts / ts, dts: s.dts / ts, dur: s.duration / ts, key: !!s.is_sync }));
  if (!S.length) return null;
  const t0 = Math.min(...S.slice(0, 64).map((s) => s.t));
  for (const s of S) s.t -= t0;
  const m = vt.matrix || [65536, 0, 0, 0, 65536, 0, 0, 0, 0];
  const rot = ((Math.round(Math.atan2(m[1], m[0]) * 180 / Math.PI) % 360) + 360) % 360;
  const desc = boxDesc(vtrak.mdia.minf.stbl.stsd.entries[0]);
  const vcfg = { codec: vt.codec.startsWith("avc1") || vt.codec.startsWith("hvc1") || vt.codec.startsWith("hev1") || vt.codec.startsWith("vp09") || vt.codec.startsWith("av01") ? vt.codec : vt.codec, codedWidth: vt.video.width, codedHeight: vt.video.height, description: desc };
  let ok = false;
  try { ok = window.VideoDecoder && (await VideoDecoder.isConfigSupported(vcfg)).supported; } catch (e) { ok = false; }
  const end = Math.max(...S.slice(-64).map((s) => s.t + s.dur));
  const res = { file, S, rot, vcfg, ok, fps: S.length / Math.max(0.1, end), dur: end, cw: vt.video.width, ch: vt.video.height, audio: null };
  if (info.audioTracks.length) {
    const at = info.audioTracks[0], atrak = mp4.getTrackById(at.id), ats = atrak.mdia.mdhd.timescale;
    res.audio = {
      cfg: { codec: at.codec, sampleRate: at.audio.sample_rate, numberOfChannels: at.audio.channel_count, description: aacDesc(atrak.mdia.minf.stbl.stsd.entries[0]) },
      S: (atrak.samples || []).map((s) => ({ off: s.offset, size: s.size, t: s.cts / ats - t0, dur: s.duration / ats })),
    };
  }
  return res;
}
// 一次讀一批連續樣本的資料（少呼叫幾次檔案讀取）
async function readSamples(file, list) {
  const lo = Math.min(...list.map((s) => s.off)), hi = Math.max(...list.map((s) => s.off + s.size));
  if (hi - lo < 24 << 20) { const b = new Uint8Array(await file.slice(lo, hi).arrayBuffer()); return list.map((s) => b.subarray(s.off - lo, s.off - lo + s.size)); }
  const out = []; for (const s of list) out.push(new Uint8Array(await file.slice(s.off, s.off + s.size).arrayBuffer())); return out;
}
// 手機直拍的影片要轉正（跟 <video> 播放時一樣的方向）
function drawRot(c, src, rot, W, H) {
  c.save();
  if (rot === 90) { c.translate(W, 0); c.rotate(Math.PI / 2); c.drawImage(src, 0, 0, H, W); }
  else if (rot === 180) { c.translate(W, H); c.rotate(Math.PI); c.drawImage(src, 0, 0, W, H); }
  else if (rot === 270) { c.translate(0, H); c.rotate(-Math.PI / 2); c.drawImage(src, 0, 0, H, W); }
  else c.drawImage(src, 0, 0, W, H);
  c.restore();
}
// 依固定幀率逐格交給 cb(畫面, 格號)：第 a～b 格（含）。畫面＝VideoFrame（要自己轉正）或 <video>（已轉正）
async function readFrames(dm, file, FPS, a, b, cb, stop = () => false) {
  if (dm && dm.ok) return readFramesWC(dm, FPS, a, b, cb, stop);
  return readFramesVideo(file, FPS, a, b, cb, stop);
}
async function readFramesWC(dm, FPS, a, b, cb, stop) {
  const S = dm.S, tA = a / FPS;
  let k = 0;
  for (let j = 0; j < S.length; j++) if (S[j].key && S[j].dts <= tA + 1e-6 && S[j].t <= tA + 1e-6) k = j;
  const q = []; let err = null;
  const dec = new VideoDecoder({ output: (f) => q.push(f), error: (e) => { err = e; } });
  dec.configure({ codec: dm.vcfg.codec, codedWidth: dm.vcfg.codedWidth, codedHeight: dm.vcfg.codedHeight, description: dm.vcfg.description });
  let i = a, prev = null, flushed = false, flushDone = false;
  const take = async (cur) => {          // 最近鄰：每個目標時間取最接近的那張解碼畫面
    if (!prev) { prev = cur; return; }
    const pt = prev.timestamp / 1e6, ct = cur ? cur.timestamp / 1e6 : Infinity;
    while (i <= b) {
      const ti = i / FPS;
      if (cur && ti > ct) break;
      await cb(!cur || ti - pt < ct - ti ? prev : cur, i);
      i++;
    }
    prev.close(); prev = cur;
  };
  try {
    while (i <= b && !stop()) {
      if (err) throw err;
      if (!flushed && dec.decodeQueueSize < 6 && q.length < 6) {
        // 不能 await flush：手上還握著沒處理的畫面時，解碼器的畫面空間滿了會互等卡死
        if (k >= S.length) { flushed = true; dec.flush().then(() => { flushDone = true; }, (e) => { err = e; }); continue; }
        else {
          const batch = S.slice(k, k + 12); k += batch.length;
          const data = await readSamples(dm.file, batch);
          batch.forEach((s, n) => dec.decode(new EncodedVideoChunk({ type: s.key ? "key" : "delta", timestamp: Math.round((s.t) * 1e6), duration: Math.round(s.dur * 1e6), data: data[n] })));
          continue;
        }
      }
      if (q.length) { q.sort((x, y) => x.timestamp - y.timestamp); await take(q.shift()); continue; }
      if (flushDone) { if (prev) await take(null); break; }
      await lsleep(1);
    }
  } finally {
    for (const f of q) f.close(); if (prev) prev.close();
    try { dec.close(); } catch (e) {}
  }
}
async function readFramesVideo(file, FPS, a, b, cb, stop) {
  const v = document.createElement("video"), u = URL.createObjectURL(file);
  v.muted = true; v.playsInline = true; v.preload = "auto"; v.src = u;
  await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = () => no(new Error("這個瀏覽器讀不了這支影片")); });
  try {
    for (let i = a; i <= b && !stop(); i++) {
      const t = Math.min(v.duration - 0.01, (i + 0.5) / FPS);
      await new Promise((ok) => { const h = () => { v.removeEventListener("seeked", h); ok(); }; v.addEventListener("seeked", h); v.currentTime = t; });
      await cb(v, i);
    }
  } finally { URL.revokeObjectURL(u); }
}
// 只解每段的關鍵格（約每 0.5 秒一張）：認戰鬥盤＋抽背景用，很快
async function readKeyFrames(dm, file, step, cb) {
  if (!(dm && dm.ok)) {
    const v = document.createElement("video"), u = URL.createObjectURL(file);
    v.muted = true; v.preload = "auto"; v.src = u;
    await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = () => no(new Error("這個瀏覽器讀不了這支影片")); });
    for (let t = 0; t < v.duration; t += step) { await new Promise((ok) => { const h = () => { v.removeEventListener("seeked", h); ok(); }; v.addEventListener("seeked", h); v.currentTime = t; }); await cb(v, t); }
    URL.revokeObjectURL(u); return;
  }
  let keys = dm.S.filter((s) => s.key), last = -1e9;
  const pick = [];
  for (const s of keys.sort((x, y) => x.t - y.t)) if (s.t - last >= step * 0.9) { pick.push(s); last = s.t; }
  if (pick.length < Math.min(8, dm.dur / step)) {          // 關鍵格太少（很久才一張）→ 改成每 step 秒完整解一張
    const FPSr = 1 / step; let n = 0;
    return readFramesWC(dm, FPSr, 0, Math.floor(dm.dur * FPSr) - 1, async (f, i) => { await cb(f, i * step); n++; }, () => false);
  }
  const q = []; let err = null;
  const dec = new VideoDecoder({ output: (f) => q.push(f), error: (e) => { err = e; } });
  dec.configure({ codec: dm.vcfg.codec, codedWidth: dm.vcfg.codedWidth, codedHeight: dm.vcfg.codedHeight, description: dm.vcfg.description });
  try {
    for (let j = 0; j < pick.length; j += 4) {
      if (err) throw err;
      const batch = pick.slice(j, j + 4), data = await readSamples(dm.file, batch);
      batch.forEach((s, n) => dec.decode(new EncodedVideoChunk({ type: "key", timestamp: Math.round(s.t * 1e6), data: data[n] })));
      await dec.flush();
      q.sort((x, y) => x.timestamp - y.timestamp);
      while (q.length) { const f = q.shift(); await cb(f, f.timestamp / 1e6); f.close(); }
    }
  } finally { for (const f of q) f.close(); try { dec.close(); } catch (e) {} }
}
function videoInfo(file) {
  return new Promise((ok) => {
    const v = document.createElement("video"), u = URL.createObjectURL(file);
    const done = (x) => { URL.revokeObjectURL(u); ok(x); };
    v.preload = "metadata"; v.muted = true;
    v.onloadedmetadata = () => done(isFinite(v.duration) && v.videoWidth ? { dur: v.duration, w: v.videoWidth, h: v.videoHeight } : null);
    v.onerror = () => done(null); setTimeout(() => done(null), 10000); v.src = u;
  });
}

// ---------------------------------------------------------------- 程式庫（第一次分析才下載）
let cvReady = null, ortSess = null;
function loadCV() {
  if (!cvReady) cvReady = (async () => {
    await loadScript("vendor/opencv.js");
    if (window.cv instanceof Promise) window.cv = await window.cv;
    else if (!(window.cv && window.cv.Mat)) await new Promise((r) => { window.cv.onRuntimeInitialized = r; });
  })();
  return cvReady;
}
async function loadORT(prog) {
  if (ortSess) return ortSess;
  if (!window.ort) await loadScript("vendor/ort.webgpu.min.js");
  ort.env.wasm.wasmPaths = new URL("vendor/", location.href).href;
  if (!self.crossOriginIsolated) ort.env.wasm.numThreads = 1;
  // 模型 38MB：顯示下載進度（之後瀏覽器會快取）
  const r = await fetch("models/bey.onnx");
  if (!r.ok) throw new Error("下載追蹤模型失敗");
  const total = +r.headers.get("content-length") || 38e6, rd = r.body.getReader(), parts = []; let got = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; prog && prog(Math.min(1, got / total)); }
  const model = new Uint8Array(got); let o = 0; for (const p of parts) { model.set(p, o); o += p.length; }
  const eps = navigator.gpu ? [["webgpu"], ["wasm"]] : [["wasm"]];
  let last = null;
  for (const ep of eps) {
    try { ortSess = await ort.InferenceSession.create(model, { executionProviders: ep, graphOptimizationLevel: "all" }); ortSess._ep = ep[0]; return ortSess; } catch (e) { last = e; console.warn("ORT", ep, e); }
  }
  throw last || new Error("追蹤模型載入失敗");
}

// ---------------------------------------------------------------- 戰鬥盤加速軌道（rail_detect.py 移植）
function hsvArrays(img) {          // OpenCV 8 位元慣例：H 0～179、S/V 0～255
  const d = img.data, n = img.width * img.height, H = new Uint8Array(n), S = new Uint8Array(n), V = new Uint8Array(n);
  for (let p = 0, j = 0; p < n; p++, j += 4) {
    const r = d[j], g = d[j + 1], b = d[j + 2], v = Math.max(r, g, b), mn = Math.min(r, g, b), df = v - mn;
    V[p] = v; S[p] = v ? Math.round(255 * df / v) : 0;
    let h = 0;
    if (df) { h = v === r ? 60 * (g - b) / df : v === g ? 120 + 60 * (b - r) / df : 240 + 60 * (r - g) / df; if (h < 0) h += 360; }
    H[p] = Math.round(h / 2) % 180;
  }
  return { H, S, V, w: img.width, h: img.height };
}
function hueHist(hsv) {
  const hist = new Float64Array(180);
  for (let p = 0; p < hsv.H.length; p++) if (hsv.S[p] > 90 && hsv.V[p] > 60) hist[hsv.H[p]]++;
  const sm = new Float64Array(180);
  for (let k = 0; k < 180; k++) { let s = 0; for (let d = -3; d <= 3; d++) s += hist[(k + d + 180) % 180]; sm[k] = s / 7; }
  return sm;
}
function railMask(hsv, peak) {
  let cnt = 0; for (let p = 0; p < hsv.H.length; p++) if (hsv.S[p] > 90 && hsv.V[p] > 60) cnt++;
  if (cnt < 200) return null;
  if (peak == null) { const h = hueHist(hsv); peak = 0; for (let k = 1; k < 180; k++) if (h[k] > h[peak]) peak = k; }
  const { w, h } = hsv, m = new cv.Mat(h, w, cv.CV_8UC1), md = m.data;
  for (let p = 0; p < w * h; p++) { const dh0 = Math.abs(hsv.H[p] - peak), dh = Math.min(dh0, 180 - dh0); md[p] = dh <= 14 && hsv.S[p] > 60 && hsv.V[p] > 50 ? 255 : 0; }
  const k5 = cv.Mat.ones(5, 5, cv.CV_8U); cv.morphologyEx(m, m, cv.MORPH_CLOSE, k5); k5.delete();
  const lab = new cv.Mat(), st = new cv.Mat(), ce = new cv.Mat(), n = cv.connectedComponentsWithStats(m, lab, st, ce);
  let res = null;
  if (n > 1) {
    let best = 1, ba = -1;
    for (let l = 1; l < n; l++) { const a = st.intAt(l, cv.CC_STAT_WIDTH) * st.intAt(l, cv.CC_STAT_HEIGHT); if (a > ba) { ba = a; best = l; } }
    const full = Uint8Array.from(m.data), L = lab.data32S, main = [];
    for (let p = 0; p < w * h; p++) if (L[p] === best) main.push(p % w, (p / w) | 0);
    const fpts = []; for (let p = 0; p < w * h; p++) if (full[p]) fpts.push(p % w, (p / w) | 0);
    res = { main: Float32Array.from(main), full: Float32Array.from(fpts), peak };
  }
  m.delete(); lab.delete(); st.delete(); ce.delete();
  return res;
}
function fitEll(pts) {          // pts: Float32Array [x0,y0,x1,y1...] → [cx,cy,w,h,ang]（同 cv2.fitEllipse）
  const mat = cv.matFromArray(pts.length / 2, 1, cv.CV_32FC2, Array.from(pts));
  try { const e = cv.fitEllipse(mat); return [e.center.x, e.center.y, e.size.width, e.size.height, e.angle]; } catch (er) { return null; } finally { mat.delete(); }
}
function ellNorm(pts, e) {
  const [cx, cy, w, h, ang] = e, a = ang * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a), n = pts.length / 2, R = new Float32Array(n), TH = new Float32Array(n);
  for (let j = 0; j < n; j++) { const x = pts[2 * j] - cx, y = pts[2 * j + 1] - cy, xr = (x * ca + y * sa) / (w / 2), yr = (-x * sa + y * ca) / (h / 2); R[j] = Math.hypot(xr, yr); TH[j] = Math.atan2(yr, xr); }
  return [R, TH];
}
function subsample(pts, max, rnd) {
  const n = pts.length / 2; if (n <= max) return pts;
  const idx = new Uint32Array(n); for (let j = 0; j < n; j++) idx[j] = j;
  for (let j = 0; j < max; j++) { const r = j + Math.floor(rnd() * (n - j)); const t = idx[j]; idx[j] = idx[r]; idx[r] = t; }
  const out = new Float32Array(max * 2); for (let j = 0; j < max; j++) { out[2 * j] = pts[2 * idx[j]]; out[2 * j + 1] = pts[2 * idx[j] + 1]; }
  return out;
}
const ransacRnd = mulberry(1);
function ellRansac(pts, iters = 400, tol = 0.035) {
  const n = pts.length / 2;
  if (n < 12) return null;
  let best = null, bestN = -1;
  const sub = new Float32Array(12);
  for (let it = 0; it < iters; it++) {
    const pick = new Set(); while (pick.size < 6) pick.add(Math.floor(ransacRnd() * n));
    let j = 0; for (const p of pick) { sub[j++] = pts[2 * p]; sub[j++] = pts[2 * p + 1]; }
    const e = fitEll(sub);
    if (!e || !(e[2] >= 20 && e[3] >= 20) || !isFinite(e[0])) continue;
    const [R] = ellNorm(pts, e); let c = 0; for (let q = 0; q < n; q++) if (Math.abs(R[q] - 1) < tol) c++;
    if (c > bestN) { bestN = c; best = e; }
  }
  if (!best) return null;
  if (bestN < 6) return { e: best, inl: bestN / n };
  let [R] = ellNorm(pts, best); const inl = [];
  for (let q = 0; q < n; q++) if (Math.abs(R[q] - 1) < tol) inl.push(pts[2 * q], pts[2 * q + 1]);
  const e2 = fitEll(Float32Array.from(inl)) || best;
  [R] = ellNorm(pts, e2); let c = 0; for (let q = 0; q < n; q++) if (Math.abs(R[q] - 1) < tol) c++;
  return { e: e2, inl: c / n };
}
function coverageOf(pts, e) {
  const [, TH] = ellNorm(pts, e), cnt = new Uint32Array(72);
  for (let j = 0; j < TH.length; j++) cnt[(((Math.floor((TH[j] + Math.PI) / (2 * Math.PI) * 72)) % 72) + 72) % 72]++;
  let c = 0; for (let b = 0; b < 72; b++) if (cnt[b] > 5) c++;
  return c / 72;
}
function band(pts, e, lo, hi) {
  const [R] = ellNorm(pts, e), out = [];
  for (let j = 0; j < R.length; j++) if (R[j] > lo && R[j] < hi) out.push(pts[2 * j], pts[2 * j + 1]);
  return Float32Array.from(out);
}
function analyzeHue(hsv, hue) {
  const m = railMask(hsv, hue); if (!m) return null;
  let r = ellRansac(subsample(m.main, 6000, ransacRnd)); if (!r) return null;
  let pts = band(m.full, r.e, 0.62, 1.15);
  pts = subsample(pts, 8000, ransacRnd);
  const r2 = ellRansac(pts); if (r2) r = r2;
  return { hue: m.peak, e: r.e, inliers: r.inl, coverage: coverageOf(pts, r.e) };
}
function railAnalyze(hsv) {
  const h = hueHist(hsv), peaks = [];
  for (let n = 0; n < 4; n++) { let k = 0; for (let j = 1; j < 180; j++) if (h[j] > h[k]) k = j; if (h[k] <= 0) break; peaks.push(k); for (let d = -15; d <= 15; d++) h[(k + d + 180) % 180] = 0; }
  let best = null; const mn = Math.min(hsv.w, hsv.h), mx = Math.max(hsv.w, hsv.h);
  for (const hue of peaks) {
    const res = analyzeHue(hsv, hue); if (!res) continue;
    const [, , w, hh] = res.e;
    if (Math.min(w, hh) < 0.18 * mn || Math.max(w, hh) > 1.6 * mx || Math.min(w, hh) / Math.max(w, hh) < 0.25) continue;
    res.score = res.coverage * (0.4 + res.inliers);
    if (!best || res.score > best.score) best = res;
  }
  return best;
}
function railTrackFast(hsv, hue, prev) {
  const m = railMask(hsv, hue); if (!m) return null;
  let pts = band(m.full, prev, 0.75, 1.25);
  if (pts.length / 2 < 50) return null;
  pts = subsample(pts, 4000, mulberry(0));
  const r = ellRansac(pts, 60); if (!r) return null;
  const [cx, cy, w, h] = r.e, [pcx, pcy, pw, ph] = prev;
  if (Math.abs(Math.max(w, h) / Math.max(pw, ph) - 1) > 0.25 || Math.hypot(cx - pcx, cy - pcy) > 0.25 * Math.max(pw, ph)) return null;
  return { hue, e: r.e, inliers: r.inl, coverage: coverageOf(pts, r.e) };
}
function ellR(x, y, e) {
  const [cx, cy, w, h, ang] = e, a = ang * Math.PI / 180, dx = x - cx, dy = y - cy;
  return Math.hypot((dx * Math.cos(a) + dy * Math.sin(a)) / (w / 2), (-dx * Math.sin(a) + dy * Math.cos(a)) / (h / 2));
}

// ---------------------------------------------------------------- 陀螺顏色特徵（engine.appearance）
function appearanceRGBA(d, cw, ch, cx, cy, r) {
  const rr = Math.max(3, Math.trunc(r * 0.75)), x0 = Math.max(0, Math.trunc(cx) - rr), y0 = Math.max(0, Math.trunc(cy) - rr);
  const x1 = Math.min(cw, Math.trunc(cx) + rr), y1 = Math.min(ch, Math.trunc(cy) + rr);
  if (x1 <= x0 || y1 <= y0) return null;
  const f = new Float32Array(16);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    if ((x - cx) ** 2 + (y - cy) ** 2 > rr * rr) continue;
    const j = (y * cw + x) * 4, R = d[j], G = d[j + 1], B = d[j + 2], v = Math.max(R, G, B), mn = Math.min(R, G, B), df = v - mn;
    const s = v ? Math.round(255 * df / v) : 0;
    if (s > 70 && v > 50) {
      let h = v === R ? 60 * (G - B) / df : v === G ? 120 + 60 * (B - R) / df : 240 + 60 * (R - G) / df; if (h < 0) h += 360;
      f[Math.min(11, Math.trunc((Math.round(h / 2) % 180) / 15))] += s / 255;
    } else f[12 + Math.min(3, Math.trunc(v / 64))] += 0.6;
  }
  let t = 0; for (const x of f) t += x;
  if (!(t > 0)) return null;
  for (let k = 0; k < 16; k++) f[k] /= t;
  return f;
}
const fdist = (u, v) => { let s = 0; for (let k = 0; k < u.length; k++) s += Math.abs(u[k] - v[k]); return 0.5 * s; };
function fmean(list, w) {
  const o = new Float32Array(list[0].length); let ws = 0;
  list.forEach((f, n) => { const wt = w ? w[n] : 1; ws += wt; for (let k = 0; k < o.length; k++) o[k] += f[k] * wt; });
  for (let k = 0; k < o.length; k++) o[k] /= ws; return o;
}

// ---------------------------------------------------------------- 分析主流程（engine.analyze）
async function localAnalyze(rec, prog) {
  const file = rec.file, maxt = (rec.tops || 2) + (rec.split || 0);
  prog("準備中", 0);
  const vi = await videoInfo(file);
  if (!vi) throw new Error("這個瀏覽器讀不了這支影片（可能是 HEVC 格式），請改用電腦版 Chrome／Edge，或把影片轉成 H.264");
  const dm = await demux(file).catch((e) => { console.warn(e); return null; });
  const FPS = Math.min(AN_FPS_MAX, Math.round(dm ? dm.fps : 30)) || 30;
  const sc = AN_LONG / Math.max(vi.w, vi.h), W = Math.round(vi.w * sc / 2) * 2, H = Math.round(vi.h * sc / 2) * 2;
  const dur = dm ? Math.min(dm.dur, vi.dur + 0.05) : vi.dur, nfr = Math.floor(dur * FPS);
  const rot = dm ? dm.rot : 0;
  const draw = (c, src, w, h) => { if (src instanceof HTMLVideoElement) c.drawImage(src, 0, 0, w, h); else drawRot(c, src, rot, w, h); };
  prog("下載分析工具（第一次比較久）", 1);
  const libs = Promise.all([loadCV(), loadORT((p) => prog("下載追蹤模型（第一次比較久）", 1 + 4 * p))]);
  const sess = (await libs)[1];
  // 1. 戰鬥盤：每 0.5 秒一次＋背景抽樣
  prog("認識戰鬥盤", 5);
  const small = document.createElement("canvas"); small.width = W / 2; small.height = H / 2;
  const sctx = small.getContext("2d", { willReadFrequently: true });
  const big = document.createElement("canvas"); big.width = W; big.height = H;
  const bctx = big.getContext("2d", { willReadFrequently: true });
  const rails = [], samp = []; let hue = null, prev = null, nk = 0;
  const totalK = Math.max(1, dur * 2);
  await readKeyFrames(dm, file, 0.5, async (src, t) => {
    draw(sctx, src, W / 2, H / 2);
    const hsv = hsvArrays(sctx.getImageData(0, 0, W / 2, H / 2));
    let r = null;
    try { if (hue != null && prev) r = railTrackFast(hsv, hue, prev); if (!r) r = railAnalyze(hsv); } catch (e) { r = null; }
    if (r && r.coverage > 0.45) { hue = r.hue; prev = r.e; const [cx, cy, ew, eh, ang] = r.e; rails.push([Math.trunc(t * FPS), [cx * 2, cy * 2, ew * 2, eh * 2, ang]]); }
    draw(bctx, src, W, H);
    const id = bctx.getImageData(0, 0, W, H).data, rgb = new Uint8Array(W * H * 3);
    for (let p = 0, j = 0; p < W * H; p++, j += 4) { rgb[3 * p] = id[j]; rgb[3 * p + 1] = id[j + 1]; rgb[3 * p + 2] = id[j + 2]; }
    samp.push(rgb); if (samp.length > 80) { for (let j = samp.length - 1; j > 0; j -= 2) samp.splice(j, 1); }          // 太多就隔一張丟一張（記憶體）
    if (++nk % 4 === 0) prog("認識戰鬥盤", 5 + 5 * Math.min(1, nk / totalK));
  });
  rails.sort((x, y) => x[0] - y[0]);
  const smp = samp.filter((_, j) => j % Math.max(1, Math.floor(samp.length / 40)) === 0).slice(0, 40);
  let bg = null;
  if (smp.length) {          // 背景＝抽樣畫面逐點取中位數
    bg = new Uint8Array(W * H * 3); const col = new Uint8Array(smp.length), n = smp.length;
    for (let p = 0; p < W * H * 3; p++) { for (let s = 0; s < n; s++) col[s] = smp[s][p]; col.sort(); bg[p] = n % 2 ? col[(n - 1) >> 1] : (col[n / 2 - 1] + col[n / 2]) >> 1; }
  }
  samp.length = 0;
  const ell = rails.length ? rails[rails.length >> 1][1] : null;
  const ellAt = (i) => { if (!rails.length) return null; let b = rails[0], bd = Infinity; for (const q of rails) { const d = Math.abs(q[0] - i); if (d < bd) { bd = d; b = q; } } return b[1]; };
  const cropBox = (e) => {
    if (!e) return [0, 0, W, H];
    const a = e[4] * Math.PI / 180;
    const hx = Math.hypot(e[2] / 2 * Math.cos(a), e[3] / 2 * Math.sin(a)) * 1.22, hy = Math.hypot(e[2] / 2 * Math.sin(a), e[3] / 2 * Math.cos(a)) * 1.22;
    return [Math.max(0, Math.trunc(e[0] - hx)), Math.max(0, Math.trunc(e[1] - hy)), Math.min(W, Math.trunc(e[0] + hx)), Math.min(H, Math.trunc(e[1] + hy))];
  };
  let side = rails.length ? Math.max(...rails.map((q) => { const b = cropBox(q[1]); return Math.max(b[2] - b[0], b[3] - b[1]); })) : Math.max(W, H);
  side = Math.trunc(Math.min(960, Math.max(320, Math.floor((side + 31) / 32) * 32)));
  // 2. 逐格偵測
  const inC = document.createElement("canvas"); inC.width = side; inC.height = side;
  const ictx = inC.getContext("2d", { willReadFrequently: true });
  const tensor = new Float32Array(3 * side * side), dets = [], radii = [];
  const t0 = performance.now();
  await readFrames(dm, file, FPS, 0, nfr - 1, async (src, i) => {
    draw(bctx, src, W, H);
    const e = ellAt(i), [x0, y0, x1, y1] = cropBox(e), cw = x1 - x0, ch = y1 - y0;
    const s = side / Math.max(cw, ch), nw = Math.round(cw * s), nh = Math.round(ch * s), px = Math.round((side - nw) / 2 - 0.1), py = Math.round((side - nh) / 2 - 0.1);
    ictx.fillStyle = "rgb(114,114,114)"; ictx.fillRect(0, 0, side, side);
    ictx.drawImage(big, x0, y0, cw, ch, px, py, nw, nh);
    const im = ictx.getImageData(0, 0, side, side).data, A = side * side;
    for (let p = 0, j = 0; p < A; p++, j += 4) { tensor[p] = im[j] / 255; tensor[A + p] = im[j + 1] / 255; tensor[2 * A + p] = im[j + 2] / 255; }
    const out = await sess.run({ images: new ort.Tensor("float32", tensor, [1, 3, side, side]) });
    const o = out.output0, od = o.data, N = o.dims[2], boxes = [];
    for (let a = 0; a < N; a++) { const sc = od[4 * N + a]; if (sc >= 0.25) boxes.push([od[a], od[N + a], od[2 * N + a], od[3 * N + a], sc]); }
    if (o.dispose) o.dispose();
    boxes.sort((u, v) => v[4] - u[4]);
    const kept = [];
    for (const b of boxes) {          // NMS（IoU 0.7，同 ultralytics 預設）
      let ok = true;
      for (const k of kept) {
        const ix = Math.max(0, Math.min(b[0] + b[2] / 2, k[0] + k[2] / 2) - Math.max(b[0] - b[2] / 2, k[0] - k[2] / 2));
        const iy = Math.max(0, Math.min(b[1] + b[3] / 2, k[1] + k[3] / 2) - Math.max(b[1] - b[3] / 2, k[1] - k[3] / 2));
        const inter = ix * iy; if (inter / (b[2] * b[3] + k[2] * k[3] - inter) > 0.7) { ok = false; break; }
      }
      if (ok) kept.push(b); if (kept.length >= 300) break;
    }
    const d = [];
    for (const b of kept) {
      const cx = (b[0] - px) / s + x0, cy = (b[1] - py) / s + y0;
      if (!e || ellR(cx, cy, e) < 1.15) d.push([cx, cy, Math.max(b[2], b[3]) / s / 2, b[4], 0]);
    }
    if (d.length) {
      const crop = bctx.getImageData(x0, y0, cw, ch).data;
      for (const q of d) q.push(appearanceRGBA(crop, cw, ch, q[0] - x0, q[1] - y0, q[2]));
      if (bg) {          // 手／發射器：比陀螺大很多的變動區塊
        for (const q of d) radii.push(q[2]);
        const rp = medianOf(radii.slice(-300));
        const m = new cv.Mat(ch, cw, cv.CV_8UC1), md = m.data;
        for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
          const j = (y * cw + x) * 4, g = ((y + y0) * W + (x + x0)) * 3;
          md[y * cw + x] = Math.max(Math.abs(crop[j] - bg[g]), Math.abs(crop[j + 1] - bg[g + 1]), Math.abs(crop[j + 2] - bg[g + 2]));
        }
        cv.GaussianBlur(m, m, new cv.Size(5, 5), 0); cv.threshold(m, m, 38, 255, cv.THRESH_BINARY);
        if (cv.countNonZero(m) < cw * ch * 0.35) {
          const k5 = cv.Mat.ones(5, 5, cv.CV_8U), ks = Math.max(5, Math.trunc(rp * 0.5)) | 1, kop = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(ks, ks));
          cv.morphologyEx(m, m, cv.MORPH_CLOSE, k5); cv.morphologyEx(m, m, cv.MORPH_OPEN, kop);
          const lab = new cv.Mat(), st = new cv.Mat(), ce = new cv.Mat(); cv.connectedComponentsWithStats(m, lab, st, ce);
          for (const q of d) {
            const x = Math.trunc(Math.min(cw - 1, Math.max(0, q[0] - x0))), y = Math.trunc(Math.min(ch - 1, Math.max(0, q[1] - y0))), l = lab.data32S[y * cw + x];
            q[4] = l > 0 ? st.intAt(l, cv.CC_STAT_AREA) : 0;
          }
          k5.delete(); kop.delete(); lab.delete(); st.delete(); ce.delete();
        }
        m.delete();
      }
    }
    dets[i] = d;
    if (i % 15 === 0) {
      const el = (performance.now() - t0) / 1000, left = el / Math.max(1, i + 1) * (nfr - i - 1);
      prog(`偵測陀螺（約剩 ${left >= 60 ? Math.round(left / 60) + " 分" : Math.max(1, Math.round(left)) + " 秒"}）`, 10 + 78 * i / Math.max(1, nfr));
    }
  });
  for (let i = 0; i < nfr; i++) if (!dets[i]) dets[i] = [];
  const rsAll = []; for (const d of dets) for (const q of d) rsAll.push(q[2]);
  const r_med = rsAll.length ? medianOf(rsAll) : 20.0;
  prog("排除手和發射器", 89);
  const bigA = Math.PI * r_med * r_med * 3.2;
  const keep = dets.map((d) => d.filter((q) => q[2] <= r_med * 1.7 && q[4] <= bigA));
  prog("串連軌跡", 91);
  let tracks = trackDets(keep.map((d) => d.map((q) => q.slice(0, 4))), FPS, r_med, maxt);
  tracks = fixSwaps(tracks, keep, FPS, r_med).tr;
  tracks = groupTracks(tracks, keep, FPS, r_med);
  prog("產生個體縮圖", 95);
  const data = { w: W, h: H, src_w: vi.w, src_h: vi.h, fps: FPS, frames: nfr, r_med, rail: ell, tracks: [], local: true };
  tracks.forEach((pts, k) => { const ks = [...pts.keys()].sort((a, b) => a - b); data.tracks.push({ id: k, pts: ks.map((f) => [f, r1(pts.get(f)[0]), r1(pts.get(f)[1]), r1(pts.get(f)[2])]) }); });
  const thumbs = await makeThumbs(file, data, tracks).catch(() => ({}));
  prog("完成", 100);
  return { data, thumbs };
}
async function makeThumbs(file, data, tracks) {
  const v = document.createElement("video"), u = URL.createObjectURL(file), out = {};
  v.muted = true; v.preload = "auto"; v.src = u;
  await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = no; });
  const c = document.createElement("canvas"); c.width = data.w; c.height = data.h; const x = c.getContext("2d");
  const t = document.createElement("canvas"); t.width = 96; t.height = 96; const tx = t.getContext("2d");
  for (let k = 0; k < tracks.length; k++) {
    const ks = [...tracks[k].keys()].sort((a, b) => a - b), mid = ks[ks.length >> 1], [px, py, r] = tracks[k].get(mid);
    await new Promise((ok) => { const h = () => { v.removeEventListener("seeked", h); ok(); }; v.addEventListener("seeked", h); v.currentTime = (mid + 0.3) / data.fps; });
    x.drawImage(v, 0, 0, data.w, data.h);
    const s = Math.trunc(r * 1.6), sx = Math.max(0, Math.trunc(py) - s) === 0 ? 0 : 0;
    const X0 = Math.max(0, Math.trunc(px) - s), Y0 = Math.max(0, Math.trunc(py) - s), X1 = Math.min(data.w, Math.trunc(px) + s), Y1 = Math.min(data.h, Math.trunc(py) + s);
    if (X1 > X0 && Y1 > Y0) { tx.drawImage(c, X0, Y0, X1 - X0, Y1 - Y0, 0, 0, 96, 96); out[k] = t.toDataURL("image/jpeg", 0.85); }
  }
  URL.revokeObjectURL(u);
  return out;
}

// ---------------------------------------------------------------- 追蹤（engine.track）
function trackDets(dets, FPS, r_med, maxt) {
  const LOST = Math.trunc(FPS * 0.5);
  let active = [], done = [], nid = 0;
  for (let i = 0; i < dets.length; i++) {
    const d = dets[i];
    const preds = active.map((tr) => { const dt = i - tr.last; return [tr.x + tr.vx * dt, tr.y + tr.vy * dt, 3.0 * r_med + 1.5 * Math.hypot(tr.vx, tr.vy) * dt]; });
    const pairs = [];
    preds.forEach((pr, ti) => d.forEach((q, di) => { const dd = Math.hypot(q[0] - pr[0], q[1] - pr[1]); if (dd < pr[2]) pairs.push([dd, ti, di]); }));
    pairs.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
    const ut = new Set(), ud = new Set();
    for (const [, ti, di] of pairs) {
      if (ut.has(ti) || ud.has(di)) continue;
      ut.add(ti); ud.add(di);
      const tr = active[ti], q = d[di], dt = i - tr.last, vx = (q[0] - tr.x) / dt, vy = (q[1] - tr.y) / dt;
      tr.vx = tr.vx * 0.5 + vx * 0.5; tr.vy = tr.vy * 0.5 + vy * 0.5; tr.x = q[0]; tr.y = q[1]; tr.last = i; tr.pts.set(i, [q[0], q[1], q[2]]);
    }
    d.forEach((q, di) => { if (ud.has(di) || active.length >= maxt) return; active.push({ id: nid++, x: q[0], y: q[1], vx: 0, vy: 0, last: i, pts: new Map([[i, [q[0], q[1], q[2]]]]) }); });
    const still = []; for (const tr of active) (i - tr.last <= LOST ? still : done).push(tr); active = still;
  }
  done.push(...active);
  done = done.filter((t) => t.pts.size >= FPS * 0.2);
  done.sort((a, b) => minKey(a.pts) - minKey(b.pts));
  const chains = [];
  for (const t of done) {
    const s0 = minKey(t.pts); let best = null;
    for (const ch of chains) {
      const e0 = maxKey(ch.pts), gap = s0 - e0;
      if (gap > 0 && gap <= FPS * 1.0) {
        const ex = ch.pts.get(e0), sx = t.pts.get(s0), dd = Math.hypot(ex[0] - sx[0], ex[1] - sx[1]);
        if (dd < 4 * r_med + 6 * gap && (!best || dd < best[0])) best = [dd, ch];
      }
    }
    if (best) for (const [k, v] of t.pts) best[1].pts.set(k, v); else chains.push({ pts: new Map(t.pts) });
  }
  const res = [];
  for (const ch of chains) {
    const d = ch.pts; if (d.size < FPS * 0.25) continue;
    const ks = [...d.keys()].sort((a, b) => a - b), arr = new Map();
    for (let j = 0; j < ks.length; j++) {
      const a = ks[j], b = ks[j + 1]; arr.set(a, d.get(a));
      if (b !== undefined && b - a > 1 && b - a <= Math.trunc(FPS * 0.6)) for (let k = a + 1; k < b; k++) { const u = (k - a) / (b - a), pa = d.get(a), pb = d.get(b); arr.set(k, [0, 1, 2].map((m) => pa[m] * (1 - u) + pb[m] * u)); }
    }
    const k2 = [...arr.keys()].sort((a, b) => a - b), xs = k2.map((k) => arr.get(k)[0]), ys = k2.map((k) => arr.get(k)[1]), rs = k2.map((k) => arr.get(k)[2]);
    const sm = (v) => v.map((_, j) => { let s = 0; for (let o = -2; o <= 2; o++) s += v[Math.min(v.length - 1, Math.max(0, j + o))]; return s / 5; });
    const X = xs.length > 5 ? sm(xs) : xs, Y = ys.length > 5 ? sm(ys) : ys;
    res.push(new Map(k2.map((k, j) => [k, [X[j], Y[j], rs[j]]])));
  }
  return res;
}
function featsOf(t, keep, r_med) {
  const out = new Map();
  for (const [k, [x, y]] of t) {
    if (k >= keep.length) continue;
    let best = null;
    for (const q of keep[k]) if (q[5]) { const dd = Math.hypot(q[0] - x, q[1] - y); if (dd < r_med && (!best || dd < best[0])) best = [dd, q[5]]; }
    if (best) out.set(k, best[1]);
  }
  return out;
}
// 碰撞後追錯對象 → 用顏色換回來（engine.fix_swaps）
function fixSwaps(tracks, keep, FPS, r_med, gap = 3, lam = 0.05, closeK = 2.4) {
  const tr = tracks.map((t) => new Map(t)), fe = tr.map((t) => featsOf(t, keep, r_med));
  let nTotal = 0;
  for (let i = 0; i < tr.length; i++) for (let j = i + 1; j < tr.length; j++) {
    const common = [...tr[i].keys()].filter((k) => tr[j].has(k)).sort((a, b) => a - b);
    if (common.length < FPS) continue;
    const dxy = new Map(common.map((k) => [k, Math.hypot(tr[i].get(k)[0] - tr[j].get(k)[0], tr[i].get(k)[1] - tr[j].get(k)[1])]));
    const clusters = []; let run = [];
    for (const k of common) {
      if (dxy.get(k) < r_med * closeK && (!run.length || k - run[run.length - 1] <= 2)) { run.push(k); continue; }
      if (run.length) clusters.push(run);
      run = dxy.get(k) < r_med * closeK ? [k] : [];
    }
    if (run.length) clusters.push(run);
    if (!clusters.length) continue;
    const blocked = new Set();
    for (const cl of clusters) for (let f = cl[0] - gap; f <= cl[cl.length - 1] + gap; f++) blocked.add(f);
    const cuts = clusters.map((cl) => cl.reduce((m, f) => (dxy.get(f) < dxy.get(m) ? f : m), cl[0]));
    const bounds = [common[0] - 1, ...cuts, common[common.length - 1]], segs = [];
    for (let k = 0; k < bounds.length - 1; k++) if (bounds[k + 1] > bounds[k]) segs.push([bounds[k] + 1, bounds[k + 1]]);
    const A = [], B = [], Wt = [];
    for (const [a0, a1] of segs) {
      const fa = [], fb = [];
      for (let k = a0; k <= a1; k++) { if (blocked.has(k)) continue; if (fe[i].has(k)) fa.push(fe[i].get(k)); if (fe[j].has(k)) fb.push(fe[j].get(k)); }
      const ok = fa.length >= 4 && fb.length >= 4;
      A.push(ok ? fmean(fa) : null); B.push(ok ? fmean(fb) : null); Wt.push(ok ? Math.min(fa.length, fb.length) : 0);
    }
    const mw = Math.max(...Wt); if (mw === 0) continue;
    const s0 = Wt.indexOf(mw); let P = [A[s0], B[s0]];
    if (fdist(P[0], P[1]) < 0.12) continue;
    const orient = segs.map(() => 0);
    for (let it = 0; it < 3; it++) {
      const INF = 1e9, cost = segs.map(() => [0, 0]);
      for (let k = 0; k < segs.length; k++) {
        if (!A[k]) continue;
        const w = Math.min(1.0, Wt[k] / (FPS * 0.5));
        cost[k][0] = w * (fdist(A[k], P[0]) + fdist(B[k], P[1])); cost[k][1] = w * (fdist(A[k], P[1]) + fdist(B[k], P[0]));
      }
      const best = segs.map(() => [INF, INF]), back = segs.map(() => [0, 0]);
      best[0] = [cost[0][0], cost[0][1] + lam];
      for (let k = 1; k < segs.length; k++) for (const o of [0, 1]) {
        const cS = best[k - 1][o], cW = best[k - 1][1 - o] + lam;
        if (cS <= cW) { best[k][o] = cS; back[k][o] = o; } else { best[k][o] = cW; back[k][o] = 1 - o; }
        best[k][o] += cost[k][o];
      }
      let o = best[segs.length - 1][0] <= best[segs.length - 1][1] ? 0 : 1;
      for (let k = segs.length - 1; k >= 0; k--) { orient[k] = o; o = back[k][o]; }
      const pa = [], pb = [], ww = [];
      for (let k = 0; k < segs.length; k++) if (A[k]) { pa.push(orient[k] ? B[k] : A[k]); pb.push(orient[k] ? A[k] : B[k]); ww.push(Wt[k]); }
      P = [fmean(pa, ww), fmean(pb, ww)];
    }
    if (!orient.some((x) => x)) continue;
    segs.forEach(([a0, a1], k) => {
      if (!orient[k]) return;
      const lo = k === 0 ? -1e9 : a0, hi = k === segs.length - 1 ? 1e9 : a1;
      for (const d of [tr, fe]) {
        const X = [...d[i]].filter(([f]) => f >= lo && f <= hi), Y = [...d[j]].filter(([f]) => f >= lo && f <= hi);
        for (const [f] of X) d[i].delete(f); for (const [f] of Y) d[j].delete(f);
        for (const [f, v] of Y) d[i].set(f, v); for (const [f, v] of X) d[j].set(f, v);
      }
    });
    orient.forEach((o, k) => { if (o !== (k ? orient[k - 1] : 0)) nTotal++; });
  }
  return { tr, n: nTotal };
}
// 片段 → 個體（engine.group_tracks）
function groupTracks(tracks, keep, FPS, r_med, th = 0.06) {
  const featOf = (t) => { const fs = [...featsOf(t, keep, r_med).values()]; return fs.length >= 3 ? fmean(fs) : null; };
  const items = tracks.map((t) => ({ pts: t, f: featOf(t) })).sort((a, b) => b.pts.size - a.pts.size);
  const groups = [];
  for (const t of items) {
    let best = null;
    for (const g of groups) {
      const ov = [...t.pts.keys()].filter((k) => g.pts.has(k));
      if (ov.length > 5) {
        let s = 0; for (const k of ov) s += Math.hypot(t.pts.get(k)[0] - g.pts.get(k)[0], t.pts.get(k)[1] - g.pts.get(k)[1]);
        if (s / ov.length < r_med * 1.2) { best = [-1, g]; break; }
        continue;
      }
      if (!t.f || !g.f) continue;
      const dd = fdist(t.f, g.f);
      if (dd < th && (!best || dd < best[0])) best = [dd, g];
    }
    if (best) {
      const g = best[1], n0 = g.pts.size, n1 = t.pts.size;
      for (const [k, v] of t.pts) if (!g.pts.has(k)) g.pts.set(k, v);
      if (t.f && best[0] >= 0) g.f = g.f.map((x, k) => (x * n0 + t.f[k] * n1) / (n0 + n1));
    } else groups.push({ pts: new Map(t.pts), f: t.f });
  }
  return groups.filter((g) => g.pts.size >= FPS * 1.0).sort((a, b) => minKey(a.pts) - minKey(b.pts)).map((g) => g.pts);
}

// ---------------------------------------------------------------- 輸出（在瀏覽器裡把特效畫進每一格，WebCodecs 編碼成 mp4）
let exCancel = false;
async function pickVideoEncoder(OW, OH, FPS) {
  if (!window.VideoEncoder) return null;
  for (const codec of ["avc1.640028", "avc1.4d0028", "avc1.42e028", "avc1.640032"]) {
    const cfg = { codec, width: OW, height: OH, bitrate: Math.round(OW * OH * FPS * 0.13), framerate: FPS, avc: { format: "avc" } };
    try { if ((await VideoEncoder.isConfigSupported(cfg)).supported) return cfg; } catch (e) {}
  }
  return null;
}
async function decodeSourceAudio(dm, file, tS, tE) {
  if (dm && dm.audio && window.AudioDecoder) {
    try {
      const a = dm.audio;
      if (!(await AudioDecoder.isConfigSupported(a.cfg)).supported) throw 0;
      const outs = []; let err = null;
      const dec = new AudioDecoder({ output: (d) => outs.push(d), error: (e) => { err = e; } });
      dec.configure(a.cfg);
      const list = a.S.filter((s) => s.t + s.dur >= tS - 0.2 && s.t <= tE + 0.2);
      for (let k = 0; k < list.length; k += 200) {
        const batch = list.slice(k, k + 200), data = await readSamples(file, batch);
        batch.forEach((s, n) => dec.decode(new EncodedAudioChunk({ type: "key", timestamp: Math.round(s.t * 1e6), duration: Math.round(s.dur * 1e6), data: data[n] })));
        if (err) throw err;
      }
      await dec.flush(); dec.close();
      if (!outs.length) return null;
      const sr = outs[0].sampleRate, nc = outs[0].numberOfChannels, len = Math.ceil((tE - tS) * sr), ch = Array.from({ length: nc }, () => new Float32Array(len));
      for (const d of outs) {
        const st = Math.round((d.timestamp / 1e6 - tS) * sr), n = d.numberOfFrames;
        for (let c = 0; c < nc; c++) {
          const tmp = new Float32Array(n); d.copyTo(tmp, { planeIndex: c, format: "f32-planar" });
          for (let q = 0; q < n; q++) { const p = st + q; if (p >= 0 && p < len) ch[c][p] = tmp[q]; }
        }
        d.close();
      }
      return { sr, ch };
    } catch (e) { console.warn("audio decode", e); }
  }
  if (file.size < 600e6) {          // 備用：整個檔案交給瀏覽器解（比較吃記憶體）
    try {
      const ac = new OfflineAudioContext(2, 48000, 48000), buf = await ac.decodeAudioData(await file.arrayBuffer());
      const sr = buf.sampleRate, s0 = Math.round(tS * sr), len = Math.min(buf.length - s0, Math.ceil((tE - tS) * sr));
      if (len <= 0) return null;
      return { sr, ch: Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c).slice(s0, s0 + len)) };
    } catch (e) { console.warn("audio fallback", e); }
  }
  return null;
}
async function mixAudio(src, durS, sfx) {
  if (!src && !sfx.length) return null;
  const SR = 48000, oc = new OfflineAudioContext(2, Math.max(1, Math.ceil(durS * SR)), SR);
  if (src) {
    const b = oc.createBuffer(src.ch.length, src.ch[0].length, src.sr);
    src.ch.forEach((c, k) => b.copyToChannel(c, k));
    const n = oc.createBufferSource(); n.buffer = b; n.connect(oc.destination); n.start(0);
  }
  for (const [url, at] of sfx) {
    try {
      const b = await oc.decodeAudioData(await (await fetch(url)).arrayBuffer());
      const n = oc.createBufferSource(); n.buffer = b; n.connect(oc.destination); n.start(Math.max(0, at));
    } catch (e) { console.warn("sfx", url, e); }
  }
  return oc.startRendering();
}
async function pickAudioEncoder() {
  if (!window.AudioEncoder) return null;
  for (const [codec, mux] of [["mp4a.40.2", "aac"], ["opus", "opus"]]) {
    const cfg = { codec, sampleRate: 48000, numberOfChannels: 2, bitrate: 192000 };
    try { if ((await AudioEncoder.isConfigSupported(cfg)).supported) return { cfg, mux }; } catch (e) {}
  }
  return null;
}
// 訓練素材要收哪些格（contrib.harvest 同規則）：只取裁切範圍內；親手拖過的格全收＋其他有陀螺的格每 10 格 1 格（最多 300 張）
function harvestPlan(t0, t1) {
  const boxes = new Map(), fixed = new Set();
  for (const t of T) {
    if (t.hidden) continue;
    for (const [f, p] of t.pts) { if (f < t0 || f > t1) continue; if (!boxes.has(f)) boxes.set(f, []); boxes.get(f).push(p); }
    for (const f of t.fixed || []) if (f >= t0 && f <= t1) fixed.add(f);
  }
  let rest = [...boxes.keys()].filter((f) => f % 10 === 0 && !fixed.has(f)).sort((a, b) => a - b);
  let fx = [...fixed].sort((a, b) => a - b);
  if (fx.length > 300) fx = fx.filter((_, j) => j % Math.ceil(fx.length / 300) === 0);
  const room = 300 - fx.length;
  if (rest.length > room) rest = rest.filter((_, j) => j % Math.ceil(rest.length / Math.max(1, room)) === 0).slice(0, Math.max(0, room));
  return { want: new Set([...fx, ...rest]), boxes, fixed };
}
async function localExport(prog) {
  exCancel = false;
  const rec = await LDB.get(JOB);
  if (!rec) throw new Error("找不到這支影片");
  const file = rec.file, FPS = D.fps;
  const t0 = opts.trim ? opts.trim[0] : 0, t1 = opts.trim ? opts.trim[1] : D.frames - 1;
  let sOut = Math.min(1, 1920 / Math.max(D.src_w, D.src_h)), OW = Math.trunc(D.src_w * sOut / 2) * 2, OH = Math.trunc(D.src_h * sOut / 2) * 2;
  let vcfg = await pickVideoEncoder(OW, OH, FPS);
  if (!vcfg) { sOut = Math.min(1, 1280 / Math.max(D.src_w, D.src_h)); OW = Math.trunc(D.src_w * sOut / 2) * 2; OH = Math.trunc(D.src_h * sOut / 2) * 2; vcfg = await pickVideoEncoder(OW, OH, FPS); }
  if (!vcfg) throw new Error("這個瀏覽器不支援輸出影片，請改用電腦版 Chrome 或 Edge");
  if (!window.Mp4Muxer) await loadScript("vendor/mp4-muxer.min.js");
  prog("準備聲音", 0);
  const dm = await demux(file).catch(() => null);
  const durS = (t1 - t0 + 1) / FPS, tS = t0 / FPS;
  const fins = (finishes || []).filter((fn) => fn.f >= t0 && fn.f <= t1);
  const sfx = opts.finish_sound !== false ? fins.map((fn) => [`finish/sfx/${fn.theme}_${fn.kind}.mp3`, (fn.f - t0) / FPS]) : [];
  const src = await decodeSourceAudio(dm, file, tS, tS + durS);
  let mixed = await mixAudio(src, durS, sfx), aenc = null;
  if (mixed) { aenc = await pickAudioEncoder(); if (!aenc) { mixed = null; toast("這個瀏覽器不支援聲音編碼，輸出的影片會沒有聲音（建議用 Chrome／Edge）", 4000); } }
  const target = new Mp4Muxer.ArrayBufferTarget();
  const muxer = new Mp4Muxer.Muxer({ target, video: { codec: "avc", width: OW, height: OH, frameRate: FPS }, audio: mixed ? { codec: aenc.mux, numberOfChannels: 2, sampleRate: 48000 } : undefined, fastStart: "in-memory", firstTimestampBehavior: "offset" });
  if (mixed) {
    let aerr = null;
    const ae = new AudioEncoder({ output: (c, m) => muxer.addAudioChunk(c, m), error: (e) => { aerr = e; } });
    ae.configure(aenc.cfg);
    const L = mixed.getChannelData(0), R = mixed.getChannelData(1), N = mixed.length, STEP = 4800;
    for (let o = 0; o < N; o += STEP) {
      const n = Math.min(STEP, N - o), buf = new Float32Array(n * 2); buf.set(L.subarray(o, o + n), 0); buf.set(R.subarray(o, o + n), n);
      const ad = new AudioData({ format: "f32-planar", sampleRate: 48000, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round(o / 48000 * 1e6), data: buf });
      ae.encode(ad); ad.close();
      if (aerr) throw aerr;
    }
    await ae.flush(); ae.close();
  }
  let verr = null;
  const ve = new VideoEncoder({ output: (c, m) => muxer.addVideoChunk(c, m), error: (e) => { verr = e; } });
  ve.configure(vcfg);
  const oc = document.createElement("canvas"); oc.width = OW; oc.height = OH;
  const octx = oc.getContext("2d", { willReadFrequently: false });
  const plan = rec.consent ? harvestPlan(t0, t1) : null, shots = [];
  const hc = document.createElement("canvas"); hc.width = D.w; hc.height = D.h; const hctx = hc.getContext("2d");
  const S = OW / D.w, rot = dm ? dm.rot : 0, saved = ctx;
  const tStart = performance.now();
  await readFrames(dm, file, FPS, t0, t1, async (srcF, i) => {
    if (verr) throw verr;
    octx.setTransform(1, 0, 0, 1, 0, 0);
    if (srcF instanceof HTMLVideoElement) octx.drawImage(srcF, 0, 0, OW, OH); else drawRot(octx, srcF, rot, OW, OH);
    if (plan && plan.want.has(i)) { hctx.drawImage(oc, 0, 0, D.w, D.h); shots.push([i, await new Promise((r) => hc.toBlob(r, "image/jpeg", 0.88))]); }          // 原始畫面（沒有特效）
    octx.setTransform(S, 0, 0, S, 0, 0);
    ctx = octx;
    try {
      drawEffects(i, true);
      if (opts.ring) for (const t of T) { if (t.hidden) continue; const p = t.pts.get(i); if (!p) continue; octx.strokeStyle = t.color; octx.lineWidth = 2; octx.beginPath(); octx.arc(p[0], p[1], p[2] * 1.05, 0, 7); octx.stroke(); }
    } finally { ctx = saved; }
    const vf = new VideoFrame(oc, { timestamp: Math.round((i - t0) * 1e6 / FPS), duration: Math.round(1e6 / FPS) });
    ve.encode(vf, { keyFrame: (i - t0) % (FPS * 2) === 0 }); vf.close();
    while (ve.encodeQueueSize > 6) await lsleep(2);
    if ((i - t0) % 10 === 0) {
      const done = (i - t0 + 1) / (t1 - t0 + 1), el = (performance.now() - tStart) / 1000, left = el / done * (1 - done);
      prog(`輸出中（約剩 ${left >= 60 ? Math.round(left / 60) + " 分" : Math.max(1, Math.round(left)) + " 秒"}）`, 100 * done);
    }
  }, () => exCancel);
  if (exCancel) { try { ve.close(); } catch (e) {} throw new Error("已取消輸出"); }
  await ve.flush(); ve.close();
  muxer.finalize();
  const blob = new Blob([target.buffer], { type: "video/mp4" });
  LDB.patch(JOB, { last_active: Date.now() / 1000, exported: true }).catch(() => {});
  if (plan && shots.length) sendContrib(rec, plan, shots, t0, t1);          // 背景送出，不擋下載
  return blob;
}

// ---------------------------------------------------------------- 訓練素材：送到站長的 Google 雲端硬碟（連不上 → 先存著，下次開網頁再送）
async function sendContrib(rec, plan, shots, t0, t1) {
  const W = D.w, H = D.h, labels = {}, items = [];
  for (const [f, blob] of shots) {
    if (!blob) continue;
    const name = `${rec.id}_${String(f).padStart(6, "0")}`;
    labels[name] = (plan.boxes.get(f) || []).map(([x, y, r]) => { const s = 2 * r * 1.05; return `0 ${(x / W).toFixed(6)} ${(y / H).toFixed(6)} ${(s / W).toFixed(6)} ${(s / H).toFixed(6)}`; }).join("\n");
    items.push({ name, blob });
  }
  const hidden = T.filter((t) => t.hidden).map((t) => ({ id: t.id, pts: [...t.pts].filter(([f]) => f >= t0 && f <= t1).map(([f, p]) => [f, r1(p[0]), r1(p[1]), r1(p[2])]) }));
  const pkg = {
    id: rec.id, labels, items,
    info: { job: rec.id, consent_time: rec.consent_time || null, w: W, h: H, fps: D.fps, frames: shots.map((s) => s[0]), user_fixed: [...plan.fixed].sort((a, b) => a - b), trim: opts.trim ? [t0, t1] : null, hidden_tracks: hidden, model: "bey_v2", source: "browser" },
  };
  await LDB.put(pkg, "outbox").catch(() => {});
  flushOutbox();
}
// 訓練素材送到站長的 Google 雲端硬碟（Apps Script 收件匣，原始碼 tools/drive_contrib.gs）：24 小時收件，站長電腦不用開
const DRIVE_URL = "https://script.google.com/macros/s/AKfycbxmm-qAYTnA55KwKGpA7sMM2GF88dADM673lEHyF8C133qBH8WvyJxInDa98tyrTqsy/exec";
let flushing = false;
const b64 = (blob) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1]); r.onerror = no; r.readAsDataURL(blob); });
async function sendDrive(pkg) {
  const images = {};
  for (const it of pkg.items) images[it.name] = await b64(it.blob);
  // text/plain＝不觸發 CORS 預檢；Apps Script 回應會轉址到 googleusercontent，fetch 自動跟過去
  const r = await fetch(DRIVE_URL, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify({ uid: UID, info: pkg.info, labels: pkg.labels, images }) }).catch(() => null);
  const j = r && r.ok ? await r.json().catch(() => null) : null;
  return !!(j && (j.ok || j.code === 400));          // 成功或被拒收（格式不對）都不再重送；429／500／連不上 → 下次再送
}
async function flushOutbox() {
  if (flushing) return;
  flushing = true;
  try {
    for (const pkg of await LDB.all("outbox").catch(() => [])) {
      if (await sendDrive(pkg)) await LDB.del(pkg.id, "outbox").catch(() => {});
      else break;          // 連不上 → 下次開網頁再送
    }
  } finally { flushing = false; }
}
