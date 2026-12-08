/* Sahne 6 - Desktop Album Skin & Vinyl
   Her sarkida albüm kapagindan tam ekran canli duvar kagidi (liquid blur / kapak, 1.2 sn gecis),
   ust ortada dev seffaf saat + tarih; ortada donen plak + karaoke sweep ya da Cover Flow + dev sozler;
   solda buzlu cam "Son Calanlar", altta yuzen cam oynatici cubugu (gercek SMTC). */
SceneManager.register({
  id: 'skin', label: 'Desktop Album Skin & Vinyl', desc: 'Canlı duvar kağıdı · dev saat · plak / cover flow',
  create(el, A, U) {
    el.innerHTML = `
      <div class="sk-wall"><div class="sk-wimg"></div><div class="sk-shade"></div></div>
      <div class="sk-clock"><span class="sk-date"></span><b class="sk-time"></b></div>
      <div class="sk-center">
        <div class="sk-vinyl"><div class="sk-disc"><div class="sk-label"></div><i class="sk-hole"></i></div><div class="sk-sheen"></div><div class="sk-arm"><i></i></div></div>
        <div class="sk-flow"></div>
        <div class="sk-lyric"><div class="sk-cur"></div><div class="sk-next"></div></div>
      </div>
      <aside class="sk-recent"><h4>Son Çalanlar</h4><div class="sk-list"></div></aside>
      <div class="sk-bar">
        <div class="sk-bimg"></div>
        <div class="sk-bmeta"><b></b><span></span></div>
        <div class="sk-bprog"><span class="sk-t0">0:00</span><div class="sk-track"><i></i></div><span class="sk-t1">0:00</span></div>
      </div>`;
    const q = (s) => el.querySelector(s);
    const wimg = q('.sk-wimg'), label = q('.sk-label'), disc = q('.sk-disc'), flow = q('.sk-flow');
    const tDate = q('.sk-date'), tTime = q('.sk-time'), cur = q('.sk-cur'), next = q('.sk-next'), lyr = q('.sk-lyric');
    const list = q('.sk-list'), bimg = q('.sk-bimg'), bB = q('.sk-bmeta b'), bS = q('.sk-bmeta span');
    const t0 = q('.sk-t0'), t1 = q('.sk-t1'), fill = q('.sk-track i'), trackEl = q('.sk-track');
    const ctl = U.mediaButtons(q('.sk-bar'), ['prev', 'play_pause', 'next', 'repeat'], 'sk-ctl');
    q('.sk-bar').insertBefore(ctl.el, q('.sk-bprog'));
    const line = new U.KLine(cur, { cls: 'sk-w' });
    let lastIdx = null, lastClock = '', lastSec = -1, mode = 'vinyl';
    trackEl.addEventListener('click', (e) => { const d = A.S.duration; if (d > 0) { const r = trackEl.getBoundingClientRect(); A.cmd('seek', { sec: U.clamp((e.clientX - r.left) / r.width, 0, 1) * d }); } });

    function fit() {
      const st = A.S.settings, sz = st.lyric_size || 1;
      const w = Math.min(innerWidth * 0.62, 1100), h = innerHeight * (mode === 'vinyl' ? 0.16 : 0.24);
      U.fitText(cur, w, h, 24, (mode === 'vinyl' ? 64 : 88) * sz);
    }
    function renderFlow() {
      const c = A.S.cover && A.S.cover.data, hist = (A.S.history || []).slice(0, 3);
      const t = A.S.track || {};
      const card = (src, cls, style) => `<div class="sk-fc ${cls}" style="${style}">${src ? `<img src="${src}" alt="">` : '<span>♪</span>'}</div>`;
      flow.innerHTML = hist.map((h, i) => card(h.cover, 'past', `--i:${i + 1}`)).reverse().join('')
        + card(c, 'now', '--i:0') + `<div class="sk-fmeta"><b>${A.esc(t.title || '')}</b><span>${A.esc([t.artist, t.album].filter(Boolean).join(' — '))}</span></div>`;
    }
    function renderRecent() {
      const t = A.S.track || {}, c = A.S.cover && A.S.cover.data;
      const item = (cov, title, artist, now) => `<div class="sk-ri${now ? ' now' : ''}"><span class="sk-rimg">${cov ? `<img src="${cov}" alt="">` : '♪'}</span><span class="sk-rt"><b>${A.esc(title || '')}</b><i>${now ? 'Şimdi çalıyor' : A.esc(artist || '')}</i></span></div>`;
      list.innerHTML = item(c, t.title, t.artist, true) + (A.S.history || []).slice(0, 5).map((h) => item(h.cover, h.title, h.artist, false)).join('');
    }
    return {
      enter() { lastIdx = null; fit(); },
      resize() { fit(); },
      settings() {
        const st = A.S.settings;
        mode = st.skin_style === 'coverflow' ? 'coverflow' : 'vinyl';
        el.dataset.sk = mode; el.classList.toggle('sk-sharp', st.skin_bg === 'cover');
        line.set(lastIdx === null ? -1 : lastIdx, true); fit(); renderFlow();
      },
      cover() { const d = A.S.cover && A.S.cover.data; U.swapImage(wimg, d); U.swapImage(label, d); U.swapImage(bimg, d); renderFlow(); renderRecent(); },
      track() { const t = A.S.track || {}; bB.textContent = t.title || '—'; bS.textContent = t.artist || ''; t1.textContent = A.fmt(A.S.duration); renderFlow(); renderRecent(); },
      history() { renderFlow(); renderRecent(); },
      rebuild() { lastIdx = null; },
      frame(fc) {
        const src = A.hasSynced() ? fc.idx : A.statusText();
        if (src !== lastIdx) {
          lastIdx = src; line.set(src); fit(); U.enterAnim(lyr, 20, 650);
          const tl = A.timeline(), nx = typeof src === 'number' ? tl[src + 1] : null;
          next.textContent = nx ? (nx.text || '') : '';
        }
        line.frame(fc.ms);
        disc.style.animationPlayState = A.S.clock.playing ? 'running' : 'paused';
        el.classList.toggle('sk-playing', !!A.S.clock.playing);
        fill.style.transform = `scaleX(${(fc.dur > 0 ? U.clamp(fc.pos / fc.dur, 0, 1) : 0).toFixed(5)})`;
        const s = Math.floor(fc.pos); if (s !== lastSec) { lastSec = s; t0.textContent = A.fmt(fc.pos); t1.textContent = A.fmt(fc.dur); }
        const cp = U.clockParts(); if (cp.hm !== lastClock) { lastClock = cp.hm; tTime.textContent = cp.hhmm; tDate.textContent = cp.date; }
        ctl.sync();
      },
    };
  },
});
