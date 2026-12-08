/* Sahne 2 - Editorial Ripple v2 (Whole-Word Focus)
   - SIFIR blur: kelimeler hic bulanik beklemez, giris animasyonu yalnizca opaklik + kayma.
   - Progresif tek satir: satir 3-5 kelimelik obeklere bolunur; ekranda her an tek obek (tek satir) durur,
     obek soylenince bir sonrakine gecer. Guclu tek kelimelik satir = ekran temizlenir, dev "hero" kelime.
   - Tipografi: baglaclar ince italik serif kucuk harf, ana kelimeler kalin BUYUK HARF sans-serif (locale guvenli).
   - Renk: aktif #FFFFFF tam parlak, gecmis alpha .35, gelecek alpha .16.
   - Sag alt: dolgun yuvarlak kapak + album renginde aura + kick/onset ile genisleyen 3-4 belirgin esmerkezli halka. */
SceneManager.register({
  id: 'ripple', label: 'Editorial Ripple', desc: 'Dergi tipografisi · öbek akışı · bas halkalı kapak',
  create(el, A, U) {
    el.innerHTML = `
      <div class="rp-bleed"></div>
      <div class="rp-col">
        <div class="rp-kicker"><i></i><span></span></div>
        <div class="rp-line v2"></div>
      </div>
      <div class="rp-aura"></div>
      <div class="rp-orb"><div class="rp-img"></div><div class="rp-shade"></div></div>
      <div class="rp-tag"><b></b><span></span></div>`;
    const q = (s) => el.querySelector(s);
    const lineEl = q('.rp-line'), col = q('.rp-col'), kick = q('.rp-kicker span');
    const orb = q('.rp-orb'), img = q('.rp-img'), aura = q('.rp-aura'), tagB = q('.rp-tag b'), tagS = q('.rp-tag span');
    const cv = U.makeCanvas(el, 'rp-cv');
    const SOFT = new Set(['ve', 'bir', 'bu', 'şu', 'o', 'de', 'da', 'ki', 'ile', 'mi', 'mı', 'mu', 'mü', 'ne', 'gibi', 'için', 'ama', 'ya', 'en', 'çok',
      'the', 'a', 'an', 'and', 'of', 'to', 'in', 'on', 'my', 'your', 'i', "i'm", 'you', 'is', 'it', "it's", 'me', 'we', 'so', 'but', 'or', 'at', 'for',
      'with', 'be', 'that', 'this', 'just', 'like', 'all', 'oh', 'up', 'out', 'when', 'than', 'then', 'from', 'by', 'as', 'are', 'was', 'no']);
    const bareOf = (t) => U.lower(t).replace(/[^\p{L}']/gu, '');

    /* ---- obekler: 3-5 kelime; noktalamada kir; son obek 1-2 kelime kalirsa oncekine kat */
    function chunkWords(ws) {
      if (ws.length <= 5) return [[0, ws.length]];
      const out = []; let s = 0;
      for (let i = 0; i < ws.length; i++) {
        const n = i - s + 1;
        const punct = /[,.;:!?…—]$/.test(ws[i].text);
        if ((n >= 3 && punct) || n === 4 && ws.length - (i + 1) !== 1 || n === 5) { out.push([s, i + 1]); s = i + 1; }
      }
      if (s < ws.length) {
        if (ws.length - s <= 2 && out.length && out[out.length - 1][1] - out[out.length - 1][0] <= 3) out[out.length - 1][1] = ws.length;
        else out.push([s, ws.length]);
      }
      return out;
    }

    let words = [], chunks = [], spans = [], ci = -1, lastIdx = null, lastWord = -2, hero = false, statusMode = false;
    function render(chunk) {
      lineEl.textContent = ''; spans = [];
      const [a, b] = chunk;
      const n = b - a;
      for (let i = a; i < b; i++) {
        const w = words[i], sp = document.createElement('span');
        const bare = bareOf(w.text);
        const strong = n === 1 ? bare.length >= 2 : !SOFT.has(bare);
        sp.className = 'rp-w ' + (strong ? 'rp-sans' : 'rp-serif') + ' rp-fut';
        sp.textContent = w.text;
        lineEl.appendChild(sp);
        if (i < b - 1) lineEl.appendChild(document.createTextNode(' '));
        spans.push(sp);
      }
      lineEl.lang = /[çğıöşüÇĞİÖŞÜ]/.test(lineEl.textContent) ? 'tr' : 'en';
      hero = n === 1 && spans[0] && spans[0].classList.contains('rp-sans') && chunks.length === 1;
      col.classList.toggle('rp-hero', hero);
      fit();
      // sifir blur giris: yalnizca opaklik + kucuk kayma (compositor)
      if (lineEl.animate) lineEl.animate([{ transform: 'translate3d(0,18px,0)', opacity: 0 }, { transform: 'translate3d(0,0,0)', opacity: 1 }], { duration: 420, easing: U.EASE });
    }
    function fit() {
      const sz = A.S.settings.lyric_size || 1;
      if (hero) U.fitText(lineEl, col.clientWidth, innerHeight * 0.42, 60, 260 * sz);
      else U.fitText(lineEl, col.clientWidth, innerHeight * 0.26, 30, 150 * sz);
    }
    function setLine(src) {
      ci = -1; lastWord = -2;
      if (typeof src !== 'number') {
        statusMode = true; words = []; chunks = [];
        lineEl.textContent = src; lineEl.lang = 'tr'; spans = []; hero = false; col.classList.remove('rp-hero');
        const sp = document.createElement('span'); sp.className = 'rp-w rp-serif rp-cur'; sp.textContent = src; lineEl.textContent = ''; lineEl.appendChild(sp);
        fit(); return;
      }
      statusMode = false;
      words = window.Karaoke.words(src, { style: 'focus' }).filter((w) => !w.gap);
      if (!words.length) { lineEl.textContent = '•  •  •'; spans = []; chunks = []; return; }
      chunks = chunkWords(words);
    }

    /* ---- halkalar + aura */
    const rings = [];
    let orbR = 90, cx = 0, cy = 0, lastSpawn = 0, auraS = new U.Spring(1, 260, 0.7);
    function layout() {
      cv.fit();
      const r = U.clamp(Math.min(innerWidth, innerHeight) * 0.105, 80, 140);
      orbR = r; orb.style.width = orb.style.height = r * 2 + 'px';
      aura.style.width = aura.style.height = r * 5 + 'px';
      const ob = orb.getBoundingClientRect();
      cx = ob.left + ob.width / 2; cy = ob.top + ob.height / 2;
      aura.style.left = (cx - r * 2.5) + 'px'; aura.style.top = (cy - r * 2.5) + 'px';
      fit();
    }
    function spawn(strength) {
      rings.push({ r: orbR + 4, life: 0, k: U.clamp(strength, 0.35, 1) });
      while (rings.length > 4) rings.shift();          // en fazla 4 belirgin halka
    }
    function draw(fc) {
      const c = cv.ctx; c.clearRect(0, 0, cv.w, cv.h);
      const p = U.neon(fc.col.p), w = U.mix(p, [255, 255, 255], 0.55);
      for (let i = rings.length - 1; i >= 0; i--) {
        const g = rings[i];
        g.life += fc.dt / (1.9 - g.k * 0.5);
        g.r += fc.dt * (110 + 190 * g.k) * (1 - g.life * 0.5);
        if (g.life >= 1) { rings.splice(i, 1); continue; }
        const a = Math.pow(1 - g.life, 1.35) * (0.55 + 0.45 * g.k);
        c.lineWidth = 1.4 + 3.4 * (1 - g.life) * g.k;
        c.strokeStyle = U.rgb(i % 2 ? w : p, a.toFixed(3));
        c.beginPath(); c.arc(cx, cy, g.r, 0, Math.PI * 2); c.stroke();
      }
      const k = fc.dsp ? fc.dsp.k : fc.audio[0];
      c.lineWidth = 2; c.strokeStyle = U.rgb(w, (0.35 + k * 0.5).toFixed(3));
      c.beginPath(); c.arc(cx, cy, orbR + 8 + k * 10, 0, Math.PI * 2); c.stroke();
    }

    return {
      enter() { layout(); lastIdx = null; rings.length = 0; },
      resize: layout,
      settings() { lastIdx = null; fit(); },
      cover() { const d = A.S.cover && A.S.cover.data; U.swapImage(img, d); orb.classList.toggle('noimg', !d); },
      track() { const t = A.S.track || {}; tagB.textContent = t.title || '—'; tagS.textContent = t.artist || ''; kick.textContent = (t.app || 'Now Playing') + ' — ' + (t.title || ''); },
      rebuild() { lastIdx = null; },
      frame(fc) {
        const src = A.hasSynced() ? fc.idx : A.statusText();
        if (src !== lastIdx) { lastIdx = src; setLine(src); }
        if (!statusMode && words.length) {
          // aktif kelime (Whole-Word Focus: bir sonraki baslayana kadar yanik)
          let wi = -1;
          for (let i = 0; i < words.length; i++) { if (words[i].t <= fc.ms) wi = i; else break; }
          let want = 0;
          for (let j = 0; j < chunks.length; j++) if (wi >= chunks[j][0]) want = j;
          if (want !== ci) { ci = want; render(chunks[ci]); lastWord = -2; }
          if (wi !== lastWord) {
            lastWord = wi;
            const a = chunks[ci][0];
            spans.forEach((sp, k) => {
              const gi = a + k;
              sp.classList.toggle('rp-cur', gi === wi);
              sp.classList.toggle('rp-past', gi < wi);
              sp.classList.toggle('rp-fut', gi > wi);
            });
          }
        }
        const sens = A.S.settings.ripple_sensitivity || 1;
        const hit = fc.onset > 0 ? fc.onset : fc.beat;
        if (hit && hit * sens > 0.3 && fc.t - lastSpawn > 140) { spawn(hit * sens); lastSpawn = fc.t; }
        else if (A.S.clock.playing && fc.t - lastSpawn > 2200) { spawn(0.4); lastSpawn = fc.t; }
        const k = fc.dsp ? fc.dsp.k : fc.audio[0];
        auraS.to = 1 + k * 0.22 + (fc.beat ? 0.12 : 0); auraS.step(fc.dt);
        aura.style.transform = `scale(${auraS.x.toFixed(3)})`;
        aura.style.opacity = (0.55 + 0.4 * k).toFixed(3);
        orb.style.transform = `scale(${(1 + k * 0.045).toFixed(4)})`;
        draw(fc);
      },
    };
  },
});
