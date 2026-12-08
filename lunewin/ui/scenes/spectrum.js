/* Sahne 1 - Circular Spectrum Desktop
   Ortada yuvarlak kapak + 360° radyal FFT cubuklari (tek path / tek golge gecisi, HiDPI),
   solda dev BUYUK HARF karaoke sweep, sol altta kavisli (yelpaze) mini oynatici + son calanlar, sag ustte saat. */
SceneManager.register({
  id: 'spectrum', label: 'Circular Halo Spectrum', desc: '7 spektrum stili · dev sözler · yelpaze oynatıcı',
  create(el, A, U) {
    el.innerHTML = `
      <div class="sp-bg"></div><div class="sp-tint"></div>
      <div class="sp-stage"><canvas class="sp-cv"></canvas>
        <div class="sp-disc"><div class="sp-rot"><div class="sp-img"></div></div><div class="sp-gloss"></div></div></div>
      <div class="sp-lyr"><div class="sp-cur"></div><div class="sp-next"></div></div>
      <div class="sp-clock"><b></b><span></span></div>
      <div class="sp-fan">
        <div class="sp-arc"></div>
        <div class="sp-now"><div class="sp-now-img"></div></div>
        <div class="sp-meta"><b></b><i></i></div>
      </div>`;
    const q = (s) => el.querySelector(s);
    const bg = q('.sp-bg'), stage = q('.sp-stage'), disc = q('.sp-disc'), rot = q('.sp-rot'), img = q('.sp-img');
    const curEl = q('.sp-cur'), nextEl = q('.sp-next'), lyr = q('.sp-lyr');
    const clockB = q('.sp-clock b'), clockS = q('.sp-clock span');
    const fan = q('.sp-fan'), arc = q('.sp-arc'), nowImg = q('.sp-now-img'), metaB = q('.sp-meta b'), metaI = q('.sp-meta i');
    const cv = U.makeCanvas(stage, 'sp-cv-real'); q('.sp-cv').remove();
    const line = new U.KLine(curEl, { cls: 'sp-w' });
    const ctl = U.mediaButtons(fan, ['prev', 'play_pause', 'next', 'repeat'], 'sp-ctl');
    let discR = 130, maxLen = 90, size = 0, lastIdx = null, lastClock = '';
    const ringPulse = new U.Spring(0, 260, 0.6);

    function layout() {
      const vmin = Math.min(innerWidth, innerHeight);
      discR = U.clamp(vmin * 0.24, 200, 320) / 2;
      maxLen = discR * 0.78;
      size = Math.ceil((discR + maxLen + 40) * 2);
      // kapak ortada; dar/dikey ekranda soz blogu sigsin diye merkez saga kayar (cakisma yok)
      const left = Math.max(innerWidth * 0.05, 40), need = 320;
      const cx = Math.max(innerWidth / 2, left + need + innerWidth * 0.03 + discR + maxLen);
      stage.style.left = '0px';
      stage.style.width = stage.style.height = size + 'px';
      stage.style.transform = `translate3d(${(cx - size / 2).toFixed(1)}px, ${(innerHeight / 2 - size / 2).toFixed(1)}px, 0)`;
      stage.style.top = '0px';
      disc.style.width = disc.style.height = discR * 2 + 'px';
      const w = Math.max(240, cx - (discR + maxLen) - innerWidth * 0.03 - left);
      lyr.style.left = left + 'px';
      lyr.style.width = w + 'px';
      cv.fit(); fitLyric(); placeFan();
    }
    function fitLyric() {
      const w = parseFloat(lyr.style.width) || 400;
      const st = A.S.settings;
      U.fitText(curEl, w, innerHeight * 0.32, 26, 104 * (st.lyric_size || 1));
    }
    /* yelpaze: butonlar ic yayda, son calanlar dis yayda (kapak merkezli kutupsal yerlesim) */
    function placeFan() {
      // ic yay (r=84): 4 cam buton | dis yay (r=190): son calanlar; kapak merkezli, cakismasiz acilar
      const pol = (deg, r) => { const a = deg * Math.PI / 180; return `translate(${(Math.cos(a) * r).toFixed(1)}px, ${(Math.sin(a) * r).toFixed(1)}px)`; };
      Array.from(fan.querySelectorAll('.sp-ctl .sc-btn')).forEach((b, i) => { b.style.transform = pol([-100, -70, -40, -10][i], 84); });
      Array.from(arc.children).forEach((it, i) => { it.style.transform = pol([-90, -58, -26, 6][i], 162); });
      arc.style.display = innerHeight < 620 ? 'none' : '';
    }
    function renderHistory() {
      const hist = (A.S.history || []).slice(0, 4);
      arc.innerHTML = hist.map((h) => `<div class="sp-item"><span class="sp-ic">${h.cover ? `<img src="${h.cover}" alt="">` : '♪'}</span><span class="sp-it"><b>${A.esc(h.title)}</b><i>${A.esc(h.artist)}</i></span></div>`).join('');
      placeFan();
    }

    /* v4: 7 canli spektrum stili (hepsi kapak merkezli; tek path + tek golge gecisi) */
    const pts = new Float32Array(2 * 200);
    function closedSmooth(c, n) {            // pts[0..n) -> kapali Catmull-Rom benzeri yumusak egri
      const P = (i) => { i = (i + n) % n; return [pts[2 * i], pts[2 * i + 1]]; };
      let [x0, y0] = P(0), [x1, y1] = P(1);
      c.moveTo((x0 + x1) / 2, (y0 + y1) / 2);
      for (let i = 1; i <= n; i++) { const [ax, ay] = P(i), [bx, by] = P(i + 1); c.quadraticCurveTo(ax, ay, (ax + bx) / 2, (ay + by) / 2); }
      c.closePath();
    }
    function valAt(k, sens) { return Math.min(1.15, U.specAt(Math.pow(U.clamp(k, 0, 1), 0.82)) * sens); }
    function drawBars(fc) {
      const c = cv.ctx, W = cv.w, H = cv.h; if (!W) return;
      c.clearRect(0, 0, W, H);
      const st = A.S.settings, style = st.spectrum_style || 'ring';
      const N = Math.round(U.clamp(st.spectrum_bars || 88, 24, 96));
      const sens = st.spectrum_sensitivity || 1, cx = W / 2, cy = H / 2, r0 = discR + 12;
      const step = (Math.PI * 2) / N, half = N / 2;
      const p = U.neon(fc.col.p), s = U.neon(fc.col.s), glow = A.S.settings.sweep_glow ?? 0.6;
      const g = c.createRadialGradient(cx, cy, r0, cx, cy, r0 + maxLen);
      g.addColorStop(0, U.rgb(p, 0.95)); g.addColorStop(0.55, U.rgb(U.mix(p, s, 0.6), 0.9)); g.addColorStop(1, U.rgb(s, 0.85));
      c.shadowBlur = 0;   // v4.4: shadowBlur yok (her karede pahali + titreme); parlama = genis dusuk opak ikinci cizim
      const sym = (i) => (i <= half ? i / half : (N - i) / half);       // ayna: baslar ustte
      if (style === 'ring' || style === 'bars' || style === 'mirror') {
        c.lineCap = style === 'ring' ? 'round' : 'butt';
        const lw = Math.max(2, (2 * Math.PI * r0 / N) * (style === 'ring' ? 0.46 : 0.72));
        c.lineWidth = lw;
        c.strokeStyle = g; c.beginPath();
        for (let i = 0; i < N; i++) {
          let k = style === 'bars' ? i / N : sym(i);
          if (style === 'mirror') { const q4 = (i % half) / half; k = q4 <= 0.5 ? q4 * 2 : (1 - q4) * 2; }   // 4 katli simetri
          const len = 3 + valAt(k, sens) * maxLen;
          const a = -Math.PI / 2 + i * step, ca = Math.cos(a), sa = Math.sin(a);
          c.moveTo(cx + ca * r0, cy + sa * r0); c.lineTo(cx + ca * (r0 + len), cy + sa * (r0 + len));
        }
        if (glow > 0.05) { c.save(); c.globalAlpha = 0.22 * glow; c.lineWidth = lw * 2.6; c.stroke(); c.restore(); c.lineWidth = lw; }
        c.stroke();
      } else if (style === 'blocks') {
        const segs = 9, segL = maxLen / segs, bw = Math.max(3, (2 * Math.PI * r0 / N) * 0.62);
        for (let i = 0; i < N; i++) {
          const v = valAt(sym(i), sens), lit = Math.round(v * segs);
          const a = -Math.PI / 2 + i * step;
          c.save(); c.translate(cx, cy); c.rotate(a);
          for (let j = 0; j < segs; j++) {
            const on = j < lit;
            c.fillStyle = on ? U.rgb(U.mix(p, s, j / segs), 0.95) : 'rgba(255,255,255,.05)';
            c.fillRect(r0 + j * segL, -bw / 2, segL * 0.72, bw);
          }
          c.restore();
        }
      } else if (style === 'halo' || style === 'waveform' || style === 'aurora') {
        const M = Math.min(180, N * 2), t = fc.t / 1000;
        const layers = style === 'aurora' ? 3 : (style === 'waveform' ? 2 : 1);
        if (style === 'aurora') c.globalCompositeOperation = 'lighter';
        for (let L = 0; L < layers; L++) {
          for (let i = 0; i < M; i++) {
            const k = i <= M / 2 ? i / (M / 2) : (M - i) / (M / 2);
            let v = valAt(k, sens);
            if (style === 'waveform') v = v * (0.55 + 0.45 * Math.sin(i * 0.9 + t * (6 + L * 3)));
            if (style === 'aurora') v = v * (0.6 + 0.4 * Math.sin(i * 0.12 + t * (0.7 + L * 0.5) + L * 2));
            const r = r0 + 4 + v * maxLen * (style === 'halo' ? 0.85 : 0.75) * (1 - L * 0.18);
            const a = -Math.PI / 2 + (i / M) * Math.PI * 2 + (style === 'aurora' ? t * 0.08 * (L + 1) : 0);
            pts[2 * i] = cx + Math.cos(a) * r; pts[2 * i + 1] = cy + Math.sin(a) * r;
          }
          c.beginPath(); closedSmooth(c, M);
          if (style === 'waveform') {
            c.lineWidth = L ? 1.2 : 2.6; c.strokeStyle = L ? U.rgb(s, 0.5) : g; c.stroke();
          } else {
            const fg = c.createRadialGradient(cx, cy, r0, cx, cy, r0 + maxLen);
            const col = style === 'aurora' ? [p, U.mix(p, s, 0.5), s][L] : p;
            fg.addColorStop(0, U.rgb(col, style === 'aurora' ? 0.30 : 0.55)); fg.addColorStop(1, U.rgb(style === 'aurora' ? col : s, 0.04));
            c.moveTo(cx + discR + 2, cy); c.arc(cx, cy, discR + 2, 0, Math.PI * 2, true);   // ic delik: kapak ortulmez
            c.fillStyle = fg; c.fill('evenodd');
            if (style === 'halo') { c.beginPath(); closedSmooth(c, M); c.lineWidth = 2; c.strokeStyle = U.rgb(U.mix(p, [255, 255, 255], 0.4), 0.85); c.stroke(); }
          }
        }
        c.globalCompositeOperation = 'source-over';
      }
      // ince parlak halka (bas vurusunda nefes alir)
      c.lineWidth = 1.6;
      c.strokeStyle = `rgba(255,255,255,${(0.35 + ringPulse.x * 0.5).toFixed(3)})`;
      c.beginPath(); c.arc(cx, cy, discR + 4 + ringPulse.x * 4, 0, Math.PI * 2); c.stroke();
      c.shadowBlur = 0;
    }

    return {
      enter() { layout(); lastIdx = null; },
      resize: layout,
      settings() {
        const st = A.S.settings;
        el.classList.toggle('sp-black', st.spectrum_bg === 'black');
        el.classList.toggle('sp-spin', !!st.spectrum_rotate);
        el.classList.toggle('sp-transparent', A.S.mode === 'overlay');
        line.set(lastIdx === null ? -1 : lastIdx, true); fitLyric();
      },
      cover() {
        const d = A.S.cover && A.S.cover.data;
        U.softCover(d).then((sd) => { if (A.S.cover && A.S.cover.data === d) U.swapImage(bg, sd); }); if (!d) U.swapImage(bg, null); U.swapImage(img, d); U.swapImage(nowImg, d);
        disc.classList.toggle('noimg', !d);
      },
      track() { const t = A.S.track || {}; metaB.textContent = t.title || '—'; metaI.textContent = t.artist || ''; },
      history: renderHistory,
      rebuild() { lastIdx = null; },
      frame(fc) {
        const src = A.hasSynced() ? fc.idx : A.statusText();
        if (src !== lastIdx) {
          lastIdx = src; line.set(src); fitLyric(); U.enterAnim(curEl, 18, 600);
          const tl = A.timeline(), nx = typeof src === 'number' ? tl[src + 1] : null;
          nextEl.textContent = nx ? (nx.text || '♪') : '';
        }
        line.frame(fc.ms);
        if (fc.beat) ringPulse.x = Math.max(ringPulse.x, fc.beat); ringPulse.to = 0; ringPulse.step(fc.dt);
        rot.style.animationPlayState = A.S.clock.playing ? 'running' : 'paused';
        drawBars(fc); ctl.sync();
        const cp = U.clockParts();
        if (cp.hm !== lastClock) { lastClock = cp.hm; clockB.textContent = cp.hhmm; clockS.textContent = cp.date; }
      },
    };
  },
});
