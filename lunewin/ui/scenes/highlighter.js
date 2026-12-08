/* Sahne 4 - Highlighter Box
   Ekrani dolduran devasa ultra kalin soz blogu (aktif satir + sonraki satir) tamamen hazir soluk siluet;
   soylenen kelimenin arkasinda fosforlu kutu yay fizigiyle (konum + genislik/yukseklik morph) kelimeden kelimeye kayar.
   Kutunun altindaki kelime saf siyaha doner; gecmis kelimeler hafif aydinlik kalir. */
SceneManager.register({
  id: 'highlighter', label: 'Kinetic Highlighter Box', desc: 'Inverted neon kutu · devasa tipografi · yay fiziği',
  create(el, A, U) {
    el.innerHTML = `<div class="hl-bg"></div><div class="hl-wrap"><div class="hl-block"><div class="hl-box"><i></i></div><div class="hl-cur"></div><div class="hl-next"></div></div></div>
      <div class="hl-foot"><b></b><span></span></div>`;
    const q = (s) => el.querySelector(s);
    const wrap = q('.hl-wrap'), block = q('.hl-block'), curEl = q('.hl-cur'), nextEl = q('.hl-next'), boxEl = q('.hl-box');
    const bg = q('.hl-bg'), footB = q('.hl-foot b'), footS = q('.hl-foot span');
    const line = new U.KLine(curEl, { cls: 'hl-w' });
    const K = U.STIFF, Z = U.ZETA;   // v4 studyo yayi 220 / 28
    const box = { x: new U.Spring(0, K, Z), y: new U.Spring(0, K, Z), w: new U.Spring(0, K, Z), h: new U.Spring(0, K, Z), o: new U.Spring(0, 200, 1) };
    let lastIdx = null, lastWord = -3, fs = 80;

    function fit() {
      const st = A.S.settings;
      const W = innerWidth * 0.86, H = innerHeight * 0.66;
      block.style.width = W + 'px';
      fs = U.fitText(block, W, H, 50 * Math.min(1, st.lyric_size || 1), 118 * (st.lyric_size || 1) * Math.max(1, innerWidth / 1600));
    }
    function color() {
      const st = A.S.settings, c = st.highlighter_color;
      if (c === 'yellow') return '#FFE600';
      if (c === 'orange') return '#E4572E';
      const p = A.S.cover && A.S.cover.palette ? A.S.cover.palette.primary : '#FFE600';
      return p;
    }
    function target(i) {
      const sp = line.spans[i]; if (!sp) return null;
      const padX = fs * 0.12, padY = fs * 0.04;
      return { x: sp.offsetLeft - padX, y: sp.offsetTop + fs * 0.08 - padY, w: sp.offsetWidth + padX * 2, h: sp.offsetHeight - fs * 0.16 + padY * 2 };
    }
    return {
      enter() { fit(); lastIdx = null; },
      resize() { fit(); lastWord = -3; },
      settings() { el.classList.toggle('hl-inv', (A.S.settings.highlighter_style || 'inverted') === 'inverted'); el.style.setProperty('--hl', color()); line.set(lastIdx === null ? -1 : lastIdx, true); fit(); lastWord = -3; },
      cover() { el.style.setProperty('--hl', color()); U.swapImage(bg, A.S.cover && A.S.cover.data); },
      track() { const t = A.S.track || {}; footB.textContent = t.title || ''; footS.textContent = t.artist || ''; },
      rebuild() { lastIdx = null; },
      frame(fc) {
        const src = A.hasSynced() ? fc.idx : A.statusText();
        if (src !== lastIdx) {
          lastIdx = src; line.set(src);
          const tl = A.timeline(), nx = typeof src === 'number' ? tl[src + 1] : null;
          nextEl.textContent = nx ? (nx.text || '') : '';
          fit(); U.enterAnim(block, 30, 650); lastWord = -3;
        }
        const wi = line.frame(fc.ms);
        if (wi !== lastWord) {
          lastWord = wi;
          const gap = !!(line.words[Math.max(0, wi)] && line.words[Math.max(0, wi)].gap);   // muzik arasi (• • •): kutu yok
          const t = gap ? null : target(Math.max(0, wi));
          if (t) {
            box.x.to = t.x; box.y.to = t.y; box.w.to = t.w; box.h.to = t.h;
            box.o.to = wi >= 0 ? 1 : 0.0;
            if (box.o.x < 0.05) { box.x.snap(t.x); box.y.snap(t.y); box.w.snap(t.w * 0.4); box.h.snap(t.h); }
          } else box.o.to = 0;
        }
        for (const k in box) box[k].step(fc.dt);
        // kutu konumu translate (compositor), boyut morph'u width/height
        boxEl.style.transform = `translate3d(${box.x.x.toFixed(2)}px, ${box.y.x.toFixed(2)}px, 0)`;
        boxEl.style.width = Math.max(0, box.w.x).toFixed(2) + 'px';
        boxEl.style.height = Math.max(0, box.h.x).toFixed(2) + 'px';
        boxEl.style.opacity = U.clamp(box.o.x, 0, 1).toFixed(3);
        wrap.style.setProperty('--hlp', (line.cur >= 0 ? line.prog[line.cur] || 0 : 0).toFixed(3));
      },
    };
  },
});
