/* Sahne 5 - Book Page & Kinetic Wall (4 alt stil)
   page   : Tum sarki tek akiskan serif kitap sayfasi; fosforlu kalem seridi soylenen kelimenin ustunden soldan saga cekilir.
   poster : Albumun en canli rengi (ya da #A8D828) duz poster zemini; devasa kontrast tipografi uzerinde sweep.
   trail  : Derin koyu zemin; aktif kelime merkezde parlar, arkasinda yumusak dikey isik izi (teleprompter akisi).
   focus3d: Saf siyah + altta album renginde ambient isik; satirlar 3D perspektifte kameraya dogru suzulur. */
SceneManager.register({
  id: 'book', label: 'Book Page & 3D Space', desc: 'Fosforlu kitap sayfası · neon poster · ışık izi · 3D uzay derinliği',
  create(el, A, U) {
    el.innerHTML = `
      <div class="bk-v bk-page-v"><div class="bk-paper"></div><div class="bk-page-wrap"><div class="bk-page"></div></div><div class="bk-folio"></div></div>
      <div class="bk-v bk-poster-v"><div class="bk-p-meta"><b></b><span></span></div><div class="bk-p-cur"></div><div class="bk-p-next"></div></div>
      <div class="bk-v bk-trail-v"><div class="bk-beam"></div><div class="bk-t-row"><div class="bk-t-line"></div></div><div class="bk-t-next"></div></div>
      <div class="bk-v bk-3d-v"><div class="bk-amb"></div><div class="bk-stage"></div></div>`;
    const q = (s) => el.querySelector(s);
    const page = q('.bk-page'), pageWrap = q('.bk-page-wrap'), folio = q('.bk-folio');
    const pCur = q('.bk-p-cur'), pNext = q('.bk-p-next'), pMetaB = q('.bk-p-meta b'), pMetaS = q('.bk-p-meta span'), posterV = q('.bk-poster-v');
    const tLine = q('.bk-t-line'), tNext = q('.bk-t-next'), beam = q('.bk-beam');
    const stage = q('.bk-stage');
    let style = 'page', lastIdx = null, active = null;

    /* ===================== PAGE ===================== */
    const pg = { lines: [], key: null, scroll: new U.Spring(0, 70, 1), status: null };
    function buildPage() {
      const tl = A.timeline();
      const key = (A.hasSynced() ? 'L' + tl.length + ':' + (tl[0] ? tl[0].t : 0) : 'S' + A.statusText()) + ':' + (A.S.track ? A.S.track.title : '') + ':' + (A.S.settings.sweep_style || '');
      if (key === pg.key) return;
      pg.key = key; page.textContent = ''; pg.lines = [];
      if (!A.hasSynced()) { const st = document.createElement('div'); st.className = 'bk-status'; st.textContent = A.statusText(); page.appendChild(st); return; }
      const frag = document.createDocumentFragment();
      tl.forEach((ln, i) => {
        const run = document.createElement('span'); run.className = 'bk-l'; frag.appendChild(run);
        const L = new U.KLine(run, { cls: 'bk-w' }); L.set(i, true);
        pg.lines.push(L);
        if (i < tl.length - 1) { const sep = document.createElement('span'); sep.className = 'bk-sep'; sep.textContent = ' / '; frag.appendChild(sep); }
      });
      page.appendChild(frag);
      page.lang = /[çğıöşüÇĞİÖŞÜ]/.test(page.textContent) ? 'tr' : 'en';
      pg.scroll.snap(0); pg.cur = -2;
    }
    function pageFrame(fc) {
      buildPage();
      if (!pg.lines.length) return;
      const idx = fc.idx;
      if (idx !== pg.cur) {
        for (let i = 0; i < pg.lines.length; i++) {
          if (i < idx) pg.lines[i].complete();
          else if (i > idx && pg.lines[i].cur !== -2) pg.lines[i].set(i, true);
        }
        pg.cur = idx;
        const el0 = pg.lines[Math.max(0, idx)].el;
        pg.scroll.to = -Math.max(0, el0.offsetTop - pageWrap.clientHeight * 0.36);
        folio.textContent = idx >= 0 ? `${idx + 1} / ${pg.lines.length}` : '';
      }
      if (idx >= 0) pg.lines[idx].frame(fc.ms);
      pg.scroll.step(fc.dt);
      page.style.transform = `translate3d(0, ${pg.scroll.x.toFixed(2)}px, 0)`;
    }

    /* ===================== POSTER ===================== */
    const pLine = new U.KLine(pCur, { cls: 'bk-pw' });
    function posterColors() {
      const st = A.S.settings;
      const bgc = st.poster_color === 'neon' ? [168, 216, 40] : U.neon(A.S.cover && A.S.cover.palette ? A.hexToRgb(A.S.cover.palette.primary) : [168, 216, 40]);
      const ink = U.inkFor(bgc);
      posterV.style.setProperty('--poster', U.rgb(bgc));
      posterV.style.setProperty('--k-on', U.rgb(ink));
      posterV.style.setProperty('--k-off', U.rgb(ink, 0.26));
      posterV.style.setProperty('--k-glowc', U.rgb(ink, ink[0] ? 0.5 : 0.25));
      posterV.style.color = U.rgb(ink);
    }
    function posterSet(src) {
      pLine.set(src);
      const tl = A.timeline(), nx = typeof src === 'number' ? tl[src + 1] : null;
      pNext.textContent = nx ? (nx.text || '') : '';
      U.fitText(pCur, innerWidth * 0.88, innerHeight * 0.62, 56, 230 * (A.S.settings.book_size || 1));
      U.enterAnim(pCur, 40, 700);
    }

    /* ===================== TRAIL ===================== */
    const tKL = new U.KLine(tLine, { cls: 'bk-tw' });
    const tx = new U.Spring(0, 90, 0.9);
    let tWord = -3;
    function trailSet(src) {
      tKL.set(src);
      const tl = A.timeline(), nx = typeof src === 'number' ? tl[src + 1] : null;
      tNext.textContent = nx ? (nx.text || '') : '';
      tLine.style.fontSize = (U.clamp(innerWidth * 0.058, 44, 120) * (A.S.settings.book_size || 1)).toFixed(1) + 'px';
      tWord = -3; centerOn(0, true);
    }
    function centerOn(i, snap) {
      const sp = tKL.spans[Math.max(0, i)]; if (!sp) return;
      const target = innerWidth / 2 - (sp.offsetLeft + sp.offsetWidth / 2);
      if (snap) tx.snap(target); else tx.to = target;
      beam.style.setProperty('--bw', Math.max(60, sp.offsetWidth * 0.7).toFixed(0) + 'px');
    }
    function trailFrame(fc) {
      const wi = tKL.frame(fc.ms);
      if (wi !== tWord) { tWord = wi; centerOn(Math.max(0, wi)); }
      tx.step(fc.dt);
      tLine.style.transform = `translate3d(${tx.x.toFixed(2)}px, 0, 0)`;
      const p = wi >= 0 ? tKL.prog[wi] : 0;
      beam.style.opacity = (0.35 + 0.45 * Math.min(1, p * 3) + fc.pulse * 0.3).toFixed(3);
      beam.style.transform = `translate3d(-50%, 0, 0) scaleY(${(0.75 + 0.25 * Math.min(1, p * 2) + fc.audio[0] * 0.15).toFixed(3)})`;
    }

    /* ===================== 3D SPACE DEPTH ===================== */
    // v4: uzay derinligi - kameraya dogru akan yildiz alani (kick/onset ile hizlanir), satirlar derinlikten yaklasir
    const v3 = q('.bk-3d-v');
    const space = U.makeCanvas(v3, 'bk-space'); v3.insertBefore(space.cv, v3.firstChild);
    const SN = 220, sx = new Float32Array(SN), sy = new Float32Array(SN), sz = new Float32Array(SN);
    const srnd = U.mulberry32(77);
    for (let i = 0; i < SN; i++) { sx[i] = srnd() * 2 - 1; sy[i] = srnd() * 2 - 1; sz[i] = srnd(); }
    let warp = 0;
    function spaceDraw(fc) {
      if (!space.w && !space.fit()) return;
      const c = space.ctx, W = space.w, H = space.h, cx = W / 2, cy = H * 0.42;
      c.clearRect(0, 0, W, H);
      warp = Math.max(warp * Math.exp(-fc.dt * 3), fc.beat || 0);
      const speed = (A.S.clock.playing ? 0.07 : 0.015) + warp * 0.35 + (fc.dsp ? fc.dsp.a * 0.05 : 0);
      const p = U.neon(fc.col.p);
      for (let i = 0; i < SN; i++) {
        const z0 = sz[i];
        let z = z0 - speed * fc.dt; if (z <= 0.02) { z = 1; sx[i] = srnd() * 2 - 1; sy[i] = srnd() * 2 - 1; }
        sz[i] = z;
        const k = 0.9 / z, x = cx + sx[i] * k * W * 0.5, y = cy + sy[i] * k * H * 0.5;
        const pk = 0.9 / Math.min(1, z + speed * 0.06), px = cx + sx[i] * pk * W * 0.5, py = cy + sy[i] * pk * H * 0.5;
        const a = Math.min(1, (1 - z) * 1.3);
        c.strokeStyle = i % 7 ? `rgba(255,255,255,${a.toFixed(3)})` : U.rgb(p, a.toFixed(3));
        c.lineWidth = Math.max(0.6, (1 - z) * 2.2);
        c.beginPath(); c.moveTo(px, py); c.lineTo(x, y); c.stroke();
      }
    }
    const f3 = new Map();   // satir indeksi -> { el, line, z, y, o }
    let f3cur = -99;
    function f3Item(i) {
      let it = f3.get(i);
      if (it) return it;
      const e = document.createElement('div'); e.className = 'bk-3l'; stage.appendChild(e);
      const L = new U.KLine(e, { cls: 'bk-3w' }); L.set(i, true);
      e.style.fontSize = (U.clamp(innerWidth * 0.045, 34, 92) * (A.S.settings.book_size || 1)).toFixed(1) + 'px';
      it = { el: e, line: L, z: new U.Spring(-1400, 60, 0.95), y: new U.Spring(-260, 60, 0.95), o: new U.Spring(0, 80, 1) };
      f3.set(i, it); return it;
    }
    function f3Frame(fc) {
      spaceDraw(fc);
      const idx = A.hasSynced() ? fc.idx : -1;
      if (idx !== f3cur) {
        f3cur = idx;
        if (!A.hasSynced()) { f3.forEach((it) => it.el.remove()); f3.clear(); const it = f3Item('s'); it.line.set(A.statusText(), true); }
        const lo = Math.max(0, idx - 2), hi = idx + 4;
        if (A.hasSynced()) {
          for (let i = lo; i <= hi; i++) if (A.timeline()[i]) f3Item(i);
          f3.forEach((it, i) => {
            if (typeof i !== 'number') { it.el.remove(); f3.delete(i); return; }
            const rel = i - idx;
            if (rel < -2 || rel > 4) { it.o.to = 0; it.dead = true; return; }
            if (rel < 0) { it.z.to = 420 * -rel; it.y.to = 160 * -rel; it.o.to = rel === -1 ? 0.25 : 0; it.line.complete(); }
            else if (rel === 0) { it.z.to = 0; it.y.to = 0; it.o.to = 1; }
            else { it.z.to = -320 * rel; it.y.to = -86 * rel; it.o.to = A.S.settings.strict_reveal !== false ? 0 : Math.max(0.08, 0.5 - 0.11 * rel); }
          });
        } else { const it = f3.get('s'); it.z.to = 0; it.y.to = 0; it.o.to = 1; }
      }
      f3.forEach((it, i) => {
        it.z.step(fc.dt); it.y.step(fc.dt); it.o.step(fc.dt);
        if (it.dead && it.o.x < 0.02) { it.el.remove(); f3.delete(i); return; }
        it.el.style.transform = `translate3d(-50%, calc(-50% + ${it.y.x.toFixed(1)}px), ${it.z.x.toFixed(1)}px)`;
        it.el.style.opacity = U.clamp(it.o.x, 0, 1).toFixed(3);
      });
      if (idx >= 0 && f3.get(idx)) f3.get(idx).line.frame(fc.ms);
    }

    function setStyle(s) {
      style = ['page', 'poster', 'trail', 'focus3d'].includes(s) ? s : 'page';
      el.dataset.bs = style; lastIdx = null; pg.key = null; f3cur = -99;
      if (style !== 'focus3d') { f3.forEach((it) => it.el.remove()); f3.clear(); }
    }

    return {
      enter() { setStyle(A.S.settings.book_style); posterColors(); requestAnimationFrame(() => space.fit()); },
      resize() { space.fit(); pg.key = null; lastIdx = null; f3cur = -99; f3.forEach((it) => it.el.remove()); f3.clear(); },
      settings() {
        const st = A.S.settings;
        el.style.setProperty('--bk-size', st.book_size || 1);
        if (st.book_style !== style) setStyle(st.book_style);
        posterColors(); pg.key = null; lastIdx = null; f3cur = -99; f3.forEach((it) => it.el.remove()); f3.clear();
      },
      cover() { posterColors(); },
      track() { const t = A.S.track || {}; pMetaB.textContent = t.title || ''; pMetaS.textContent = t.artist || ''; pg.key = null; },
      rebuild() { pg.key = null; lastIdx = null; f3cur = -99; f3.forEach((it) => it.el.remove()); f3.clear(); },
      leave() { f3.forEach((it) => it.el.remove()); f3.clear(); },
      frame(fc) {
        if (style === 'page') { pageFrame(fc); return; }
        if (style === 'focus3d') { f3Frame(fc); return; }
        const src = A.hasSynced() ? fc.idx : A.statusText();
        if (src !== lastIdx) { lastIdx = src; if (style === 'poster') posterSet(src); else trailSet(src); active = style; }
        if (style === 'poster') pLine.frame(fc.ms); else trailFrame(fc);
      },
    };
  },
});
