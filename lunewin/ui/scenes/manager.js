/* LuneWin Ultimate Visual Engine v3.0 - SceneManager.
   Sahne kaydi, tek merkezi rAF dongusune baglanma (app.js dongusu frame() cagirir), crossfade, ortak yardimcilar.
   Yalnizca aktif (ve solan) sahne render edilir; digerleri hicbir CPU/GPU harcamaz. */
(() => {
'use strict';

const defs = [];
const inst = {};
let A = null;
let active = null;
let fading = null;
const FADE_MS = 700;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;

/* ---------------------------------------------------------------- renk */
const col = { p: [228, 87, 46], s: [255, 255, 255], d: [18, 10, 8] };
const colT = { p: [228, 87, 46], s: [255, 255, 255], d: [18, 10, 8] };
let lastPal = '';
function readPalette() {
  const c = A.S.cover, pal = c && c.palette;
  if (!pal) return;
  const key = pal.primary + pal.secondary + pal.deep;
  if (key === lastPal) return;
  lastPal = key;
  try { colT.p = A.hexToRgb(pal.primary); colT.s = A.hexToRgb(pal.secondary); colT.d = A.hexToRgb(pal.deep); } catch (e) { /* gecersiz palet: eskisi kalsin */ }
}
function stepColors(dt) {
  readPalette();
  const k = 1 - Math.exp(-dt * 3.4); // ~1.2 sn'de %98: --primary gecisiyle ayni sure
  for (const key of ['p', 's', 'd']) for (let i = 0; i < 3; i++) col[key][i] = lerp(col[key][i], colT[key][i], k);
}
function snapColors() { readPalette(); for (const key of ['p', 's', 'd']) for (let i = 0; i < 3; i++) col[key][i] = colT[key][i]; }
const rgb = (c, a) => (a === undefined ? `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})` : `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`);
const mix = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
function luminance(c) {
  const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
}
/* WCAG: arka plana gore daha yuksek kontrastli yazi rengi (siyah / beyaz) */
function inkFor(c) {
  const L = luminance(c);
  return (L + 0.05) / 0.05 >= 1.05 / (L + 0.05) ? [0, 0, 0] : [255, 255, 255];
}
/* neon: soluk paleti canlandir (cok koyu / grimsi renkleri okunur hale getir) */
function neon(c) {
  const mx = Math.max(c[0], c[1], c[2]), mn = Math.min(c[0], c[1], c[2]);
  if (mx < 1) return [200, 200, 200];
  const lift = mx < 150 ? 150 / mx : 1;
  const sat = mx > 0 ? (mx - mn) / mx : 0;
  const o = c.map((v) => clamp(v * lift, 0, 255));
  if (sat < 0.25) return mix(o, [255, 255, 255], 0.1);
  return o;
}

/* ---------------------------------------------------------------- DOM / canvas yardimcilari */
function makeCanvas(parent, cls) {
  const cv = document.createElement('canvas'); cv.className = cls || ''; parent.appendChild(cv);
  const o = {
    cv, ctx: cv.getContext('2d'), w: 0, h: 0, dpr: 1,
    fit() { // HiDPI: fiziksel piksel = css px * devicePixelRatio (toplam piksel tavanli)
      const w = cv.clientWidth, h = cv.clientHeight; if (!w || !h) return false;
      let dpr = Math.min(window.devicePixelRatio || 1, 3);
      dpr = Math.min(dpr, Math.sqrt(14e6 / (w * h)));
      const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
      if (cv.width !== pw || cv.height !== ph) { cv.width = pw; cv.height = ph; }
      o.w = w; o.h = h; o.dpr = dpr; o.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      return true;
    },
  };
  return o;
}

/* host icindeki gorsel katmanlari 1.2 sn crossfade ile degistir (sarki degisiminde titreme yok) */
function swapImage(host, src, cls) {
  if (host.__src === src) return;
  host.__src = src;
  const old = Array.from(host.children);
  const done = () => setTimeout(() => old.forEach((o) => o.remove()), 1300);
  if (!src) { old.forEach((o) => o.classList.remove('on')); done(); return; }
  const im = new Image(); im.className = (cls ? cls + ' ' : '') + 'cf-img'; im.alt = ''; im.draggable = false; im.src = src;
  host.appendChild(im);
  const show = () => { if (im.isConnected) im.classList.add('on'); done(); };
  if (im.decode) im.decode().then(show, show); else im.onload = show;
}
/* v4.4: buyuk CSS filter: blur() yerine (Qt WebEngine / Windows'ta titreme) kapagi BIR KEZ kucuk tuvalde bulaniklastir,
   kucuk bir data URL olarak dondur; tam ekrana olceklenince dogal yumusak zemin olur, her karede filtre yok. */
const _soft = new Map();
function softCover(src, opt) {
  if (!src) return Promise.resolve(null);
  const key = src.length + ':' + src.slice(-64) + JSON.stringify(opt || {});
  if (_soft.has(key)) return _soft.get(key);
  const o = Object.assign({ size: 96, blur: 10, sat: 1.5, bright: 0.75 }, opt || {});
  const pr = new Promise((res) => {
    const im = new Image();
    im.onload = () => {
      try {
        const c = document.createElement('canvas'); c.width = c.height = o.size;
        const x = c.getContext('2d');
        x.filter = `blur(${o.blur}px) saturate(${o.sat}) brightness(${o.bright})`;
        const pad = o.blur * 5;   // kenar kararmasini onlemek icin genis tasir (blur 3 sigma disinda)
        x.drawImage(im, -pad, -pad, o.size + 2 * pad, o.size + 2 * pad);
        res(c.toDataURL('image/jpeg', 0.85));
      } catch (e) { res(src); }
    };
    im.onerror = () => res(null);
    im.src = src;
  });
  _soft.set(key, pr);
  if (_soft.size > 12) _soft.delete(_soft.keys().next().value);
  return pr;
}
/* genel katman degisimi: build(key) -> yeni element */
function swapNode(host, key, build) {
  if (host.__key === key) return;
  host.__key = key;
  const old = Array.from(host.children);
  const node = build(key); node.classList.add('cf-node'); host.appendChild(node);
  requestAnimationFrame(() => requestAnimationFrame(() => node.classList.add('on')));
  setTimeout(() => old.forEach((o) => o.remove()), 1300);
}

/* binary search: kutuya sigan en buyuk yazi boyutu */
function fitText(el, maxW, maxH, lo, hi) {
  el.style.width = maxW + 'px';
  let a = lo, b = hi;
  for (let i = 0; i < 10; i++) {
    const mid = (a + b) / 2; el.style.fontSize = mid.toFixed(1) + 'px';
    if (el.scrollHeight <= maxH + 1 && el.scrollWidth <= maxW + 1) a = mid; else b = mid;
  }
  el.style.fontSize = a.toFixed(1) + 'px';
  return a;
}

/* v3.0: tum sahneler Karaoke Sweep Engine kullanir (karaoke_engine.js). WordLine geriye uyumluluk takma adidir. */
const WordLine = window.Karaoke.Line;

/* v4 studyo yayi: stiffness 220, damping 28 (zeta = 28 / (2*sqrt(220)) = 0.944) */
const STIFF = 220, DAMP = 28, ZETA = DAMP / (2 * Math.sqrt(STIFF));
class Spring {
  constructor(x, k, z) { this.x = x; this.v = 0; this.to = x; this.k = k || STIFF; this.z = z || ZETA; }
  snap(x) { this.x = this.to = x; this.v = 0; }
  step(dt) {
    const c = 2 * Math.sqrt(this.k) * this.z;
    const a = -this.k * (this.x - this.to) - c * this.v;
    this.v += a * dt; this.x += this.v * dt;
    if (Math.abs(this.x - this.to) < 0.0015 && Math.abs(this.v) < 0.0015) { this.x = this.to; this.v = 0; }
    return this.x;
  }
}

const EASE = 'cubic-bezier(0.22,1,0.36,1)';
function enterAnim(el, dy, ms) {
  if (el && el.animate) el.animate([{ transform: `translate3d(0,${dy || 22}px,0)`, opacity: 0, filter: 'blur(10px)' }, { transform: 'translate3d(0,0,0)', opacity: 1, filter: 'blur(0)' }], { duration: ms || 650, easing: EASE, fill: 'backwards' });
}
const TR_RE = /[çğıöşüÇĞİÖŞÜ]/;
/* v4 locale guvenligi: Turkce harf yoksa en-US (ANİMAL / what ı feel olmaz) */
const isTr = (t) => TR_RE.test(t || '');
const upper = (t) => (t || '').toLocaleUpperCase(isTr(t) ? 'tr-TR' : 'en-US');
const lower = (t) => (t || '').toLocaleLowerCase(isTr(t) ? 'tr-TR' : 'en-US');
function setLang(el, text) { el.lang = TR_RE.test(text || el.textContent || '') ? 'tr' : 'en'; }
function mulberry32(a) { return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/* ---------------------------------------------------------------- frame baglami */
const NB = 64;
const spec = new Float32Array(NB);
/* 0..1 konumunda dogrusal enterpolasyonlu spektrum degeri (cubuk sayisi bant sayisindan bagimsiz) */
function specAt(x) {
  const f = clamp(x, 0, 1) * (NB - 1), i = Math.floor(f), j = Math.min(NB - 1, i + 1);
  return lerp(spec[i], spec[j], f - i);
}
const ICONS = {
  prev: '<svg viewBox="0 0 24 24"><path d="M6 5h2v14H6zM20 5v14L9.5 12z"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>',
  pause: '<svg viewBox="0 0 24 24"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>',
  next: '<svg viewBox="0 0 24 24"><path d="M16 5h2v14h-2zM4 5v14l10.5-7z"/></svg>',
  repeat: '<svg viewBox="0 0 24 24"><path d="M7 7h10l-2.2-2.2L16.2 3.4 20.8 8l-4.6 4.6-1.4-1.4L17 9H7a3 3 0 0 0-3 3v1H2v-1a5 5 0 0 1 5-5zm10 10H7l2.2 2.2-1.4 1.4L3.2 16l4.6-4.6 1.4 1.4L7 15h10a3 3 0 0 0 3-3v-1h2v1a5 5 0 0 1-5 5z"/></svg>',
};
/* gercek SMTC kontrollu cam buton grubu; pp: oynat/duraklat butonu guncellemesi icin dondurulur */
function mediaButtons(parent, list, cls) {
  const wrap = document.createElement('div'); wrap.className = cls || 'sc-ctl';
  const btns = {};
  list.forEach((k) => {
    const b = document.createElement('button'); b.className = 'sc-btn' + (k === 'play_pause' ? ' main' : ''); b.dataset.k = k;
    b.innerHTML = ICONS[k === 'play_pause' ? 'play' : k]; b.setAttribute('aria-label', k);
    b.addEventListener('click', (e) => { e.stopPropagation(); A.media(k); });
    wrap.appendChild(b); btns[k] = b;
  });
  parent.appendChild(wrap);
  let last = null;
  return { el: wrap, sync() { const pl = !!A.S.clock.playing; if (pl !== last && btns.play_pause) { last = pl; btns.play_pause.innerHTML = ICONS[pl ? 'pause' : 'play']; } } };
}
function clockParts() {
  const now = new Date();
  return { hm: now.getHours() + ':' + String(now.getMinutes()).padStart(2, '0'),
    hhmm: String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0'),
    date: now.toLocaleDateString('tr-TR', { weekday: 'long', day: 'numeric', month: 'long' }) };
}
const fc = { idx: -1, ms: 0, pos: 0, dur: 0, t: 0, dt: 0, col, spec, audio: [0, 0, 0], beat: 0, onset: 0, dsp: { o: 0, k: 0, s: 0, v: 0, a: 0 }, pulse: 0, synced: false };
let prevSub = 0, lastBeat = 0;
function stepAudio(dt, t) {
  const tgt = A.S.specT, a = 1 - Math.exp(-dt * 38);
  for (let i = 0; i < NB; i++) spec[i] += ((tgt ? tgt[i] : 0) - spec[i]) * a;
  const av = A.S.audioV; fc.audio = av;
  const sub = av[0], d = A.S.dsp;
  fc.dsp = d; fc.beat = 0; fc.onset = 0;
  if (performance.now() - A.S.dspAt < 800) {
    // v4: SuperFlux onset (Python DSP) -> vurus; guc = onset + kick zarfi
    if (A.S.onsetLatch > 0) { fc.onset = A.S.onsetLatch; A.S.onsetLatch = 0; if (t - lastBeat > 110) { fc.beat = clamp(0.35 + 0.4 * fc.onset + 0.4 * d.k, 0, 1); lastBeat = t; } }
  } else if (sub - prevSub > 0.06 && sub > 0.3 && t - lastBeat > 170) { fc.beat = clamp(0.45 + (sub - prevSub) * 5, 0, 1); lastBeat = t; }
  prevSub = sub;
  fc.pulse = Math.max(fc.beat, fc.pulse * Math.exp(-dt * 5.5), sub * 0.55);
}

/* ---------------------------------------------------------------- kayit / yasam dongusu */
function safe(s, fn, a, b) {
  if (s.failed || !s.scene[fn]) return;
  try { s.scene[fn](a, b); } catch (e) {
    s.errors = (s.errors || 0) + 1;
    console.error('scene ' + s.def.id + '.' + fn, e && e.stack || e);
    if (s.errors > 3) s.failed = true; // hata dongusu konsolu bogmasin
  }
}

const SM = {
  util: { clamp, lerp, rgb, mix, luminance, inkFor, neon, makeCanvas, swapImage, swapNode, fitText, WordLine, KLine: WordLine, Spring, STIFF, ZETA, enterAnim, upper, lower, softCover, mulberry32, setLang, EASE, specAt, ICONS, mediaButtons, clockParts, NB },
  register(def) { defs.push(def); },
  list() { return defs.map((d) => ({ id: d.id, label: d.label, desc: d.desc, cat: d.cat || 'studio' })); },
  has(id) { return !!inst[id]; },
  init(api) {
    A = api;
    const app = document.getElementById('app'), anchor = document.getElementById('dock-zone');
    defs.forEach((def) => {
      const el = document.createElement('section'); el.id = 'sc-' + def.id; el.className = 'mode scene'; el.dataset.scene = def.id;
      app.insertBefore(el, anchor);
      const s = { def, el, scene: null, failed: false, errors: 0 };
      try { s.scene = def.create(el, A, SM.util, SM) || {}; } catch (e) { s.failed = true; s.dead = true; s.scene = {}; console.error('scene create ' + def.id, e && e.stack || e); }
      inst[def.id] = s;
    });
  },
  activate(mode) {
    if (mode === active) return;
    const prev = active; active = null;
    if (fading) { const f = inst[fading.id]; if (f) { f.el.classList.remove('on'); safe(f, 'leave'); } fading = null; }
    if (prev && inst[prev]) { inst[prev].el.classList.remove('on'); fading = { id: prev, until: performance.now() + FADE_MS }; }
    if (mode && inst[mode]) {
      active = mode; snapColors();
      const s = inst[mode]; s.errors = 0; if (!s.dead) s.failed = false;
      safe(s, 'enter'); safe(s, 'track'); safe(s, 'cover'); safe(s, 'settings'); safe(s, 'history'); safe(s, 'rebuild'); safe(s, 'resize');
      requestAnimationFrame(() => { if (active === mode) s.el.classList.add('on'); });
    }
  },
  frame(dt, t, base) {
    if (!active && !fading) return;
    fc.dt = dt; fc.t = t; fc.idx = base.idx; fc.ms = base.ms; fc.pos = base.pos; fc.dur = base.dur; fc.synced = base.synced;
    stepColors(dt); stepAudio(dt, t);
    if (active) safe(inst[active], 'frame', fc);
    if (fading) {
      const f = inst[fading.id];
      if (f && performance.now() < fading.until) safe(f, 'frame', fc);
      else { if (f) safe(f, 'leave'); fading = null; }
    }
  },
  lyrics() { if (active) safe(inst[active], 'rebuild'); },
  track() { if (active) safe(inst[active], 'track'); },
  cover() { if (active) safe(inst[active], 'cover'); },
  settings() { if (active) safe(inst[active], 'settings'); },
  history() { if (active) safe(inst[active], 'history'); },
  resize() { if (active) safe(inst[active], 'resize'); },
  active() { return active; },
  debug() { return { active, fading: fading && fading.id, scenes: Object.keys(inst), failed: Object.keys(inst).filter((k) => inst[k].failed) }; },
};
window.SceneManager = SM;
})();
