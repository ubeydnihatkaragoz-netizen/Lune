/* LuneWin arayuzu: QWebChannel koprusu, rAF yay fizigi, 5 sahne modu, Lumn kenar motoru, cam kontrol paneli. */
(() => {
'use strict';

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const WID = new URLSearchParams(location.search).get('wid') || 'm0';
const app = $('app');
const root = document.documentElement;
const FULL_MODES = ['stack', 'center', 'editorial', 'amoled', 'spectrum', 'ripple', 'constellation', 'highlighter', 'book', 'skin'];

const S = {
  settings: {
    fullscreen_mode: 'stack', border_enabled: true, border_style: 'flow', border_animate: true, border_speed: 1, border_width: 3,
    border_glow: 0.6, border_radius: 18, border_audio: 0.5, border_match: true, border_color: '#E4572E', bg_style: 'mesh', font: 'segoe',
    lyric_size: 1, word_anim: 'word', show_clock: true, clock_style: 'thin', line_spacing: 1, text_align: 'left', blur_depth: 1,
    global_offset: 0, overlay_corner: 'bottom-right', overlay_style: 'capsule', capsule_enabled: true, stack_icon: 'glyph',
    audio_reactive: true, idle_minutes: 5, autostart: false, monitor_sync: true, custom_presets: {},
    spectrum_sensitivity: 1, spectrum_bars: 88, spectrum_rotate: true, spectrum_bg: 'ambient', constellation_density: 80, constellation_bg: 'black',
    constellation_style: 'network', constellation_box: false, highlighter_color: 'yellow', ripple_sensitivity: 1, book_style: 'page', book_size: 1,
    poster_color: 'album', skin_style: 'vinyl', skin_bg: 'fluid', sweep_style: 'sweep', sweep_glow: 0.6, focus_scenes: true, dynamic_island_enabled: false, auto_game_mode: true,
    lyrics_betterlyrics: true, bg_engine: 'webgl', bg_quality: '144', edge_glow: false, edge_glow_strength: 0.6, spectrum_style: 'ring', highlighter_style: 'inverted', controls_autohide: true, strict_reveal: true, search_source: 'spotify', spotify_client_id: '',
    favorite_scenes: ['spectrum', 'ripple', 'constellation', 'highlighter', 'book', 'skin', 'stack'],
  },
  monitors: [], roles: {}, role: 'overlay',
  hasMedia: false, track: null, cover: null, lyr: null, loading: false,
  clock: { base: 0, t0: performance.now(), playing: false, rate: 1 },
  duration: 0, offset: 0, panel: false, mode: 'idle',
  audioT: [0, 0, 0], audioV: [0, 0, 0], specT: new Float32Array(64), dsp: { o: 0, k: 0, s: 0, v: 0, a: 0 }, dspAt: 0, onsetLatch: 0, gameMode: false, prev: null, history: [],
};
let bridge = null;
let panelBuilt = false;

function cmd(name, data) { if (bridge) { try { bridge.command(name, JSON.stringify(data || {})); } catch (e) { console.error('cmd', e); } } }
function media(action) {
  if (!bridge) return;
  try {
    if (action === 'play_pause') bridge.mediaPlayPause();
    else if (action === 'next') bridge.mediaNext();
    else if (action === 'prev') bridge.mediaPrevious();
    else if (action === 'repeat') { if (bridge.mediaRepeat) bridge.mediaRepeat(); else cmd('repeat'); }
  } catch (e) { console.error('media', e); }
}
const fmt = (s) => { s = Math.max(0, Math.floor(s || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };

function posSec() {
  const c = S.clock;
  let p = c.base + (c.playing ? ((performance.now() - c.t0) / 1000) * c.rate : 0);
  if (S.duration > 0) p = Math.min(p, S.duration);
  return Math.max(0, p);
}
function setClock(position, playing, rate) { S.clock = { base: position || 0, t0: performance.now(), playing: !!playing, rate: rate || 1 }; }
const lyricMs = () => posSec() * 1000 + S.offset + (S.settings.global_offset || 0);

/* ---------------------------------------------------------------- renk yardimcilari */
function hexToRgb(h) { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
function rgbToHex(r, g, b) { return '#' + [r, g, b].map((x) => Math.round(clamp(x, 0, 255)).toString(16).padStart(2, '0')).join('').toUpperCase(); }
function hsvToRgb(h, s, v) {
  const f = (n) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return [f(5) * 255, f(3) * 255, f(1) * 255];
}
function rgbToHsv(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d) { if (mx === r) h = ((g - b) / d) % 6; else if (mx === g) h = (b - r) / d + 2; else h = (r - g) / d + 4; h *= 60; if (h < 0) h += 360; }
  return [h, mx ? d / mx : 0, mx];
}
function companion(hex) { const [h, s, v] = rgbToHsv(...hexToRgb(hex)); return rgbToHex(...hsvToRgb((h + 42) % 360, Math.max(.35, s * .75), Math.min(1, v + .15))); }

/* ---------------------------------------------------------------- soz modeli */
function buildTimeline(lyr) {
  if (!lyr) return [];
  let lines = lyr.lines || [];
  if (lyr.kind === 'plain') {
    const n = lines.length || 1;
    const total = (S.duration > 0 ? S.duration * 1000 : n * 3500) * 0.94;
    lines = lines.map((l, i) => ({ t: Math.round((i / n) * total), text: l.text, words: null }));
  }
  return lines;
}
function findIndex(lines, ms) {
  let lo = 0, hi = lines.length - 1, ans = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (lines[mid].t <= ms) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
  return ans;
}
const hasSynced = () => !!(S.lyr && timeline.length && S.lyr.kind !== 'instrumental' && S.lyr.kind !== 'none');
function statusText() {
  if (S.loading) return 'Sözler aranıyor…';
  if (!S.lyr) return '♪';
  if (S.lyr.kind === 'instrumental') return '♪ Enstrümantal';
  if (S.lyr.kind === 'none') return S.lyr.source === 'offline' ? 'Çevrimdışı · söz alınamadı' : 'Söz bulunamadı';
  return '♪';
}

/* ---------------------------------------------------------------- yay (spring) */
class Spring {
  constructor(x, k, z) { this.x = x; this.v = 0; this.to = x; this.k = k || 170; this.z = z || 0.78; }
  set(to) { this.to = to; }
  snap(x) { this.x = this.to = x; this.v = 0; }
  step(dt) {
    const c = 2 * Math.sqrt(this.k) * this.z;
    const a = -this.k * (this.x - this.to) - c * this.v;
    this.v += a * dt; this.x += this.v * dt;
    if (Math.abs(this.x - this.to) < 0.002 && Math.abs(this.v) < 0.002) { this.x = this.to; this.v = 0; return false; }
    return true;
  }
}

/* ================================================================
   LyricsView: Editorial / AMOLED kayan soz listesi
   ================================================================ */
class LyricsView {
  constructor(viewport, inner) {
    this.vp = viewport; this.inner = inner; this.lines = []; this.els = []; this.txt = []; this.tops = []; this.heights = [];
    this.y = []; this.v = []; this.active = -2; this.target = 0; this.laidOut = false; this.applied = new Set(); this.wordIdx = -1; this.wordEls = null;
    this.kl = null; this.klIdx = -1; this.kDone = new Set();
  }
  build(lines) {
    this.lines = lines; this.inner.textContent = ''; this.els = []; this.txt = []; this.applied.clear();
    this.active = -2; this.laidOut = false; this.wordEls = null; this.wordIdx = -1; this.kl = null; this.klIdx = -1; this.kDone = new Set();
    const frag = document.createDocumentFragment();
    lines.forEach((ln) => {
      const row = document.createElement('div'); row.className = 'line';
      const t = document.createElement('span'); t.className = 'txt';
      if (!ln.text) { t.classList.add('gap'); t.textContent = '• • •'; }
      else if (ln.words && ln.words.length) ln.words.forEach((w) => { const s = document.createElement('span'); s.className = 'w'; s.textContent = w.text; t.appendChild(s); });
      else t.textContent = ln.text;
      row.appendChild(t); frag.appendChild(row); this.els.push(row); this.txt.push(t);
    });
    this.inner.appendChild(frag);
    this.y = new Array(lines.length).fill(0); this.v = new Array(lines.length).fill(0);
  }
  layout() {
    if (!this.els.length || !this.vp.clientHeight) { this.laidOut = false; return; }
    this.tops = this.els.map((e) => e.offsetTop); this.heights = this.els.map((e) => e.offsetHeight);
    this.vh = this.vp.clientHeight; this.laidOut = true;
    const t = this.targetFor(Math.max(this.active, 0)); this.target = t;
    for (let i = 0; i < this.els.length; i++) { this.y[i] = t; this.v[i] = 0; this.els[i].style.transform = `translate3d(0,${t.toFixed(2)}px,0)`; }
    const keep = this.active; this.active = -2; this.setActive(keep, true);
  }
  targetFor(i) {
    if (!this.tops.length) return 0;
    const k = clamp(i, 0, this.tops.length - 1);
    return this.vh * 0.36 - (this.tops[k] + this.heights[k] / 2);
  }
  setActive(idx, force) {
    if (!this.els.length || (idx === this.active && !force)) return;
    const prev = this.active; this.active = idx;
    if (!this.laidOut) return;
    const jump = Math.abs(idx - prev) > 12;
    this.target = this.targetFor(Math.max(idx, 0));
    const lo = Math.max(0, idx - 6), hi = Math.min(this.els.length - 1, idx + 8);
    const next = new Set(); for (let i = lo; i <= hi; i++) next.add(i);
    this.applied.forEach((i) => { if (!next.has(i) && this.els[i]) this.els[i].className = 'line'; });
    next.forEach((i) => { this.els[i].className = 'line d' + (idx < 0 && i === 0 ? 1 : Math.min(4, Math.abs(i - idx))) + (i > idx ? ' fut' : ''); });
    this.applied = next;
    if (idx >= 0) this.els[idx].className = 'line d0';
    for (let i = 0; i < this.els.length; i++) {
      if (jump || i < lo - 8 || i > hi + 8) { this.y[i] = this.target; this.v[i] = 0; this.els[i].style.transform = `translate3d(0,${this.target.toFixed(2)}px,0)`; }
    }
    this.wordIdx = -1; this.wordEls = null;
    // Karaoke Sweep: aktif satir hazir soluk metin + ustunden akan parlak katman; gecmis satirlar parlak kalir
    if (this.kl && this.klIdx !== idx) { this.kl.complete(); this.kDone.add(this.klIdx); }
    this.kDone.forEach((i) => { if (i >= idx) { this.restore(i); this.kDone.delete(i); } });
    this.kl = null; this.klIdx = -1;
    if (idx >= 0 && this.lines[idx].text) { this.kl = new Karaoke.Line(this.txt[idx]); this.kl.set(idx, true); this.klIdx = idx; }
  }
  restore(i) { const t = this.txt[i], ln = this.lines[i]; if (t && ln) { t.textContent = ln.text || '• • •'; } }
  frame(dt, ms) {
    if (!this.laidOut) return;
    const a = this.active, lo = Math.max(0, a - 10), hi = Math.min(this.els.length - 1, a + 12);
    for (let i = lo; i <= hi; i++) {
      const dist = Math.abs(i - Math.max(a, 0)), k = 240 / (1 + dist * 0.11), c = 2 * Math.sqrt(k) * 0.80, dy = this.y[i] - this.target;
      if (Math.abs(dy) < 0.04 && Math.abs(this.v[i]) < 0.04) {
        if (this.y[i] !== this.target) { this.y[i] = this.target; this.v[i] = 0; this.els[i].style.transform = `translate3d(0,${this.target.toFixed(2)}px,0)`; }
        continue;
      }
      this.v[i] += (-k * dy - c * this.v[i]) * dt; this.y[i] += this.v[i] * dt;
      this.els[i].style.transform = `translate3d(0,${this.y[i].toFixed(2)}px,0)`;
    }
    if (this.kl) this.kl.frame(ms);
  }
  updateWords(ms) {
    const ws = this.lines[this.active].words; let wi = -1;
    for (let i = 0; i < ws.length; i++) { if (ws[i].t <= ms) wi = i; else break; }
    if (wi !== this.wordIdx) {
      for (let i = 0; i < this.wordEls.length; i++) {
        const el = this.wordEls[i]; el.classList.toggle('done', i < wi); el.classList.toggle('cur', i === wi);
        if (i !== wi) el.style.removeProperty('--p');
      }
      this.wordIdx = wi;
    }
    if (wi >= 0) {
      const nxt = wi + 1 < ws.length ? ws[wi + 1].t : (this.lines[this.active + 1] ? this.lines[this.active + 1].t : ws[wi].t + 700);
      this.wordEls[wi].style.setProperty('--p', clamp((ms - ws[wi].t) / Math.max(80, nxt - ws[wi].t), 0, 1).toFixed(3));
    }
  }
}

/* ================================================================
   CardStack: Verci kilit ekrani bildirim yigini (3D derinlik + kelime kelime akis)
   ================================================================ */
const GLYPHS = [
  '<svg viewBox="0 0 24 24"><path d="M9 17.5a2.5 2.5 0 1 1-2-2.45V5.2l11-2.2v11.5a2.5 2.5 0 1 1-2-2.45V7.6l-7 1.4z"/></svg>',
  '<svg viewBox="0 0 24 24"><path d="M12 20.3 10.6 19C5.6 14.5 2.5 11.7 2.5 8.3A4.6 4.6 0 0 1 7.1 3.7c1.9 0 3.5.9 4.9 2.5 1.4-1.6 3-2.5 4.9-2.5a4.6 4.6 0 0 1 4.6 4.6c0 3.4-3.1 6.2-8.1 10.7z"/></svg>',
  '<svg viewBox="0 0 24 24"><path d="M12 2.5 14 9.6l7.5 2.4-7.5 2.4L12 21.5l-2-7.1L2.5 12 10 9.6zM19 2l.8 2.2L22 5l-2.2.8L19 8l-.8-2.2L16 5l2.2-.8z"/></svg>',
  '<svg viewBox="0 0 24 24"><rect x="2.5" y="10" width="2.6" height="4" rx="1.3"/><rect x="6.8" y="6.5" width="2.6" height="11" rx="1.3"/><rect x="11.1" y="3" width="2.6" height="18" rx="1.3"/><rect x="15.4" y="7.5" width="2.6" height="9" rx="1.3"/><rect x="19.7" y="10.5" width="2.6" height="3" rx="1.3"/></svg>',
];
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

class CardStack {
  constructor(el, opts) {
    this.el = el; this.max = opts.max; this.gap = opts.gap; this.anchorBottom = !!opts.anchorBottom;
    this.cards = []; this.key = null; this.lastAgo = 0;
  }
  reset() { this.cards.forEach((c) => c.el.remove()); this.cards = []; this.key = null; }
  // words: [{text,t}] mutlak ms
  push(opts) {
    const el = document.createElement('div'); el.className = 'card';
    const icon = opts.cover ? `<img src="${opts.cover}" alt="">` : GLYPHS[((opts.glyph % GLYPHS.length) + GLYPHS.length) % GLYPHS.length];
    el.innerHTML = `<div class="ic">${icon}</div><div class="bd"><div class="ttl">${esc(opts.title || '')}</div><div class="tx"></div></div><div class="ago">now</div>`;
    const tx = el.querySelector('.tx');
    // metin kartin icinde en bastan hazir; Karaoke Sweep parlak rengi kelimelerin ustunden akitir
    const kl = new Karaoke.Line(tx, { cls: 'cd-w' }); kl.set(opts.src, true);
    this.el.appendChild(el);
    const card = { el, kl, born: performance.now(), ago: el.querySelector('.ago'),
      y: new Spring(0, 220, 0.944), s: new Spring(0.94, 220, 0.944), o: new Spring(0, 160, 1), h: 0, dying: false };
    if (opts.instant && typeof opts.src === 'number') kl.complete();
    this.cards.unshift(card);
    this.measure();
    // giris: ustten yay ile
    card.y.snap(-28); card.o.snap(opts.instant ? 1 : 0); card.s.snap(opts.instant ? 1 : 0.94);
    this.retarget(opts.instant);
    return card;
  }
  measure() { this.cards.forEach((c) => { c.h = c.el.offsetHeight || c.h; }); }
  retarget(instant) {
    const live = this.cards.filter((c) => !c.dying);
    let y = 0; const tgt = [];
    live.forEach((c, i) => {
      if (i === 0) { tgt.push([0, 1, 1]); y = c.h + this.gap; }
      else if (i < this.max - 1) { tgt.push([y, 1, 0.92]); y += c.h + this.gap; }
      else if (i === this.max - 1) {
        const prev = live[i - 1], py = tgt[i - 1][0];
        tgt.push([py + prev.h + 12 - c.h * 0.92, 0.92, 0.35]);
      } else tgt.push(null);
    });
    if (live.length === 1 || this.max === 1) tgt[0] = [0, 1, 1];
    const total = live.length ? Math.max(...tgt.filter(Boolean).map((t, i) => t[0] + live[i].h * t[1])) : 0;
    const shift = this.anchorBottom ? (this.el.parentElement.clientHeight - total) : 0;
    live.forEach((c, i) => {
      const t = tgt[i];
      if (!t) { c.dying = true; c.o.set(0); c.s.set(0.86); c.el.style.zIndex = '0'; return; }
      c.y.set(t[0] + shift); c.s.set(t[1]); c.o.set(t[2]);
      c.el.style.zIndex = String(10 - i);
      c.el.classList.toggle('depth', i === this.max - 1 && this.max > 1 && i > 0);
      if (instant) { c.y.snap(t[0] + shift); c.s.snap(t[1]); c.o.snap(t[2]); }
    });
  }
  frame(dt, ms) {
    for (let i = this.cards.length - 1; i >= 0; i--) {
      const c = this.cards[i];
      c.y.step(dt); c.s.step(dt); c.o.step(dt);
      c.el.style.transform = `translate3d(0,${c.y.x.toFixed(2)}px,0) scale(${c.s.x.toFixed(4)})`;
      c.el.style.opacity = clamp(c.o.x, 0, 1).toFixed(3);
      if (c.dying && c.o.x < 0.02) { c.el.remove(); this.cards.splice(i, 1); continue; }
      if (i < 2 && !c.dying) c.kl.frame(ms);
    }
    const now = performance.now();
    if (now - this.lastAgo > 1000) {
      this.lastAgo = now;
      this.cards.forEach((c, i) => {
        const s = Math.floor((now - c.born) / 1000);
        c.ago.textContent = i === 0 || s < 2 ? 'now' : (s < 60 ? `${s}s ago` : `${Math.floor(s / 60)}m ago`);
      });
    }
  }
}

/* geriye uyumluluk: kelime zamanlamasi artik Karaoke Sweep Engine'den gelir */
function cardWords(idx) { return Karaoke.words(idx); }

function cardOpts(idx, instant) {
  const st = S.settings;
  const cover = st.stack_icon === 'cover' && S.cover && S.cover.data ? S.cover.data : null;
  const title = S.track ? S.track.title + (S.track.artist ? ' · ' + S.track.artist : '') : 'LuneWin';
  if (idx === 'intro') return { title: S.track ? S.track.app || 'Now Playing' : 'LuneWin', src: S.track ? S.track.title : '♪', glyph: 0, cover, instant: true };
  if (typeof idx === 'string') return { title, src: idx, glyph: 3, cover, instant: true };
  return { title, src: idx, glyph: idx, cover, instant };
}

const mainStack = new CardStack($('sk-stack'), { max: 3, gap: 12 });
const ovStack = new CardStack($('ov-stack'), { max: 2, gap: 10, anchorBottom: false });
let stackIdx = null, ovIdx = null;

function driveStack(stack, idx, ms, lastIdx) {
  if (!S.hasMedia) { if (stack.key !== 'none') { stack.reset(); stack.key = 'none'; } return null; }
  if (!hasSynced()) {
    const k = 'status:' + statusText();
    if (stack.key !== k) { stack.reset(); stack.key = k; stack.push(cardOpts(statusText())); }
    return null;
  }
  if (stack.key !== 'lyr') { stack.reset(); stack.key = 'lyr'; lastIdx = null; }
  if (idx === lastIdx) return idx;
  if (lastIdx !== null && idx === lastIdx + 1) { stack.push(cardOpts(idx, false)); return idx; }
  // atlama / ilk yukleme / geri sarma: yigini yeniden kur
  stack.reset(); stack.key = 'lyr';
  if (idx < 0) { stack.push(cardOpts('intro')); return idx; }
  const from = Math.max(0, idx - (stack.max - 1));
  for (let i = from; i < idx; i++) stack.push(cardOpts(i, true));
  stack.push(cardOpts(idx, false));
  return idx;
}

/* ================================================================
   Lyrics views
   ================================================================ */
const stageView = new LyricsView($('st-vp'), $('st-inner'));
const amoledView = new LyricsView($('am-vp'), $('am-inner'));
let timeline = [];

/* v4 locale: sarkinin dili (Turkce harf var mi) -> #app lang; CSS uppercase ingilizcede I/i kullanir (ANİMAL olmaz) */
function songLang() {
  const t = (S.track ? (S.track.title || '') + ' ' + (S.track.artist || '') : '') + ' ' + timeline.slice(0, 60).map((l) => l.text).join(' ');
  app.lang = /[çğıöşüÇĞİÖŞÜ]/.test(t) ? 'tr' : 'en';
  $('panel').lang = 'tr';
}
/* v4 locale: sahnelerin yazdigi her metin kendi diline gore lang alir (Ingilizce satir ANİMAL/GUİDE olmaz) */
const TRX = /[çğıöşüÇĞİÖŞÜ]/;
new MutationObserver((list) => {
  for (const m of list) {
    const el = m.type === 'characterData' ? m.target.parentElement : m.target;
    if (!el || el.nodeType !== 1 || el.closest('#panel')) continue;
    const tx = el.textContent; if (!tx || tx.length > 600) continue;
    el.lang = TRX.test(tx) ? 'tr' : 'en';
  }
}).observe(app, { subtree: true, childList: true, characterData: true });
function rebuildLyrics() {
  timeline = buildTimeline(S.lyr);
  songLang();
  const synced = hasSynced();
  stageView.build(synced ? timeline : []);
  amoledView.build(synced ? timeline : []);
  capIdx = -3; secIdx = -3; stackIdx = null; ovIdx = null; mainStack.key = null; ovStack.key = null;
  updateNotes(); applyMode(true); SceneManager.lyrics();
}
function updateNotes() {
  let note = '';
  if (S.loading) note = 'Sözler aranıyor…';
  else if (S.lyr) {
    if (S.lyr.kind === 'none') note = S.lyr.source === 'offline' ? 'Çevrimdışı · söz alınamadı' : 'Söz bulunamadı';
    else if (S.lyr.kind === 'instrumental') note = 'Enstrümantal';
    else if (S.lyr.kind === 'plain') note = 'Senkronsuz söz';
  }
  $('st-note').textContent = note; $('am-note').textContent = note;
  const wave = S.hasMedia && S.lyr && (S.lyr.kind === 'instrumental' || S.lyr.kind === 'none');
  $('editorial').classList.toggle('show-wave', !!wave);
}

/* ================================================================
   Mod ve ayarlar
   ================================================================ */
function windowMode() {
  const r = S.role;
  if (r === 'overlay') return 'overlay';
  if (r === 'secondary') return 'secondary';
  if (FULL_MODES.includes(r)) return r;
  return S.settings.fullscreen_mode;
}
function computeMode() {
  const m = windowMode();
  if (m === 'overlay') return 'overlay';
  if (!S.hasMedia) return 'idle';
  return m;
}
function activeView() { return S.mode === 'editorial' ? stageView : S.mode === 'amoled' ? amoledView : null; }
function applyMode(force) {
  const m = computeMode();
  app.classList.toggle('full', S.role !== 'overlay');
  app.classList.toggle('pure', windowMode() === 'amoled');
  syncDock();
  if (m === S.mode && !force) return;
  const prev = S.mode;
  S.mode = m; app.dataset.mode = m;
  const sceneId = m === 'overlay' && S.settings.overlay_style === 'spectrum' && !S.settings.dynamic_island_enabled ? 'spectrum' : m;   // seffaf masaustu spektrum (click-through)
  app.classList.toggle('sc-transparent', sceneId !== m);
  SceneManager.activate(sceneId);
  if (prev !== m) { stackIdx = null; ovIdx = null; mainStack.key = null; ovStack.key = null; lastSec = -1; }
  updateGl();
  requestAnimationFrame(() => { const v = activeView(); if (v) v.layout(); drawClocks(true); });
}

/* v4: WebGL Kawarp arka plani yalnizca klasik modlarda ve gorunurken calisir (sahneler kendi zeminini cizer) */
const GL_MODES = new Set(['stack', 'center', 'editorial', 'idle']);
let glProfile = null;
function updateGl() {
  const s = S.settings;
  if (!window.Kawarp) return;
  if (s.bg_engine === 'webgl' && !Kawarp.ok && !Kawarp.err) Kawarp.init($('bg'));
  if (Kawarp.ok && glProfile !== s.bg_quality) { glProfile = s.bg_quality; Kawarp.setProfile(s.bg_quality); }
  const on = Kawarp.ok && s.bg_engine === 'webgl' && s.bg_style !== 'black' && GL_MODES.has(S.mode) && S.role !== 'overlay' && !S.gameMode && !app.classList.contains('pure');   // seffaf/katmanli overlay penceresinde ASLA WebGL
  Kawarp.setActive(on);
  app.classList.toggle('gl-on', on);
}

function applyBorder() {
  const s = S.settings;
  root.style.setProperty('--bw', s.border_width + 'px');
  root.style.setProperty('--br', s.border_radius + 'px');
  root.style.setProperty('--glow-w', (6 + 70 * s.border_glow).toFixed(1) + 'px');
  root.style.setProperty('--spd', (14 / clamp(s.border_speed, 0.2, 3)).toFixed(2) + 's');
  app.dataset.border = s.border_style;
  app.classList.toggle('no-frame', !s.border_enabled);
  app.classList.toggle('border-anim', !!s.border_animate);
  app.classList.toggle('custom-color', !s.border_match);
  if (!s.border_match) { root.style.setProperty('--cc1', s.border_color); root.style.setProperty('--cc2', companion(s.border_color)); }
  $('fr-glow').style.display = s.border_glow <= 0.001 ? 'none' : '';
}
function applySettings() {
  const s = S.settings;
  root.style.setProperty('--lyric-size', s.lyric_size);
  root.style.setProperty('--blur', s.blur_depth);
  root.style.setProperty('--spacing', s.line_spacing);
  app.dataset.corner = s.overlay_corner;
  app.dataset.bg = s.bg_style;
  app.classList.toggle('edge-on', !!s.edge_glow);
  app.classList.toggle('autohide', !!s.controls_autohide);
  app.classList.toggle('strict', s.strict_reveal !== false);
  updateGl();
  app.classList.toggle('island-mode', !!s.dynamic_island_enabled);
  if (!s.dynamic_island_enabled) app.classList.remove('island-open');
  requestAnimationFrame(reportIsland);
  ['segoe', 'inter', 'sf', 'mono', 'playfair', 'condensed'].forEach((f) => app.classList.toggle('font-' + f, s.font === f));
  Karaoke.applySettings(app, s);
  app.classList.toggle('no-capsule', !s.capsule_enabled);
  app.classList.toggle('ov-stack', s.overlay_style === 'stack');
  app.classList.toggle('no-clock', !s.show_clock);
  app.classList.toggle('clock-dot', s.clock_style === 'dot');
  app.classList.toggle('align-center', s.text_align === 'center');
  const anchor = s.overlay_corner.startsWith('bottom') ? 'bottom' : 'top';
  document.querySelector('.ov-stack-wrap').dataset.anchor = anchor;
  ovStack.anchorBottom = anchor === 'bottom';
  applyBorder();
  applyMode(true);
  SceneManager.settings();
  syncPanel();
}
function applyRole() { S.role = S.roles[WID] || S.role; applyMode(true); requestAnimationFrame(reportIsland); }
function applyPalette(p) {
  if (!p) return;
  root.style.setProperty('--primary', p.primary);
  root.style.setProperty('--secondary', p.secondary);
  root.style.setProperty('--deep', p.deep);
  const rgbp = hexToRgb(p.primary); if (rgbp) root.style.setProperty('--p-rgb', rgbp.join(' '));
}
function setCover(c) {
  S.cover = c; if (!c) return;
  applyPalette(c.palette);
  const has = !!c.data;
  ['st-cover', 'cap-cover', 'c-cover', 'sk-now-cover', 'is-cover'].forEach((id) => {
    const im = $(id);
    if (has) { im.src = c.data; im.classList.add('on'); } else { im.classList.remove('on'); im.removeAttribute('src'); }
  });
  root.style.setProperty('--cover', has ? `url("${c.data}")` : 'none');
  app.classList.toggle('has-cover', has);
  if (window.Kawarp && Kawarp.ok) { Kawarp.setPalette(c.palette); Kawarp.setImage(has ? c.data : null); }
  SceneManager.cover();
}
function setIslandTrack(t) {
  $('is-title').textContent = t ? t.title || '' : ''; $('is-artist').textContent = t ? t.artist || '' : '';
}
function setTrack(t) {
  S.track = t; if (!t) return;
  S.duration = t.duration || 0;
  const tt = t.title || '—', ar = t.artist || '';
  $('st-title').textContent = tt; $('st-artist').textContent = ar; $('st-album').textContent = t.album || ''; $('st-app').textContent = t.app || '';
  $('am-title').textContent = tt; $('am-artist').textContent = ar;
  $('cap-title').textContent = tt; $('cap-artist').textContent = ar;
  $('c-title').textContent = tt; $('c-artist').textContent = ar; $('c-app').textContent = t.app || 'Medya';
  $('sec-meta').textContent = [t.title, t.artist].filter(Boolean).join(' — ');
  $('sk-now-text').textContent = [t.title, t.artist].filter(Boolean).join(' · ');
  setIslandTrack(t);
  setDurations();
  setClock(t.position, t.playing, t.rate);
  setPlayIcon(t.playing);
  SceneManager.track();
}
function setDurations() { ['st-dur', 'am-dur', 'c-dur'].forEach((id) => { $(id).textContent = fmt(S.duration); }); }
function setPlayIcon(playing) {
  const path = playing ? '<path d="M7 5h4v14H7zM13 5h4v14h-4z"/>' : '<path d="M8 5v14l11-7z"/>';
  document.querySelectorAll('.pp-icon').forEach((el) => { el.innerHTML = path; });
}
function toast(text) {
  const el = $('toast'); el.textContent = text; el.classList.add('on');
  clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('on'), 1700);
}
function sceneToast(text) {
  const el = $('scene-toast'); el.textContent = text; el.classList.add('on');
  clearTimeout(sceneToast.t); sceneToast.t = setTimeout(() => el.classList.remove('on'), 1500);
}
function applyInsets() {
  const m = S.monitors.find((x) => x.id === WID); const ins = (m && m.insets) || {};
  ['top', 'right', 'bottom', 'left'].forEach((k) => root.style.setProperty('--inset-' + k, (ins[k] || 0) + 'px'));
}

/* 0ms canli ayar: once yerelde uygula, sonra Python'a (atomik kayit) gonder */
function setLocal(key, value) {
  S.settings[key] = value;
  applySettings();
  cmd('set_setting', { key, value });
}

/* ================================================================
   Olaylar (Python -> JS)
   ================================================================ */
function onEvent(raw) {
  let msg; try { msg = JSON.parse(raw); } catch (e) { return; }
  const d = msg.data;
  try {
    switch (msg.type) {
      case 'track': if (S.track && (S.track.title !== d.title || S.track.artist !== d.artist)) S.prev = { track: S.track, cover: S.cover };
        S.hasMedia = true; S.lyr = null; S.loading = true; S.offset = 0; setTrack(d); rebuildLyrics(); updateIdleCap(); break;
      case 'cover': setCover(d); break;
      case 'sync':
        setClock(d.position, d.playing, d.rate);
        if (d.duration && Math.abs(d.duration - S.duration) > 0.4) { S.duration = d.duration; setDurations(); if (S.lyr && S.lyr.kind === 'plain') rebuildLyrics(); }
        if (d.reason === 'seek') { stackIdx = null; ovIdx = null; mainStack.key = null; ovStack.key = null; }
        setPlayIcon(d.playing); break;
      case 'none': S.hasMedia = false; S.track = null; S.lyr = null; S.loading = false; rebuildLyrics(); updateIdleCap(); break;
      case 'lyrics_loading': S.loading = true; updateNotes(); mainStack.key = null; ovStack.key = null; break;
      case 'lyrics': S.lyr = d; S.loading = false; S.offset = d.offset || 0; rebuildLyrics(); syncPanel(); break;
      case 'offset': S.offset = d.ms; syncPanel(); if (d.toast) toast('Şarkı ofseti: ' + (d.ms > 0 ? '+' : '') + d.ms + ' ms'); break;
      case 'settings': mergeSettings(d); break;
      case 'monitors': S.monitors = d; applyInsets(); syncPanel(); break;
      case 'roles': S.roles = d; applyRole(); break;
      case 'drawer': if (d.wid === WID) setPanel(d.open); else if (d.open && S.panel) setPanel(false); break;
      case 'toast': toast(d.text); break;
      case 'connections': renderConnections(d); break;
      case 'search_results': if (d.q === srIn.value.trim()) renderSearch(d); break;
      case 'search_played': if (d.how === 'error') toast('Spotify açılamadı'); break;
      case 'game': setGameMode(!!d.on); break;
      case 'scene_toast': sceneToast(d.text); break;
      case 'history': S.history = d || []; SceneManager.history(); break;
      case 'island': if (d.wid === WID) { app.classList.toggle('island-open', !!d.open); } break;
      default: break;
    }
  } catch (e) { console.error('event', msg.type, e && e.stack || e); }
}
function mergeSettings(d) {
  // surukleme sirasinda kendi degisikligimiz geri gelirse slider'i ezmemek icin aktif kontrolu koru
  const active = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.key : null;
  const keepVal = active ? S.settings[active] : undefined;
  S.settings = Object.assign(S.settings, d);
  if (active && dragging) S.settings[active] = keepVal;
  applySettings();
}
function applySnapshot(s) {
  S.settings = Object.assign(S.settings, s.settings || {});
  S.monitors = s.monitors || []; S.roles = s.roles || {}; S.role = S.roles[WID] || S.role; applyInsets();
  S.hasMedia = !!s.hasMedia; S.offset = s.offset || 0; S.loading = !!s.lyricsLoading; S.history = s.history || [];
  if (s.audio) S.audioT = s.audio;
  if (s.track) setTrack(s.track);
  if (s.sync && s.hasMedia) { S.duration = s.sync.duration || S.duration; setDurations(); setClock(s.sync.position, s.sync.playing, s.sync.rate); setPlayIcon(s.sync.playing); }
  if (s.cover) setCover(s.cover);
  S.lyr = s.lyrics || null;
  applySettings(); rebuildLyrics(); updateIdleCap();
  if (s.drawer === WID) setPanel(true);
}

/* ================================================================
   Floating Dock
   ================================================================ */
let dockTimer = 0;
function showDock(on) {
  clearTimeout(dockTimer);
  if (on) app.classList.add('dock-on');
  else dockTimer = setTimeout(() => { if (!dockHover && !searchOpen) app.classList.remove('dock-on'); }, 650);
}
let dockHover = false;
$('dock').addEventListener('mouseenter', () => { dockHover = true; showDock(true); });
$('dock').addEventListener('mouseleave', () => { dockHover = false; showDock(false); wake(); });
$('dock-zone').addEventListener('mousemove', () => showDock(true));
$('dock-zone').addEventListener('mouseleave', () => showDock(false));
document.querySelectorAll('[data-setmode]').forEach((b) => b.addEventListener('click', () => {
  const m = b.dataset.setmode;
  if (m !== 'overlay' && S.settings.monitor_sync) { S.settings.fullscreen_mode = m; applySettings(); }
  cmd('set_mode', { mode: m, wid: WID });
}));
/* ================= v4.5: Sarki arama =================
   Yazdikca (450 ms bekleme) Python'a 'search' -> iTunes sonuclari; tiklama / Enter -> 'search_play' (Spotify'da acilir). */
let searchOpen = false, srTimer = 0, srItems = [], srSel = -1;
const srIn = $('sr-input'), srList = $('sr-list'), srBox = $('search');
const fmtDur = (s) => s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : '';
function setSearch(open) {
  if (searchOpen === open) return;
  searchOpen = open; app.classList.toggle('search-open', open); srBox.setAttribute('aria-hidden', open ? 'false' : 'true');
  if (open) { showDock(true); wake(); } else { srIn.blur(); showDock(false); wake(); }
}
const SRC_NAMES = { spotify: 'Spotify', ytmusic: 'YouTube Music', apple: 'Apple Music', itunes: 'iTunes → Spotify' };
function renderSearchHead() {
  const cur = S.settings.search_source || 'spotify';
  $('sr-src').innerHTML = ['spotify', 'ytmusic', 'apple'].map((k) => `<button class="sr-chip${k === cur ? ' on' : ''}" data-src="${k}">${SRC_NAMES[k]}</button>`).join('');
}
function renderSearch(d) {
  srItems = d.items || []; srSel = srItems.length ? 0 : -1;
  srList.textContent = '';
  if (d.error) { srList.innerHTML = `<div class="sr-empty">${d.error}</div>`; return; }
  if (!srItems.length) { srList.innerHTML = `<div class="sr-empty">${srIn.value.trim().length < 2 ? 'Aramak için yaz…' : 'Sonuç yok'}</div>`; return; }
  srItems.forEach((it, i) => {
    const b = document.createElement('button'); b.className = 'sr-item' + (i === srSel ? ' sel' : ''); b.setAttribute('role', 'option');
    const img = document.createElement('img'); img.src = it.art || ''; img.alt = ''; img.loading = 'lazy';
    const tx = document.createElement('span'); tx.className = 'sr-tx';
    const t = document.createElement('b'); t.textContent = it.title; const a = document.createElement('i'); a.textContent = it.artist + (it.album ? ' · ' + it.album : '') + (it.source === 'itunes' ? '  ·  Spotify\'da aranır' : '');
    tx.append(t, a);
    const du = document.createElement('span'); du.className = 'sr-du'; du.textContent = fmtDur(it.duration);
    b.append(img, tx, du);
    b.addEventListener('click', () => playResult(i));
    srList.appendChild(b);
  });
}
function renderConnections(d) {
  const sp = d.spotify || {};
  const st = $('cn-sp-status'); if (!st) return;
  st.textContent = sp.connected ? `Bağlı · ${sp.user || 'hesap'}${sp.product && sp.product !== 'premium' ? ' (Premium değil: şarkı açılır, çalma için tık gerekebilir)' : ''}`
    : (sp.hasClientId ? 'Client ID kayıtlı · Bağla\'ya bas' : 'Client ID gerekli (Nasıl?)');
  $('cn-sp-connect').hidden = !!sp.connected; $('cn-sp-off').hidden = !sp.connected;
  if (document.activeElement !== $('cn-sp-id')) $('cn-sp-id').value = S.settings.spotify_client_id || '';
  $('cn-yt-status').textContent = d.ytmusic && d.ytmusic.available ? 'Giriş gerekmez · tarayıcıda çalar' : "'ytmusicapi' kurulu değil · install.bat'i çalıştır";
  S.conn = d;
}
function playResult(i) { if (i < 0 || i >= srItems.length) return; cmd('search_play', { idx: i }); srIn.value = ''; setSearch(false); }
srIn.addEventListener('focus', () => { renderSearchHead(); setSearch(true); });
$('sr-src').addEventListener('mousedown', (e) => e.preventDefault());
$('sr-src').addEventListener('click', (e) => {
  const b = e.target.closest('[data-src]'); if (!b) return;
  setLocal('search_source', b.dataset.src); renderSearchHead();
  const q = srIn.value.trim(); if (q.length >= 2) { srList.innerHTML = '<div class="sr-empty">Aranıyor…</div>'; cmd('search', { q, source: b.dataset.src }); }
  srIn.focus();
});
srIn.addEventListener('input', () => {
  setSearch(true); clearTimeout(srTimer);
  const q = srIn.value.trim();
  if (q.length < 2) { renderSearch({ items: [] }); return; }
  srList.innerHTML = '<div class="sr-empty">Aranıyor…</div>';
  srTimer = setTimeout(() => cmd('search', { q, source: S.settings.search_source || 'spotify' }), 450);
});
srIn.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Escape') { srIn.value = ''; setSearch(false); }
  else if (e.key === 'Enter') { clearTimeout(srTimer); if (srItems.length) playResult(Math.max(0, srSel)); else if (srIn.value.trim().length >= 2) cmd('search', { q: srIn.value.trim() }); }
  else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault(); if (!srItems.length) return;
    srSel = (srSel + (e.key === 'ArrowDown' ? 1 : -1) + srItems.length) % srItems.length;
    srList.querySelectorAll('.sr-item').forEach((el, i) => el.classList.toggle('sel', i === srSel));
    const el = srList.children[srSel]; if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
  }
});
document.addEventListener('mousedown', (e) => { if (searchOpen && !srBox.contains(e.target) && !$('dock').contains(e.target)) setSearch(false); });
window.addEventListener('keydown', (e) => {
  if (S.role === 'overlay' || S.panel) return;
  if ((e.ctrlKey && (e.key === 'f' || e.key === 'F')) || (e.key === '/' && document.activeElement !== srIn)) { e.preventDefault(); showDock(true); srIn.focus(); srIn.select(); }
});
$('dk-border').addEventListener('click', () => cmd('toggle_border'));
$('dk-sync').addEventListener('click', () => { setLocal('monitor_sync', !S.settings.monitor_sync); toast('Monitör senkronu ' + (S.settings.monitor_sync ? 'açık' : 'kapalı')); });
$('dk-settings').addEventListener('click', () => cmd('open_drawer', { wid: WID }));
function syncDock() {
  const m = windowMode();
  document.querySelectorAll('[data-setmode]').forEach((b) => b.classList.toggle('on', b.dataset.setmode === m));
  $('dk-border').classList.toggle('on', !!S.settings.border_enabled && S.settings.border_style !== 'off');
  $('dk-sync').classList.toggle('on', !!S.settings.monitor_sync);
}

