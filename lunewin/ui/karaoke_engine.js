/* LuneWin Ultimate Visual Engine v3.0 - Karaoke Sweep Engine.

   Kural: sozler asla "yazilmaz". Satirin tum metni en bastan soluk (dim) katmanda hazir durur;
   parlak katman harflerin USTUNDEN soldan saga kesintisiz akar (gradient mask, %6 yumusak uc).

   - Zamanlama: Enhanced LRC varsa gercek kelime baslangic/bitisleri; yoksa satir suresi
     (bir sonraki satira kadar, en fazla 6500 ms) kelimelerin karakter + hece agirligina gore bolunur.
   - Dort stil: sweep (Smooth Sweep: isik dalgasi harflerin ustunden akar) / focus (Whole-Word Focus: aktif kelime
     butun olarak aninda parlar, digerleri 0.30) / pop (Word Pop Glow) / fade (Line Fade).
     Sahneler opts.style ile kendi stilini zorlayabilir (Editorial Ripple + Constellation Network = focus).
   - Her kare yalnizca o an aktif kelimenin --p degeri yazilir (stil yeniden hesaplamasi minimum). */
(() => {
'use strict';

const MAX_LINE_MS = 6500;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const VOWELS = /[aeıioöuüâîûyAEIİOÖUÜÂÎÛY]/g;
let api = null;   // { timeline(), settings() }

/* ------------------------------------------------------------------ zamanlama */
function weightOf(word) {
  const core = word.replace(/[^\p{L}\p{N}']/gu, '');
  const syl = Math.max(1, (core.match(VOWELS) || []).length);
  return core.length * 0.55 + syl * 1.6 + 0.8;   // karakter + hece agirligi
}
function pauseAfter(word) {
  if (/[.!?…]["')\]]?\s*$/.test(word)) return 2.2;
  if (/[,;:—–-]["')\]]?\s*$/.test(word)) return 1.2;
  return 0;
}
function tokenize(text) {
  const out = [];
  const re = /(\S+)(\s*)/g; let m;
  while ((m = re.exec(text))) out.push({ text: m[1], sp: m[2].length > 0 });
  return out.length ? out : [{ text: text || '♪', sp: false }];
}

/* idx satirinin kelimeleri: [{text, sp, t, e}] mutlak ms */
function words(idx, opts) {
  const tl = api.timeline(); const ln = tl[idx];
  if (!ln) return [];
  const style = (opts && opts.style) || api.settings().sweep_style || 'sweep';
  const next = tl[idx + 1];
  const lineEnd = next ? next.t : ln.t + 4200;
  const span = clamp(lineEnd - ln.t, 300, MAX_LINE_MS);

  if (!ln.text && !(ln.words && ln.words.length)) return [{ text: '•  •  •', sp: false, t: ln.t, e: ln.t + Math.min(span, 1600), gap: true }];

  let list;
  if (ln.words && ln.words.length) {
    // Enhanced LRC: her kelimenin gercek baslangici; bitis = sonraki kelimenin baslangici
    const raw = [];
    ln.words.forEach((w) => tokenize(w.text).forEach((tk, j) => raw.push({ text: tk.text, sp: tk.sp || /\s$/.test(w.text), t: w.t, we: w.e, grp: w.t, j })));
    list = raw.map((w, i) => {
      const nx = raw[i + 1];
      // richsync/wordsync: kaynagin gercek kelime bitisi (TTML end); yoksa sonraki kelimenin baslangici
      let e = (w.we && w.we > w.t) ? (nx ? Math.min(w.we, Math.max(nx.t, w.t + 120)) : w.we)
        : (nx ? nx.t : Math.min(lineEnd, w.t + Math.max(450, (w.t - raw[0].t) / Math.max(1, i) * 1.25)));
      if (e <= w.t) e = w.t + 220;
      return { text: w.text, sp: w.sp, t: w.t, e };
    });
  } else {
    const toks = tokenize(ln.text);
    const sing = span * 0.9;                 // satir sonunda nefes payi
    const ws = toks.map((t) => weightOf(t.text));
    const ps = toks.map((t, i) => (i < toks.length - 1 ? pauseAfter(t.text) : 0));
    const total = ws.reduce((a, b) => a + b, 0) + ps.reduce((a, b) => a + b, 0);
    let acc = 0;
    list = toks.map((t, i) => {
      const s = ln.t + sing * (acc / total); acc += ws[i];
      const e = ln.t + sing * (acc / total); acc += ps[i];
      return { text: t.text, sp: t.sp, t: s, e: Math.max(e, s + 120) };
    });
  }
  if (style === 'fade') {
    const t0 = list[0].t;
    list = list.map((w) => ({ text: w.text, sp: w.sp, t: t0, e: t0 + 380 }));
  }
  return list;
}

/* ------------------------------------------------------------------ DOM satiri */
class Line {
  /* el: kapsayici. opts: { cls, make(span, word, i), onWord(i, spans), style } */
  constructor(el, opts) {
    this.el = el; this.opts = opts || {}; this.words = []; this.spans = []; this.key = null;
    this.cur = -2; this.lastP = -1; this.prog = [];
  }
  /* idx: satir indeksi | string (durum metni) | -1 (♪) */
  set(idx, force) {
    const style = this.opts.style || api.settings().sweep_style || 'sweep';
    const key = (typeof idx === 'string' ? 's:' + idx : 'i:' + idx) + '|' + style;
    if (key === this.key && !force) return false;
    this.key = key; this.style = style;
    let ws;
    if (typeof idx === 'string') ws = [{ text: idx, sp: false, t: -1e12, e: -1e12 + 1, still: true }];
    else if (idx < 0) ws = [{ text: '♪', sp: false, t: -1e12, e: -1e12 + 1, still: true }];
    else ws = words(idx, { style: style === 'focus' ? 'sweep' : style });
    this.build(ws);
    return true;
  }
  build(ws) {
    this.words = ws; this.spans = []; this.prog = new Float32Array(ws.length); this.cur = -2; this.lastP = -1;
    this.el.textContent = '';
    const frag = document.createDocumentFragment();
    ws.forEach((w, i) => {
      const s = document.createElement('span');
      s.className = 'kw' + (this.opts.cls ? ' ' + this.opts.cls : '') + (w.gap ? ' kw-gap' : '') + (w.still ? ' kw-still' : '') + (this.style === 'focus' ? ' kw-focus' : '');
      s.textContent = w.text;
      if (this.opts.make) this.opts.make(s, w, i, ws);
      frag.appendChild(s); this.spans.push(s);
      if (w.sp && i < ws.length - 1) frag.appendChild(document.createTextNode(' '));
    });
    this.el.appendChild(frag);
    this.el.lang = /[çğıöşüÇĞİÖŞÜ]/.test(ws.map((w) => w.text).join('')) ? 'tr' : 'en';
  }
  /* aktif kelime indeksi (-1: henuz baslamadi) */
  frame(ms) {
    const ws = this.words, n = ws.length; if (!n) return -1;
    let ci = -1;
    for (let i = 0; i < n; i++) { if (ws[i].t <= ms) ci = i; else break; }
    // aktif kelime bittiyse ve sonraki baslamadiysa: bir "dolu" durum (ci kelimesi done)
    // Whole-Word Focus: aktif kelime bir sonraki kelime baslayana kadar parlak kalir (noktalama araliginda sonmez)
    const curActive = ci >= 0 && (this.style === 'focus' ? (ci < n - 1 || ms < ws[ci].e + 700) : ms < ws[ci].e);
    if (ci !== this.cur) {
      for (let i = 0; i < n; i++) {
        const sp = this.spans[i];
        const done = i < ci || (i === ci && !curActive);
        sp.classList.toggle('kw-done', done);
        sp.classList.toggle('kw-cur', i === ci && curActive);
        if (i !== ci) sp.style.removeProperty('--p');
        this.prog[i] = done ? 1 : 0;
      }
      this.cur = ci; this.lastP = -1;
      if (this.opts.onWord) this.opts.onWord(ci, this.spans);
    }
    if (ci >= 0) {
      const w = ws[ci], sp = this.spans[ci];
      const p = clamp((ms - w.t) / Math.max(60, w.e - w.t), 0, 1);
      this.prog[ci] = p;
      if (this.style === 'focus') {
        if (!curActive && sp.classList.contains('kw-cur')) { sp.classList.remove('kw-cur'); sp.classList.add('kw-done'); }
      } else if (p >= 1) {
        if (sp.classList.contains('kw-cur')) { sp.classList.remove('kw-cur'); sp.classList.add('kw-done'); sp.style.removeProperty('--p'); }
      } else if (Math.abs(p - this.lastP) > 0.0025) {
        this.lastP = p; sp.style.setProperty('--p', p.toFixed(4));
      }
    }
    return ci;
  }
  /* tum satiri tamamlanmis (parlak) goster: gecmis satirlar */
  complete() {
    this.spans.forEach((s, i) => { s.classList.add('kw-done'); s.classList.remove('kw-cur'); s.style.removeProperty('--p'); this.prog[i] = 1; });
    this.cur = this.words.length;
  }
  /* satir boyunca toplam ilerleme 0..1 (isik izi, yoruge, kalem seridi icin) */
  progress() {
    const n = this.words.length; if (!n) return 0;
    let s = 0; for (let i = 0; i < n; i++) s += this.prog[i];
    return s / n;
  }
}

/* sweep_style / sweep_glow ayarlarini #app'e uygula */
function applySettings(app, st) {
  ['sweep', 'focus', 'pop', 'fade'].forEach((x) => app.classList.toggle('ks-' + x, (st.sweep_style || 'sweep') === x));
  document.documentElement.style.setProperty('--k-glow', String(clamp(Number(st.sweep_glow ?? 0.6), 0, 1)));
}

window.Karaoke = {
  init(a) { api = a; },
  words, Line, applySettings, MAX_LINE_MS,
};
})();