/* ================================================================
   Kontrol paneli
   ================================================================ */
const SCENE_LIST = SceneManager.list();
const ROLE_NAMES = Object.assign({ fullscreen: 'Tam Ekran (genel mod)', stack: 'Notification Stack', center: 'Lune Center Player', editorial: 'Lune Editorial Stage', amoled: 'Pure AMOLED' },
  Object.fromEntries(SCENE_LIST.map((x) => [x.id, x.label])), { overlay: 'Verci Desktop Overlay', secondary: 'İkincil (Büyük Söz + Saat)', off: 'Kapalı' });
const CLASSIC = [['stack', 'Notification Stack', 'Bildirim yığını'], ['center', 'Lune Center Player', 'Ortada kapak'], ['editorial', 'Lune Editorial Stage', 'Kayan sözler'],
  ['amoled', 'Pure AMOLED', 'Saf siyah · dot-matrix'], ['overlay', 'Verci Desktop Overlay', 'Köşe kapsülü']];
const PV = (() => {
  const w = (b) => `<svg viewBox="0 0 100 46" preserveAspectRatio="xMidYMid slice">${b}</svg>`;
  const ring = (() => { let l = ''; for (let i = 0; i < 28; i++) { const a = i / 28 * 6.2832, r1 = 11 + 3 + ((i * 7) % 7); l += `<line x1="${(72 + Math.cos(a) * 11).toFixed(1)}" y1="${(23 + Math.sin(a) * 11).toFixed(1)}" x2="${(72 + Math.cos(a) * r1).toFixed(1)}" y2="${(23 + Math.sin(a) * r1).toFixed(1)}" stroke="#fff" stroke-width="1.7" stroke-linecap="round" opacity=".85"/>`; } return l; })();
  return {
    stack: w('<rect x="12" y="6" width="76" height="14" rx="5" fill="#fff" opacity=".9"/><rect x="18" y="24" width="64" height="9" rx="4" fill="#fff" opacity=".5"/><rect x="24" y="37" width="52" height="5" rx="2.5" fill="#fff" opacity=".28"/>'),
    center: w('<rect x="38" y="4" width="24" height="24" rx="6" fill="#fff" opacity=".85"/><rect x="30" y="33" width="40" height="3" rx="1.5" fill="#fff" opacity=".6"/><circle cx="50" cy="42" r="2.2" fill="#fff"/>'),
    editorial: w('<rect x="8" y="10" width="26" height="26" rx="5" fill="#fff" opacity=".85"/><rect x="42" y="9" width="48" height="6" rx="3" fill="#fff"/><rect x="42" y="20" width="38" height="5" rx="2.5" fill="#fff" opacity=".55"/><rect x="42" y="30" width="44" height="5" rx="2.5" fill="#fff" opacity=".3"/>'),
    amoled: w('<rect width="100" height="46" fill="#000"/><g fill="#fff"><circle cx="30" cy="23" r="2"/><circle cx="38" cy="23" r="2"/><circle cx="46" cy="23" r="2"/><circle cx="54" cy="23" r="2"/><circle cx="62" cy="23" r="2"/><circle cx="70" cy="23" r="2"/></g>'),
    overlay: w('<rect x="6" y="5" width="88" height="36" rx="7" fill="none" stroke="#fff" stroke-width="1.6" stroke-dasharray="4 3" opacity=".6"/><rect x="52" y="26" width="38" height="11" rx="5" fill="#fff" opacity=".85"/>'),
    spectrum: w(`${ring}<circle cx="72" cy="23" r="9" fill="#fff" opacity=".3"/><rect x="8" y="16" width="38" height="6" rx="3" fill="#fff"/><rect x="8" y="26" width="28" height="4" rx="2" fill="#fff" opacity=".4"/>`),
    constellation: w('<rect width="100" height="46" fill="#02040c"/><polyline points="10,30 30,14 52,28 74,12 92,26" fill="none" stroke="#fff" stroke-width="1" opacity=".7"/><g fill="#fff"><circle cx="10" cy="30" r="2"/><circle cx="30" cy="14" r="2.4"/><circle cx="52" cy="28" r="2"/><circle cx="74" cy="12" r="2.6"/><circle cx="92" cy="26" r="2"/></g><g fill="#fff" opacity=".5"><circle cx="20" cy="40" r=".7"/><circle cx="64" cy="6" r=".7"/><circle cx="84" cy="40" r=".7"/><circle cx="42" cy="6" r=".7"/></g>'),
    highlighter: w('<rect width="100" height="46" fill="#000"/><rect x="38" y="15" width="26" height="12" rx="3" fill="#E8FF00"/><rect x="8" y="17" width="26" height="8" rx="2" fill="#fff" opacity=".25"/><rect x="42" y="18" width="18" height="6" rx="2" fill="#000"/><rect x="68" y="17" width="24" height="8" rx="2" fill="#fff" opacity=".25"/><rect x="8" y="31" width="60" height="8" rx="2" fill="#fff" opacity=".22"/>'),
    ripple: w('<g fill="none" stroke="#fff"><circle cx="82" cy="34" r="10" opacity=".9"/><circle cx="82" cy="34" r="18" opacity=".5"/><circle cx="82" cy="34" r="27" opacity=".25"/></g><circle cx="82" cy="34" r="7" fill="#fff" opacity=".7"/><rect x="8" y="12" width="40" height="8" rx="2" fill="#fff" opacity=".35"/><rect x="8" y="24" width="52" height="9" rx="2" fill="#fff"/>'),
    book: w('<rect width="100" height="46" fill="#f1e9d6"/><g fill="#1b1712" opacity=".7"><rect x="10" y="9" width="80" height="2.4" rx="1.2"/><rect x="10" y="16" width="70" height="2.4" rx="1.2"/><rect x="10" y="23" width="78" height="2.4" rx="1.2"/><rect x="10" y="30" width="60" height="2.4" rx="1.2"/></g><rect x="10" y="22" width="44" height="5" rx="1" fill="#E4572E" opacity=".45"/>'),
    skin: w('<defs><linearGradient id="pvg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7c5cff"/><stop offset="1" stop-color="#ff6a88"/></linearGradient></defs><rect width="100" height="46" fill="url(#pvg)"/><text x="50" y="13" font-size="10" font-weight="800" fill="#fff" fill-opacity=".8" text-anchor="middle" font-family="Segoe UI">20:17</text><circle cx="50" cy="26" r="8" fill="#0d0d0f"/><circle cx="50" cy="26" r="3" fill="#ff6a88"/><rect x="18" y="37" width="64" height="6" rx="3" fill="#fff" opacity=".35"/>'),
  };
})();
const SCENE_NAMES = ROLE_NAMES;
const SWATCHES = ['#E4572E', '#FF2D55', '#BF5AF2', '#5E5CE6', '#0A84FF', '#64D2FF', '#30D158', '#FFD60A'];
const RANGES = {
  border_speed: [0.2, 3, 0.1, (v) => v.toFixed(1) + '×'], border_width: [1, 14, 1, (v) => v + ' px'], border_glow: [0, 1, 0.01, (v) => Math.round(v * 100) + '%'],
  border_radius: [0, 36, 1, (v) => v + ' px'], border_audio: [0, 1, 0.01, (v) => Math.round(v * 100) + '%'], lyric_size: [0.6, 1.6, 0.05, (v) => Math.round(v * 100) + '%'],
  line_spacing: [0.8, 2, 0.05, (v) => v.toFixed(2) + '×'], blur_depth: [0, 2, 0.1, (v) => v.toFixed(1)], global_offset: [-2000, 2000, 50, (v) => (v > 0 ? '+' : '') + v + ' ms'],
  spectrum_sensitivity: [0.4, 2.5, 0.05, (v) => Math.round(v * 100) + '%'], edge_glow_strength: [0, 1, 0.01, (v) => Math.round(v * 100) + '%'], spectrum_bars: [24, 96, 4, (v) => v + ' çubuk'], sweep_glow: [0, 1, 0.01, (v) => Math.round(v * 100) + '%'],
  constellation_density: [30, 160, 5, (v) => v + ' yıldız'], ripple_sensitivity: [0.4, 2.5, 0.05, (v) => Math.round(v * 100) + '%'], book_size: [0.7, 1.6, 0.05, (v) => Math.round(v * 100) + '%'],
};
let dragging = false;

function setPanel(open) {
  const was = S.panel;
  S.panel = !!open; app.classList.toggle('panel-open', S.panel); $('panel').setAttribute('aria-hidden', S.panel ? 'false' : 'true');
  if (was !== S.panel) { panelAnim = true; clearTimeout(panelAnimT); panelAnimT = setTimeout(() => { panelAnim = false; }, 700); }
  if (S.panel) { syncPanel(); drawWheel(); cmd('connections'); }
  wake();   // panel acikken zamanlayici kurulmaz; kapaninca 3 sn sayaci yeniden baslar
}
const rSwitch = (label, key) => `<div class="row"><label>${label}</label><div class="sw"><input type="checkbox" data-key="${key}"><span></span></div></div>`;
const rRange = (label, key) => { const [a, b, st] = RANGES[key]; return `<div class="row"><label>${label}</label><div class="rng"><input type="range" data-key="${key}" min="${a}" max="${b}" step="${st}"><output data-out="${key}"></output></div></div>`; };
const rSeg = (label, key, opts, col) => `<div class="row${col ? ' col' : ''}"><label>${label}</label><div class="seg" data-key="${key}">${opts.map((o) => `<button data-v="${o[0]}">${o[1]}</button>`).join('')}</div></div>`;
const rSelect = (label, key, opts) => `<div class="row"><label>${label}</label><select data-key="${key}">${opts.map((o) => `<option value="${o[0]}">${o[1]}</option>`).join('')}</select></div>`;

function buildPanel() {
  if (panelBuilt) return; panelBuilt = true;
  $('pn-body').innerHTML = `
  <section class="grp"><h3>Bağlantılar</h3><div class="gcard">
    ${rSeg('Arama kaynağı', 'search_source', [['spotify', 'Spotify'], ['ytmusic', 'YouTube Music'], ['apple', 'Apple Music']])}
    <div class="cn-row"><span class="cn-ic sp">●</span><div class="cn-tx"><b>Spotify</b><i id="cn-sp-status">Bağlı değil</i></div>
      <button class="btn" id="cn-sp-connect">Bağla</button><button class="btn danger" id="cn-sp-off" hidden>Kes</button></div>
    <div class="row"><input type="text" id="cn-sp-id" maxlength="128" placeholder="Spotify Client ID"><button class="btn" id="cn-sp-save">Kaydet</button><button class="btn" id="cn-sp-help">Nasıl?</button></div>
    <ol class="note cn-steps" id="cn-sp-steps" hidden>
      <li>developer.spotify.com/dashboard → <b>Create app</b></li>
      <li>Redirect URI olarak tam şunu ekle: <code>http://127.0.0.1:8765/callback</code></li>
      <li>API olarak <b>Web API</b>'yi seç, kaydet</li>
      <li><b>Client ID</b>'yi kopyala → buraya yapıştır → Kaydet → <b>Bağla</b></li>
      <li>Tarayıcıda izin ver. Doğrudan çalma Spotify Premium ister.</li>
    </ol>
    <div class="cn-row"><span class="cn-ic yt">●</span><div class="cn-tx"><b>YouTube Music</b><i id="cn-yt-status">Giriş gerekmez · tarayıcıda çalar</i></div></div>
    <div class="cn-row"><span class="cn-ic ap">●</span><div class="cn-tx"><b>Apple Music</b><i>Giriş gerekmez · Apple Music'te açar (otomatik çalmayabilir)</i></div></div>
  </div></section>
  <section class="grp"><h3>Scene Gallery</h3><div class="gcard" style="padding:8px 12px 10px">
    <div class="row" style="min-height:0;padding:4px 0 2px"><label class="note" style="padding:0;font-size:12px;opacity:.6">Bu monitör: <b id="pn-scene-name"></b> · ★ = Ctrl+Alt+M favorisi</label></div>
    <div id="pn-gallery"></div>
  </div></section>

  <section class="grp"><h3>Sahne Ayarları</h3><div class="gcard">
    <div class="scene-set" data-scenes="spectrum" hidden>${rSeg('Spektrum stili', 'spectrum_style', [['ring', 'Ring'], ['bars', 'Bars'], ['mirror', 'Mirror'], ['blocks', 'Blocks'], ['halo', 'Halo'], ['waveform', 'Waveform'], ['aurora', 'Aurora']], true)}${rSeg('Arka plan', 'spectrum_bg', [['ambient', 'Koyu Ambient Blur'], ['black', 'Saf Siyah']])}${rRange('Spektrum hassasiyeti', 'spectrum_sensitivity')}${rRange('Çubuk sayısı', 'spectrum_bars')}${rSwitch('Kapak dönsün', 'spectrum_rotate')}<p class="note">Şeffaf masaüstü sürümü: Overlay → Gösterim → Spektrum (tıklama geçirgen).</p></div>
    <div class="scene-set" data-scenes="ripple" hidden>${rRange('Bas halka hassasiyeti', 'ripple_sensitivity')}</div>
    <div class="scene-set" data-scenes="constellation" hidden>${rSeg('Alt stil', 'constellation_style', [['network', 'Network'], ['dotted', 'Kavisli Noktalı'], ['trajectory', 'Trajectory']], true)}${rRange('Yıldız yoğunluğu', 'constellation_density')}${rSeg('Uzay', 'constellation_bg', [['black', 'Derin siyah'], ['night', 'Gece mavisi']])}${rSwitch('Aktif kelime vurgu kutusu', 'constellation_box')}</div>
    <div class="scene-set" data-scenes="highlighter" hidden>${rSeg('Stil', 'highlighter_style', [['inverted', 'Inverted Neon'], ['classic', 'Klasik']])}${rSeg('Fosforlu kutu', 'highlighter_color', [['yellow', 'Sarı #FFE600'], ['album', 'Albüm'], ['orange', 'Turuncu']])}</div>
    <div class="scene-set" data-scenes="book" hidden>${rSeg('Alt stil', 'book_style', [['page', 'Book Page'], ['poster', 'Neon Poster'], ['trail', 'Light Trail'], ['focus3d', '3D Space Depth']], true)}${rSeg('Poster rengi', 'poster_color', [['album', 'Albüm'], ['neon', 'Neon Yeşil']])}${rRange('Yazı boyutu', 'book_size')}</div>
    <div class="scene-set" data-scenes="skin" hidden>${rSeg('Merkez', 'skin_style', [['vinyl', 'Dönen Plak'], ['coverflow', 'Cover Flow']])}${rSeg('Duvar kağıdı', 'skin_bg', [['fluid', 'Liquid Blur'], ['cover', 'Net Kapak']])}</div>
    <p class="note" id="pn-scene-none">Bu sahne için ek ayar yok. Kenar ışığı, yazı ve arka plan ayarları aşağıda.</p>
  </div></section>

  <section class="grp"><h3>Presets</h3><div class="gcard">
    <div class="presets">
      <button class="pset" data-preset="alex_circular"><i style="background:#FF2D55"></i><b>Alex Circular Desktop</b><small>Dairesel FFT · sweep sözler</small></button>
      <button class="pset" data-preset="nova_dual"><i style="background:#5E5CE6"></i><b>Nova Dual</b><small>Editorial + Constellation</small></button>
      <button class="pset" data-preset="lyrilight"><i style="background:#FFE600"></i><b>Lyrilight Highlighter</b><small>Yaylı fosforlu kutu</small></button>
      <button class="pset" data-preset="voxelwall"><i style="background:#e9dcbc"></i><b>VoxelWall Book Page</b><small>Serif sayfa · kalem şeridi</small></button>
      <button class="pset" data-preset="linerfm"><i style="background:#0A84FF"></i><b>LinerFM Full Skin</b><small>Canlı duvar · plak · dev saat</small></button>
      <button class="pset" data-preset="verci_stack"><i style="background:#E4572E"></i><b>Verci Notification Stack</b><small>3D bildirim yığını</small></button>
      <button class="pset" data-preset="amoled"><i style="background:#fff"></i><b>Pure AMOLED</b><small>Saf siyah · dot-matrix</small></button>
    </div>
    <div class="custom-list" id="pn-custom"></div>
    <div class="row"><input type="text" id="pn-pname" maxlength="32" placeholder="Profil adı"><button class="btn" id="pn-psave">Save Custom Preset</button></div>
  </div></section>

  <section class="grp"><h3>Borders</h3><div class="gcard">
    ${rSeg('Stil', 'border_style', [['flow', 'Flow'], ['solid', 'Solid'], ['dual', 'Dual'], ['pulse', 'Pulse'], ['off', 'Off']], true)}
    ${rSwitch('Animation', 'border_animate')}
    ${rRange('Hız', 'border_speed')}
    ${rRange('Thickness', 'border_width')}
    ${rRange('Glow', 'border_glow')}
    ${rRange('Corner Radius', 'border_radius')}
    ${rRange('Audio Reactive', 'border_audio')}
    ${rSwitch('Match Album Cover', 'border_match')}
    <div class="wheel-row">
      <div class="wheel" id="wheel"><canvas id="wheel-cv" width="296" height="296"></canvas><span class="knob" id="wheel-knob"></span></div>
      <div class="swatches" id="swatches">${SWATCHES.map((c) => `<button data-color="${c}" style="background:${c}" title="${c}"></button>`).join('')}<div class="hexout" id="hexout"></div></div>
    </div>
  </div></section>

  <section class="grp"><h3>Appearance &amp; Lyrics</h3><div class="gcard">
    ${rSeg('Arka plan', 'bg_style', [['mesh', 'Liquid Mesh'], ['ambient', 'Ambient'], ['black', 'Pure Black']], true)}
    ${rSeg('Arka plan motoru', 'bg_engine', [['webgl', 'WebGL Akışkan'], ['css', 'CSS']])}
    ${rSeg('WebGL profili', 'bg_quality', [['144', '144 Hz'], ['240', '240 Hz'], ['quality', 'Kalite']])}
    ${rSwitch('Ambient Edge Glow', 'edge_glow')}
    ${rRange('Edge Glow gücü', 'edge_glow_strength')}
    ${rSwitch('Kontrolleri gizle (fareyle 3 sn görünür)', 'controls_autohide')}
    ${rSwitch('Sözleri yalnızca söylenince göster (önizleme yok)', 'strict_reveal')}
    ${rSwitch('Better Lyrics (kelime/hece senkronu)', 'lyrics_betterlyrics')}
    ${rSeg('Karaoke geçişi', 'sweep_style', [['sweep', 'Smooth Sweep'], ['focus', 'Whole-Word'], ['pop', 'Word Pop'], ['fade', 'Line Fade']], true)}
    ${rSwitch('Editorial Ripple + Constellation: Whole-Word Focus', 'focus_scenes')}
    ${rRange('Sweep parlaması', 'sweep_glow')}
    ${rSelect('Yazı tipi', 'font', [['segoe', 'Segoe UI Variable'], ['inter', 'Inter'], ['playfair', 'Playfair Serif'], ['mono', 'JetBrains Mono'], ['condensed', 'Condensed Display']])}
    ${rRange('Yazı boyutu', 'lyric_size')}
    ${rRange('Satır aralığı', 'line_spacing')}
    ${rRange('Derinlik bulanıklığı', 'blur_depth')}
    ${rSeg('Hizalama', 'text_align', [['left', 'Sol'], ['center', 'Orta']])}
    ${rSeg('Kart ikonu', 'stack_icon', [['glyph', 'İkon'], ['cover', 'Kapak']])}
    ${rSwitch('Saat göster', 'show_clock')}
    ${rSeg('Saat stili', 'clock_style', [['thin', 'İnce'], ['dot', 'Dot-Matrix']])}
    ${rSwitch('Sese duyarlı efektler (WASAPI)', 'audio_reactive')}
    ${rRange('Global ofset', 'global_offset')}
    <div class="row"><label>Şarkı ofseti</label><div class="rng"><input type="range" id="pn-offset" min="-2000" max="2000" step="50"><output id="pn-offset-out"></output></div></div>
    <div class="row"><label class="note" style="padding:0">+ değer sözleri öne alır</label><button class="btn" id="pn-offset-reset">Şarkı ofsetini sıfırla</button></div>
    <div class="row"><label class="note" style="padding:0">Sözler bu şarkıya ait değil mi?</label><button class="btn danger" id="pn-wrong">Yanlış söz · başka sürüm</button></div>

  </div></section>

  <section class="grp"><h3>Overlay</h3><div class="gcard">
    ${rSelect('Konum', 'overlay_corner', [['top-right', 'Sağ üst'], ['top-left', 'Sol üst'], ['top-center', 'Üst orta (Dynamic Island)'], ['bottom-center', 'Alt orta'], ['bottom-right', 'Sağ alt'], ['bottom-left', 'Sol alt']])}
    ${rSeg('Gösterim', 'overlay_style', [['capsule', 'Kapsül'], ['stack', 'Mini Stack'], ['spectrum', 'Spektrum']])}
    ${rSwitch('Overlay görünür', 'capsule_enabled')}
    ${rSwitch('Dynamic Island (Ctrl+Alt+D)', 'dynamic_island_enabled')}
    <p class="note">Ada üst ortada küçük hap olarak durur; fareyi üstüne getirince genişler ve butonları tıklanabilir olur.</p>
  </div></section>

  <section class="grp"><h3>Multi-Monitor &amp; System</h3><div class="gcard">
    ${rSwitch('Monitör senkronu (mod tüm ekranlarda)', 'monitor_sync')}
    <div class="row"><label class="note" style="padding:0;font-size:12px;opacity:.6">Her monitöre bağımsız sahne ata (ör. ana: Editorial Ripple, ikinci: Constellation)</label></div>
    <div id="pn-monitors"></div>
    ${rSwitch('Windows ile başlat', 'autostart')}
    ${rSwitch('Auto Game Mode (Ctrl+Alt+G)', 'auto_game_mode')}
    ${rSelect('Boştayken ekran koruyucu', 'idle_minutes', [[0, 'Kapalı'], [1, '1 dk'], [3, '3 dk'], [5, '5 dk'], [10, '10 dk'], [15, '15 dk'], [30, '30 dk']])}
    <div class="row"><label></label><button class="btn danger" id="pn-quit">LuneWin'den çık</button></div>
  </div></section>

  <section class="grp"><h3>Kısayollar</h3><div class="gcard"><div class="keys">
    <div><kbd>Ctrl+Alt+L</kbd>Tam ekran ↔ Overlay</div><div><kbd>Ctrl+Alt+A</kbd>Pure AMOLED</div>
    <div><kbd>Ctrl+Alt+B</kbd>Kenar ışığı</div><div><kbd>Ctrl+Alt+S</kbd>Bu panel</div>
    <div><kbd>Ctrl+Alt+←/→</kbd>Şarkı ofseti ∓50 ms</div><div><kbd>Ctrl+Alt+W</kbd>Yanlış söz · başka sürüm</div><div><kbd>Esc</kbd>Tam ekrandan Overlay'e</div>
    <div><kbd>Ctrl+Alt+M</kbd>Sonraki favori sahne</div><div><kbd>Ctrl+Alt+D</kbd>Dynamic Island</div><div><kbd>Ctrl+Alt+G</kbd>Auto Game Mode</div></div></div></section>`;
  renderGallery();

  const body = $('pn-body');
  body.addEventListener('pointerdown', (e) => { if (e.target.type === 'range') dragging = true; });
  window.addEventListener('pointerup', () => { dragging = false; });
  body.addEventListener('input', (e) => {
    const t = e.target;
    if (t.id === 'pn-offset') { S.offset = Number(t.value); syncPanel(); cmd('offset_set', { ms: S.offset }); return; }
    if (t.id === 'pn-pname') return;
    const key = t.dataset && t.dataset.key; if (!key) return;
    let v = t.type === 'checkbox' ? t.checked : t.type === 'range' ? Number(t.value) : t.value;
    if (key === 'idle_minutes') v = Number(v);
    if (key === 'autostart') { S.settings.autostart = v; cmd('set_setting', { key, value: v }); return; }
    setLocal(key, v);
  });
  body.addEventListener('change', (e) => {
    const t = e.target; if (t.dataset && t.dataset.mon) cmd('set_monitor_role', { name: t.dataset.mon, role: t.value });
  });
  body.addEventListener('click', (e) => {
    const fav = e.target.closest('[data-fav]'); if (fav) { e.stopPropagation(); toggleFav(fav.dataset.fav); return; }
    const pick = e.target.closest('[data-pick]'); if (pick) { pickScene(pick.dataset.pick); return; }
    const b = e.target.closest('button'); if (!b) return;
    const seg = b.parentElement && b.parentElement.classList.contains('seg') ? b.parentElement : null;
    if (seg) {
      const key = seg.dataset.key, v = b.dataset.v;
      if (key === '__mode') { if (v !== 'overlay' && S.settings.monitor_sync) { S.settings.fullscreen_mode = v; applySettings(); } cmd('set_mode', { mode: v, wid: WID }); }
      else setLocal(key, v);
      return;
    }
    if (b.dataset.preset) { cmd('apply_preset', { name: b.dataset.preset, custom: false }); return; }
    if (b.dataset.cpreset) { cmd('apply_preset', { name: b.dataset.cpreset, custom: true }); return; }
    if (b.dataset.cdel) { cmd('delete_preset', { name: b.dataset.cdel }); return; }
    if (b.dataset.color) { pickColor(b.dataset.color); return; }
    if (b.id === 'pn-psave') { const n = $('pn-pname').value.trim(); if (n) { cmd('save_preset', { name: n }); $('pn-pname').value = ''; } return; }
    if (b.id === 'pn-offset-reset') { cmd('offset_set', { ms: 0 }); return; }
    if (b.id === 'pn-wrong') { cmd('wrong_lyrics'); return; }
    if (b.id === 'cn-sp-save') { setLocal('spotify_client_id', $('cn-sp-id').value.trim()); toast('Client ID kaydedildi'); return; }
    if (b.id === 'cn-sp-connect') { cmd('spotify_connect'); return; }
    if (b.id === 'cn-sp-off') { cmd('spotify_disconnect'); return; }
    if (b.id === 'cn-sp-help') { $('cn-sp-steps').hidden = !$('cn-sp-steps').hidden; return; }
    if (b.id === 'pn-quit') cmd('quit');
  });
  $('pn-pname').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('pn-psave').click(); e.stopPropagation(); });
  $('pn-close').addEventListener('click', () => { setPanel(false); cmd('drawer_closed'); });
  initWheel();
}

function pickScene(m) {
  if (m !== 'overlay' && S.settings.monitor_sync) { S.settings.fullscreen_mode = m; applySettings(); }
  cmd('set_mode', { mode: m, wid: WID });
}
function toggleFav(id) {
  const a = (S.settings.favorite_scenes || []).slice(), i = a.indexOf(id);
  if (i >= 0) a.splice(i, 1); else a.push(id);
  setLocal('favorite_scenes', a);
}
function renderGallery() {
  const card = (id, label, desc, fav) => `<button class="scard" data-pick="${id}"><span class="pv">${PV[id] || ''}</span><b>${esc(label)}</b><small>${esc(desc)}</small>${fav ? `<span class="fav" data-fav="${id}" title="Favori (Ctrl+Alt+M)">★</span>` : ''}</button>`;
  $('pn-gallery').innerHTML = `<div class="gal-cat">Klasik sahneler</div><div class="gal">${CLASSIC.map((c) => card(c[0], c[1], c[2], c[0] !== 'overlay')).join('')}</div>`
    + `<div class="gal-cat">Stüdyo sahneleri · v3.0</div><div class="gal">${SCENE_LIST.map((c) => card(c.id, c.label, c.desc, true)).join('')}</div>`;
}
function setFill(el) { const a = Number(el.min), b = Number(el.max); el.style.setProperty('--fill', ((Number(el.value) - a) / (b - a) * 100).toFixed(1) + '%'); }
function syncPanel() {
  if (!panelBuilt) return;
  const body = $('pn-body'), st = S.settings, wm = windowMode();
  body.querySelectorAll('[data-pick]').forEach((c) => c.classList.toggle('on', c.dataset.pick === wm));
  const favs = st.favorite_scenes || []; body.querySelectorAll('[data-fav]').forEach((f) => f.classList.toggle('on', favs.includes(f.dataset.fav)));
  let anySet = false; body.querySelectorAll('.scene-set').forEach((x) => { const on = x.dataset.scenes === wm; x.hidden = !on; if (on) anySet = true; });
  $('pn-scene-none').hidden = anySet; $('pn-scene-name').textContent = SCENE_NAMES[wm] || wm;
  body.querySelectorAll('[data-key]').forEach((el) => {
    const key = el.dataset.key;
    if (el.classList.contains('seg')) {
      const v = key === '__mode' ? windowMode() : st[key];
      el.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === String(v)));
      return;
    }
    const v = st[key]; if (v === undefined) return;
    if (el.type === 'checkbox') el.checked = !!v;
    else if (!(dragging && document.activeElement === el)) el.value = v;
    if (el.type === 'range') { setFill(el); const out = body.querySelector(`[data-out="${key}"]`); if (out) out.textContent = RANGES[key][3](Number(v)); }
  });
  const off = $('pn-offset'); if (!(dragging && document.activeElement === off)) off.value = S.offset; setFill(off);
  $('pn-offset-out').textContent = (S.offset > 0 ? '+' : '') + S.offset + ' ms';
  const names = Object.keys(st.custom_presets || {});
  $('pn-custom').innerHTML = names.map((n) => `<div class="cp"><button class="btn" data-cpreset="${esc(n)}">★ ${esc(n)}</button><button class="btn del" data-cdel="${esc(n)}" title="Sil">×</button></div>`).join('');
  const mons = $('pn-monitors');
  if (!(document.activeElement && document.activeElement.dataset && document.activeElement.dataset.mon)) {
    mons.innerHTML = S.monitors.map((m) => `<div class="row"><label>${esc(m.label)}</label><select data-mon="${esc(m.name)}">${Object.keys(ROLE_NAMES).map((r) => `<option value="${r}"${r === m.role ? ' selected' : ''}>${ROLE_NAMES[r]}</option>`).join('')}</select></div>`).join('');
  }
  document.querySelectorAll('#swatches button').forEach((b) => b.classList.toggle('on', !st.border_match && b.dataset.color.toUpperCase() === st.border_color.toUpperCase()));
  $('hexout').textContent = st.border_match ? 'Albüm kapağı rengi' : st.border_color;
  placeKnob();
}

/* ---------------- renk cemberi (HSV, V=1) ---------------- */
let wheelDrawn = false;
function drawWheel() {
  if (wheelDrawn) return;
  const cv = $('wheel-cv'), ctx = cv.getContext('2d'), n = cv.width, r = n / 2;
  const img = ctx.createImageData(n, n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const dx = x - r + 0.5, dy = y - r + 0.5, d = Math.sqrt(dx * dx + dy * dy), i = (y * n + x) * 4;
    if (d > r) { img.data[i + 3] = 0; continue; }
    const h = (Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360, [R, G, B] = hsvToRgb(h, d / r, 1);
    img.data[i] = R; img.data[i + 1] = G; img.data[i + 2] = B; img.data[i + 3] = d > r - 1 ? Math.round((r - d) * 255) : 255;
  }
  ctx.putImageData(img, 0, 0); wheelDrawn = true;
}
function placeKnob() {
  const knob = $('wheel-knob'); if (!knob) return;
  const [h, s] = rgbToHsv(...hexToRgb(S.settings.border_color));
  const w = $('wheel').clientWidth || 148, r = w / 2, a = h * Math.PI / 180;
  knob.style.left = (r + Math.cos(a) * s * r) + 'px'; knob.style.top = (r + Math.sin(a) * s * r) + 'px';
  knob.style.background = S.settings.border_color;
}
function pickColor(hex) {
  S.settings.border_match = false; S.settings.border_color = hex.toUpperCase();
  applySettings();
  cmd('set_setting', { key: 'border_match', value: false });
  cmd('set_setting', { key: 'border_color', value: S.settings.border_color });
}
function initWheel() {
  const wheel = $('wheel'); let down = false, last = 0;
  const at = (e) => {
    const rc = wheel.getBoundingClientRect(), r = rc.width / 2, dx = e.clientX - rc.left - r, dy = e.clientY - rc.top - r;
    const s = Math.min(1, Math.sqrt(dx * dx + dy * dy) / r), h = (Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360;
    const hex = rgbToHex(...hsvToRgb(h, s, 1));
    S.settings.border_match = false; S.settings.border_color = hex; applyBorder(); placeKnob(); $('hexout').textContent = hex;
    const now = performance.now(); if (now - last > 50) { last = now; pickColor(hex); }
  };
  wheel.addEventListener('pointerdown', (e) => { down = true; dragging = true; wheel.setPointerCapture(e.pointerId); at(e); });
  wheel.addEventListener('pointermove', (e) => { if (down) at(e); });
  wheel.addEventListener('pointerup', (e) => { if (down) { down = false; dragging = false; pickColor(S.settings.border_color); } });
}

/* ================================================================
   Noktali (dot-matrix) saat
   ================================================================ */
const GLYPH = {
  '0': ['01110','10001','10011','10101','11001','10001','01110'], '1': ['00100','01100','00100','00100','00100','00100','01110'],
  '2': ['01110','10001','00001','00010','00100','01000','11111'], '3': ['11110','00001','00001','01110','00001','00001','11110'],
  '4': ['00010','00110','01010','10010','11111','00010','00010'], '5': ['11111','10000','11110','00001','00001','10001','01110'],
  '6': ['00110','01000','10000','11110','10001','10001','01110'], '7': ['11111','00001','00010','00100','01000','01000','01000'],
  '8': ['01110','10001','10001','01110','10001','10001','01110'], '9': ['01110','10001','10001','01111','00001','00010','01100'],
  ':': ['0','0','1','0','1','0','0'],
};
const clockKeys = {};
function drawDots(cv, text, on, off, accent) {
  const key = text + cv.clientWidth + on; if (clockKeys[cv.id] === key) return; clockKeys[cv.id] = key;
  const dpr = window.devicePixelRatio || 1, w = Math.max(1, cv.clientWidth), h = Math.max(1, cv.clientHeight);
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  const ctx = cv.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
  let cols = -1; for (const ch of text) cols += GLYPH[ch][0].length + 1;
  const cell = Math.min(w / cols, h / 7), r = cell * 0.34; let x0 = (w - cell * cols) / 2; const y0 = (h - cell * 7) / 2;
  for (const ch of text) {
    const g = GLYPH[ch], gw = g[0].length;
    for (let ry = 0; ry < 7; ry++) for (let rx = 0; rx < gw; rx++) {
      const lit = g[ry][rx] === '1';
      ctx.fillStyle = ch === ':' ? (lit ? accent : off) : (lit ? on : off);
      ctx.beginPath(); ctx.arc(x0 + (rx + 0.5) * cell, y0 + (ry + 0.5) * cell, r, 0, 6.2832); ctx.fill();
    }
    x0 += (gw + 1) * cell;
  }
}
function drawClocks(force) {
  if (force) for (const k in clockKeys) delete clockKeys[k];
  const now = new Date(), hh = String(now.getHours()).padStart(2, '0'), mm = String(now.getMinutes()).padStart(2, '0');
  if (S.mode === 'amoled') { drawDots($('am-clock'), `${hh}:${mm}:${String(now.getSeconds()).padStart(2, '0')}`, '#FFFFFF', '#151515', '#E4572E'); }
  if (S.mode === 'stack' && S.settings.show_clock && S.settings.clock_style === 'dot') drawDots($('sk-dot'), `${hh}:${mm}`, '#FFFFFF', 'rgba(255,255,255,.07)', '#E4572E');
}
setInterval(() => drawClocks(false), 250);

/* ================================================================
   Dalga formu (enstrumantal / soz yok)
   ================================================================ */
let waveColor = '#E4572E', waveColorAt = 0;
function drawWave(t) {
  const cv = $('st-wave'), dpr = window.devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight; if (!w || !h) return;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  if (t - waveColorAt > 120) { waveColor = getComputedStyle(root).getPropertyValue('--primary').trim() || '#E4572E'; waveColorAt = t; }
  const ctx = cv.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
  const sec = t / 1000; ctx.lineWidth = 3; ctx.lineCap = 'round';
  for (let k = 0; k < 3; k++) {
    ctx.beginPath(); ctx.strokeStyle = waveColor; ctx.globalAlpha = 0.9 - k * 0.28;
    const amp = h * (0.05 + 0.2 * S.audioV[k]);
    for (let x = 0; x <= w; x += 8) {
      const u = x / w, env = Math.sin(Math.PI * u);
      const y = h * 0.45 + env * amp * Math.sin(u * (6 + k * 5) + sec * (1.6 + k * 0.9)) + env * amp * 0.35 * Math.sin(u * 17 - sec * 2.3 + k);
      if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

/* ================================================================
   Overlay kapsulu / ikincil monitor
   ================================================================ */
let capIdx = -3, secIdx = -3;
const ENTER = [{ transform: 'translate3d(0,16px,0)', opacity: 0, filter: 'blur(8px)' }, { transform: 'translate3d(0,0,0)', opacity: 1, filter: 'blur(0)' }];
const enter = (el) => { if (el.animate) el.animate(ENTER, { duration: 650, easing: 'cubic-bezier(0.22,1,0.36,1)' }); };
const lineText = (i) => { const l = timeline[i]; return l ? (l.text || '♪') : ''; };
const capKL = new Karaoke.Line($('cap-cur'), { cls: 'cap-w' });
const secKL = new Karaoke.Line($('sec-line'), { cls: 'sec-w' });
function updateCapsule(idx, ms) {
  const key = hasSynced() ? idx : 's:' + statusText();
  if (key !== capIdx) {
    capIdx = key;
    capKL.set(hasSynced() ? (idx >= 0 ? idx : -1) : statusText());
    $('cap-next').textContent = hasSynced() ? lineText(idx + 1) : '';
    enter($('cap-cur'));
  }
  capKL.frame(ms);
}
function updateSecondary(idx, ms) {
  if (idx !== secIdx) {
    secIdx = idx;
    secKL.set(hasSynced() ? (idx >= 0 ? idx : -1) : '♪');
    $('sec-next').textContent = hasSynced() ? lineText(idx + 1) : '';
    enter($('sec-line'));
  }
  secKL.frame(ms);
}
/* ---------------- Dynamic Island ---------------- */
const isKL = new Karaoke.Line($('is-line'), { cls: 'is-w' });
let isIdx = -3;
const isEq = Array.from(document.querySelectorAll('#is-eq i'));
/* Island yalnizca muzik >= 5 sn kesintisiz duraklatilinca (ya da medya yokken) uyur; calarken asla gizlenmez */
let isPausedSince = 0, isSleep = false;
function islandSleepCheck() {
  const now = performance.now(), paused = !S.hasMedia || !S.clock.playing;
  if (!paused) isPausedSince = 0; else if (!isPausedSince) isPausedSince = now;
  const sleep = paused && now - isPausedSince >= 5000;
  if (sleep !== isSleep) {
    isSleep = sleep; app.classList.toggle('island-sleep', sleep);
    console.info(sleep ? '[SLEEP] island reason=paused_5s' : '[WAKE] island reason=playing');
    lastIsRect = 'x'; reportIsland();
  }
}
function updateIsland(idx, ms, pos) {
  islandSleepCheck();
  const key = !S.hasMedia ? 'none' : hasSynced() ? idx : 's:' + statusText();
  if (key !== isIdx) {
    isIdx = key;
    isKL.set(!S.hasMedia ? 'LuneWin' : hasSynced() ? (idx >= 0 ? idx : (S.track ? S.track.title : '♪')) : (S.track ? S.track.title : statusText()));
  }
  isKL.frame(ms);
  const v = S.audioV, lv = [v[0], v[1], (v[1] + v[2]) / 2, v[2]];
  for (let i = 0; i < 4; i++) isEq[i].style.transform = `scaleY(${(0.18 + 0.82 * (S.clock.playing ? lv[i] : 0)).toFixed(3)})`;
  if (app.classList.contains('island-open')) {
    $('is-bar').style.transform = `scaleX(${(S.duration > 0 ? clamp(pos / S.duration, 0, 1) : 0).toFixed(4)})`;
    const t = fmt(pos); if ($('is-cur').textContent !== t) $('is-cur').textContent = t;
    if ($('is-clock').textContent !== lastClockText) $('is-clock').textContent = lastClockText;
  }
}
/* seffaf + tiklama gecirgen pencere DOM hover alamaz: hitbox Python'a bildirilir, imleci o takip eder */
let lastIsRect = '';
function reportIsland() {
  const el = $('island');
  if (!app.classList.contains('island-mode') || S.role !== 'overlay' || !el.offsetWidth || isSleep) { if (lastIsRect) { lastIsRect = ''; cmd('island_rect', { wid: WID, x: 0, y: 0, w: 0, h: 0 }); } return; }
  const r = el.getBoundingClientRect(), k = [r.left, r.top, r.width, r.height].map((n) => Math.round(n)).join(',');
  if (k === lastIsRect) return;
  lastIsRect = k; cmd('island_rect', { wid: WID, x: r.left, y: r.top, w: r.width, h: r.height });
}
if (window.ResizeObserver) new ResizeObserver(() => reportIsland()).observe($('island'));
$('island').addEventListener('transitionend', reportIsland);

function updateIdleCap() { app.classList.toggle('idle-cap', !S.hasMedia); }

/* ================================================================
   Ana dongu (monitor yenileme hizina kilitli rAF)
   ================================================================ */
let lastT = performance.now(), lastSec = -1, lastClockText = '', fpsN = 0, fpsT = performance.now(), fps = 0;
const SMB = { idx: -1, ms: 0, pos: 0, dur: 0, synced: false };
const frGlow = $('fr-glow'), frThick = $('fr-thick'), frCore = $('fr-core');

function driveBorder() {
  const st = S.settings, m = S.mode;
  if (!st.border_enabled || st.border_style === 'off' || m === 'amoled' || m === 'idle') return;
  const [sub, mid] = S.audioV, aud = st.border_audio, pulse = st.border_style === 'pulse';
  const energy = pulse ? sub : sub * 0.6 + mid * 0.4;
  const gain = 1 - aud + aud * (0.3 + 0.9 * energy);
  const base = m === 'overlay' ? 0.8 : 1;
  frGlow.style.opacity = clamp(st.border_glow * gain * base, 0, 1).toFixed(3);
  frThick.style.opacity = pulse ? clamp(sub * (0.4 + aud), 0, 1).toFixed(3) : '0';
  frCore.style.opacity = pulse ? (0.55 + 0.45 * sub).toFixed(3) : '1';
}

/* Game Mode: tum rAF dongusu durur (0 FPS: DOM, sahneler, WebGL); cikista yeniden baslar */
let looping = true, loopN = 0;
function setGameMode(on) {
  if (S.gameMode === on) return;
  S.gameMode = on; updateGl();
  if (!on && !looping) { looping = true; lastT = performance.now(); requestAnimationFrame(loop); }
}
const edgeEl = $('edge-glow');
let edgeLast = -1, panelAnim = false, panelAnimT = 0;
function driveDsp(dt) {
  const d = S.dsp, stale = performance.now() - S.dspAt > 800;
  if (stale) { d.k *= 0.9; d.s *= 0.9; d.v *= 0.9; d.a *= 0.95; d.o = 0; }
  if (S.settings.edge_glow && S.mode !== 'overlay' && S.mode !== 'idle') {
    const g = clamp(S.settings.edge_glow_strength * (0.30 + 0.45 * d.a + 0.35 * d.k + 0.25 * S.onsetFlash), 0, 1);
    // yalniz anlamli degisimde yaz (gereksiz katman gecersizlestirme yok); panel animasyonu sirasinda sabit tut
    if (!panelAnim && Math.abs(g - edgeLast) > 0.008) { edgeLast = g; edgeEl.style.opacity = g.toFixed(3); }
  }
  S.onsetFlash = Math.max(0, (S.onsetFlash || 0) - dt * 4);
}

function loop(t) {
  if (S.gameMode) { looping = false; return; }
  loopN++;
  const dt = Math.min((t - lastT) / 1000, 1 / 30); lastT = t;
  fpsN++; if (t - fpsT > 1000) { fps = Math.round(fpsN * 1000 / (t - fpsT)); fpsN = 0; fpsT = t; }
  const pos = posSec(), ms = lyricMs(), mode = S.mode;
  const a = 1 - Math.exp(-dt * 32);
  for (let i = 0; i < 3; i++) S.audioV[i] += (S.audioT[i] - S.audioV[i]) * a;
  driveBorder();
  driveDsp(dt);
  if (window.Kawarp && Kawarp.active) Kawarp.frame(t, dt, S.dsp);
  const frac = S.duration > 0 ? clamp(pos / S.duration, 0, 1) : 0, sx = `scaleX(${frac.toFixed(5)})`;
  const idx = timeline.length ? findIndex(timeline, ms) : -1;

  if (mode === 'editorial' || mode === 'amoled') {
    const view = mode === 'editorial' ? stageView : amoledView;
    if (!view.laidOut && view.els.length) view.layout();
    view.setActive(idx); view.frame(dt, ms);
    $(mode === 'editorial' ? 'st-bar' : 'am-bar').style.transform = sx;
    if (mode === 'editorial' && $('editorial').classList.contains('show-wave')) drawWave(t);
  } else if (mode === 'stack') {
    stackIdx = driveStack(mainStack, idx, ms, stackIdx);
    mainStack.frame(dt, ms);
  } else if (mode === 'center') {
    $('c-bar').style.transform = sx;
  } else if (mode === 'overlay') {
    if (S.settings.dynamic_island_enabled) updateIsland(idx, ms, pos);
    else if (S.settings.overlay_style === 'stack') { ovIdx = driveStack(ovStack, idx, ms, ovIdx); ovStack.frame(dt, ms); }
    else if (S.settings.overlay_style !== 'spectrum') updateCapsule(idx, ms);
    $('cap-bar').style.transform = sx;
  } else if (mode === 'secondary') updateSecondary(idx, ms);

  SMB.idx = idx; SMB.ms = ms; SMB.pos = pos; SMB.dur = S.duration; SMB.synced = hasSynced();
  SceneManager.frame(dt, t, SMB); // yalnizca aktif (ve solan) studyo sahnesi render edilir
  const sec = Math.floor(pos);
  if (sec !== lastSec) {
    lastSec = sec;
    const cur = fmt(pos);
    if (mode === 'editorial') $('st-cur').textContent = cur; else if (mode === 'amoled') $('am-cur').textContent = cur; else if (mode === 'center') $('c-cur').textContent = cur;
  }
  tickClocks();
  requestAnimationFrame(loop);
}
function tickClocks() {
  const now = new Date(), hhmm = now.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  if (hhmm === lastClockText) return;
  lastClockText = hhmm;
  const date = now.toLocaleDateString('tr-TR', { weekday: 'long', day: 'numeric', month: 'long' });
  $('idle-clock').textContent = hhmm; $('cap-clock').textContent = hhmm; $('sec-clock').textContent = hhmm;
  $('idle-date').textContent = date; $('sk-date').textContent = date;
  $('sk-time').textContent = now.getHours() + ':' + String(now.getMinutes()).padStart(2, '0');
}

/* ================================================================
   Etkilesim
   ================================================================ */
document.querySelectorAll('[data-media]').forEach((b) => b.addEventListener('click', () => media(b.dataset.media)));
function seekFrom(e) { if (S.duration <= 0) return; const r = e.currentTarget.getBoundingClientRect(); cmd('seek', { sec: clamp((e.clientX - r.left) / r.width, 0, 1) * S.duration }); }
$('st-barwrap').addEventListener('click', seekFrom);
$('c-barwrap').addEventListener('click', seekFrom);
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { if (S.panel) { setPanel(false); cmd('drawer_closed'); } else if (S.role !== 'overlay' && S.role !== 'secondary') cmd('escape'); }
});
let cursorTimer = 0;
let awakeT = 0, panelHover = false;
/* Auto-hide: yalniz panel KAPALI ve fare panelin/dock'un uzerinde DEGILKEN 3 sn sonra alt kontrolleri gizler.
   Panel acikken hicbir zamanlayici calismaz (gidip gelme yok). */
function hideAllowed() { return !S.panel && !panelHover && !dockHover && !searchOpen; }
function wake() {
  app.classList.add('ui-awake'); clearTimeout(awakeT); clearTimeout(cursorTimer);
  document.body.classList.remove('nocursor');
  if (!hideAllowed()) return;
  awakeT = setTimeout(() => { if (hideAllowed()) app.classList.remove('ui-awake'); }, 3000);
  cursorTimer = setTimeout(() => { if (hideAllowed()) document.body.classList.add('nocursor'); }, 2500);
}
window.addEventListener('mousemove', wake); wake();
$('panel').addEventListener('mouseenter', () => { panelHover = true; wake(); });
$('panel').addEventListener('mouseleave', () => { panelHover = false; wake(); });
let resizeT = 0;
window.addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(() => { const v = activeView(); if (v) v.layout(); mainStack.measure(); mainStack.retarget(true); drawClocks(true); placeKnob(); SceneManager.resize(); }, 120); });

window.__lune = { debug: () => ({ wid: WID, mode: S.mode, role: S.role, hasMedia: S.hasMedia, title: S.track && S.track.title, lines: timeline.length,
  active: (activeView() || {}).active, stackCards: mainStack.cards.length, ovCards: ovStack.cards.length, panel: S.panel, bridge: !!bridge,
  border: S.settings.border_style, w: innerWidth, h: innerHeight, lyricsKind: S.lyr && S.lyr.kind, syncType: S.lyr && S.lyr.syncType, source: S.lyr && S.lyr.source,
  fps, scenes: SceneManager.debug(), gl: window.Kawarp ? Kawarp.debug() : null, dsp: S.dsp, gameMode: S.gameMode, loopN }) };

/* ================================================================
   Baslat
   ================================================================ */
Karaoke.init({ timeline: () => timeline, settings: () => S.settings });
SceneManager.init({ S, hexToRgb, clamp, fmt, esc, cmd, media, cardWords, hasSynced, statusText, setPlayIcon, timeline: () => timeline });
buildPanel();
applySettings();
requestAnimationFrame(loop);
if (typeof QWebChannel === 'undefined' || !window.qt || !qt.webChannelTransport) {
  console.error('QWebChannel bulunamadi: kopru kurulamadi');
} else {
  new QWebChannel(qt.webChannelTransport, (channel) => {
    bridge = channel.objects.bridge;
    bridge.event.connect(onEvent);
    bridge.audio.connect((x, y, z) => { S.audioT = [x, y, z]; });
    if (bridge.dsp) bridge.dsp.connect((j) => { try { const o = JSON.parse(j); S.dsp = o; S.dspAt = performance.now(); if (o.o > 0) { S.onsetLatch = Math.max(S.onsetLatch, o.o); S.onsetFlash = 1; } } catch (e) { /* atla */ } });
    if (bridge.spectrum) bridge.spectrum.connect((j) => { try { const a = JSON.parse(j); for (let i = 0; i < 64; i++) S.specT[i] = a[i] || 0; } catch (e) { /* bozuk paket: atla */ } });
    bridge.getSnapshot((json) => { try { applySnapshot(JSON.parse(json)); } catch (e) { console.error('snapshot', e && e.stack || e); } });
  });
}
})();
