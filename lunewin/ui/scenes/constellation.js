/* Sahne 3 - Constellation Starlight (2 alt stil)
   A) Network: satirin kelimeleri carpismasiz organik koordinatlara yildiz dugumu olarak en bastan soluk yerlesir;
      onceki yildizdan siradakine isik cizgisi uzanir, degdigi anda kelimenin ustunden sweep gecer.
   B) Trajectory: kelimeler sinus kavisli noktali yildiz yorungesi boyunca dizilir; parlak isik yorungede akar.
   Arka planda suzulen mikro yildizlar; ust ortada cam rozet, alt ortada yuzen mini oynatici. */
SceneManager.register({
  id: 'constellation', label: 'Constellation Starlight', desc: 'Yıldız ağı · noktalı yörünge',
  create(el, A, U) {
    el.innerHTML = `
      <canvas class="cs-cv"></canvas>
      <div class="cs-layer"></div>
      <div class="cs-box"></div>
      <div class="cs-badge"><i>✦</i>Constellation</div>
      <div class="cs-player"><div class="cs-pimg"></div><div class="cs-pt"><b></b><span></span></div></div>`;
    const q = (s) => el.querySelector(s);
    q('.cs-cv').remove();
    const cv = U.makeCanvas(el, 'cs-cv'); el.insertBefore(cv.cv, el.firstChild);
    const layer = q('.cs-layer'), box = q('.cs-box'), pimg = q('.cs-pimg'), ptB = q('.cs-pt b'), ptS = q('.cs-pt span');
    const ctl = U.mediaButtons(q('.cs-player'), ['prev', 'play_pause', 'next'], 'cs-ctl');
    const bx = { x: new U.Spring(0), y: new U.Spring(0), w: new U.Spring(0), h: new U.Spring(0), o: new U.Spring(0, 160, 1) };

    let stars = [], cur = null, old = null, lastIdx = null, style = 'network';

    function seedStars() {
      const n = Math.round(U.clamp(A.S.settings.constellation_density || 80, 30, 160));
      const rnd = U.mulberry32(7331);
      stars = Array.from({ length: n }, () => ({ x: rnd(), y: rnd(), z: 0.25 + rnd() * 0.75, ph: rnd() * 6.28, sp: 0.4 + rnd() * 1.4 }));
    }
    function hashIdx(src) { let h = 2166136261; const s = String(src) + '|' + (A.S.track ? A.S.track.title : ''); for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

    /* ---------------- yerlesim: network (carpismasiz) ---------------- */
    function placeNetwork(g, rnd) {
      const W = innerWidth, H = innerHeight, n = g.line.spans.length;
      const fs = U.clamp(Math.min(W * 0.026, H * 0.05) * (n > 9 ? 0.8 : 1), 20, 52) * (A.S.settings.lyric_size || 1);
      g.wrap.style.fontSize = fs.toFixed(1) + 'px';
      const placed = [], pad = fs * 0.55;
      const x0 = W * 0.09, x1 = W * 0.91, y0 = H * 0.2, y1 = H * 0.78;
      let py = H * (0.4 + rnd() * 0.2);
      g.line.spans.forEach((sp, i) => {
        const w = sp.offsetWidth, h = sp.offsetHeight;
        const band = (x1 - x0) / n;
        let best = null;
        for (let t = 0; t < 40; t++) {
          const jx = (rnd() - 0.5) * band * (t < 20 ? 0.6 : 1.2);
          const x = U.clamp(x0 + band * (i + 0.5) + jx - w / 2, x0 - band * 0.3, x1 - w);
          const y = U.clamp(py + (rnd() - 0.5) * H * (t < 20 ? 0.32 : 0.6), y0, y1 - h);
          const r = { x, y, w, h };
          const hit = placed.some((o) => !(r.x + r.w + pad < o.x || o.x + o.w + pad < r.x || r.y + r.h + pad < o.y || o.y + o.h + pad < r.y));
          if (!hit) { best = r; break; }
          if (!best) best = r;
        }
        placed.push(best); py = best.y + best.h / 2;
        sp.style.transform = `translate3d(${best.x.toFixed(1)}px, ${best.y.toFixed(1)}px, 0)`;
        g.nodes.push({ x: best.x - fs * 0.38, y: best.y + best.h * 0.52, r: best });
      });
    }

    /* ---------------- yerlesim: trajectory (sinus kavisli yorunge) ---------------- */
    function placeTrajectory(g, rnd) {
      const W = innerWidth, H = innerHeight;
      const pts = [], N = 260;
      const xa = W * 0.06, xb = W * 0.94, ya = H * (0.68 + rnd() * 0.06), yb = H * (0.3 - rnd() * 0.06);
      const amp = H * (0.09 + rnd() * 0.05), ph = rnd() * Math.PI, cyc = 1 + rnd() * 0.6;
      let L = 0;
      for (let i = 0; i <= N; i++) {
        const u = i / N, x = xa + (xb - xa) * u, y = ya + (yb - ya) * u + Math.sin(u * Math.PI * 2 * cyc + ph) * amp;
        if (i) L += Math.hypot(x - pts[i - 1].x, y - pts[i - 1].y);
        pts.push({ x, y, s: L });
      }
      g.path = pts; g.L = L;
      let fs = U.clamp(Math.min(W * 0.022, H * 0.045), 18, 42) * (A.S.settings.lyric_size || 1);
      g.wrap.style.fontSize = fs.toFixed(1) + 'px';
      let widths = g.line.spans.map((s) => s.offsetWidth), gap = fs * 0.95;
      let total = widths.reduce((a, b) => a + b, 0) + gap * Math.max(0, widths.length - 1);
      if (total > L * 0.9) { const k = (L * 0.9) / total; fs *= k; g.wrap.style.fontSize = fs.toFixed(1) + 'px'; widths = g.line.spans.map((s) => s.offsetWidth); gap *= k; total = L * 0.9; }
      let s = (L - total) / 2;
      g.segs = [];
      g.line.spans.forEach((sp, i) => {
        const w = widths[i], a = s, b = s + w, mid = pointAt(g, a + w / 2), ang = U.clamp(mid.ang, -0.42, 0.42);
        sp.style.transform = `translate3d(${mid.x.toFixed(1)}px, ${mid.y.toFixed(1)}px, 0) rotate(${ang.toFixed(3)}rad) translate(${(-w / 2).toFixed(1)}px, ${(-sp.offsetHeight - fs * 0.35).toFixed(1)}px)`;
        g.segs.push({ a, b }); s = b + gap;
      });
    }
    function pointAt(g, s) {
      const P = g.path; let lo = 0, hi = P.length - 1;
      s = U.clamp(s, 0, g.L);
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (P[m].s < s) lo = m; else hi = m; }
      const a = P[lo], b = P[hi], f = (s - a.s) / Math.max(0.001, b.s - a.s);
      return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, ang: Math.atan2(b.y - a.y, b.x - a.x) };
    }

    /* ---------------- Network v3.1: kelime kelime buyuyen, satirlar arasi suren takimyildizi izi ----------------
       Her yeni aktif kelime icin carpismasiz yildiz koordinati; onceki yildizdan ince duz cizgi; aktif kelime yildizinin
       yaninda butun olarak buyuk ve parlak (Whole-Word Focus), eskiler kucuk soluk etiketler; en fazla TRAIL dugum. */
    const TRAIL = 9;
    const net = { nodes: [], key: null, lastIdx: -99, statusEl: null, rnd: U.mulberry32(4242) };
    function netClear() { net.nodes.forEach((n) => n.el.remove()); net.nodes = []; net.key = null; net.lastIdx = -99; if (net.statusEl) { net.statusEl.remove(); net.statusEl = null; } }
    function netLabelSize(text) {
      const probe = document.createElement('span'); probe.className = 'cs-lbl cs-act'; probe.textContent = text; probe.style.visibility = 'hidden';
      layer.appendChild(probe); const r = { w: probe.offsetWidth, h: probe.offsetHeight }; probe.remove(); return r;
    }
    function netPlace(w, h) {
      const W = innerWidth, H = innerHeight, x0 = W * 0.08, x1 = W * 0.92, y0 = H * 0.16, y1 = H * 0.8, pad = 26;
      const prev = net.nodes[net.nodes.length - 1];
      const boxes = net.nodes.filter((n) => !n.dead).map((n) => n.box);
      let best = null, bestScore = -1;
      for (let t = 0; t < 60; t++) {
        let sx, sy;
        if (prev) {
          const ang = net.rnd() * Math.PI * 2, dist = Math.min(W, H) * (0.16 + net.rnd() * 0.2);
          sx = prev.x + Math.cos(ang) * dist * 1.4; sy = prev.y + Math.sin(ang) * dist;
        } else { sx = W * (0.3 + net.rnd() * 0.4); sy = H * (0.35 + net.rnd() * 0.3); }
        sx = U.clamp(sx, x0, x1 - w - 20); sy = U.clamp(sy, y0 + h / 2, y1 - h / 2);
        const box = { x: sx + 14, y: sy - h / 2, w, h };
        let minGap = 1e9;
        for (const o of boxes) {
          const dx = Math.max(o.x - (box.x + box.w), box.x - (o.x + o.w), 0), dy = Math.max(o.y - (box.y + box.h), box.y - (o.y + o.h), 0);
          minGap = Math.min(minGap, Math.hypot(dx, dy) - (dx === 0 && dy === 0 ? 1e6 : 0));
        }
        if (minGap >= pad) { best = { x: sx, y: sy, box }; break; }
        if (minGap > bestScore) { bestScore = minGap; best = { x: sx, y: sy, box }; }
      }
      return best;
    }
    function netAdd(text, key) {
      net.nodes.forEach((n) => { if (n.el.classList.contains('cs-act')) { n.el.classList.remove('cs-act'); n.el.classList.add('cs-old'); } });
      const sz = netLabelSize(text), pos = netPlace(sz.w, sz.h);
      const el = document.createElement('span'); el.className = 'cs-lbl cs-act'; el.textContent = text;
      el.style.left = (pos.x + 14).toFixed(1) + 'px'; el.style.top = pos.y.toFixed(1) + 'px';   // scale konumu bozmasin
      layer.appendChild(el);
      net.nodes.push({ x: pos.x, y: pos.y, box: pos.box, el, born: performance.now(), key, grow: 0 });
      const alive = net.nodes.filter((n) => !n.dead);
      if (alive.length > TRAIL) { const o = alive[0]; o.dead = true; o.deadAt = performance.now(); o.el.classList.add('cs-gone'); }
    }
    function netFrame(fc) {
      if (!A.hasSynced()) {
        const st = A.statusText();
        if (net.key !== 's:' + st) { netClear(); net.key = 's:' + st; const e = document.createElement('div'); e.className = 'cs-status'; e.textContent = st; layer.appendChild(e); net.statusEl = e; }
        return;
      }
      if (net.statusEl) { net.statusEl.remove(); net.statusEl = null; net.key = null; }
      const idx = fc.idx;
      if (idx < net.lastIdx) netClear();                       // geri sarma: iz sifirlanir
      net.lastIdx = idx;
      if (idx < 0) return;
      const ws = Karaoke.words(idx, { style: 'sweep' });
      let ci = -1; for (let i = 0; i < ws.length; i++) { if (ws[i].t <= fc.ms) ci = i; else break; }
      if (ci < 0 || ws[ci].gap) return;
      const key = idx + ':' + ci;
      if (key !== net.key) { net.key = key; netAdd(ws[ci].text, key); }
    }
    function netDraw(c, fc) {
      const now = performance.now();
      net.nodes = net.nodes.filter((n) => { if (n.dead && now - n.deadAt > 700) { n.el.remove(); return false; } return true; });
      const p = U.neon(fc.col.p), alive = net.nodes;
      for (const n of alive) n.grow = Math.min(1, n.grow + fc.dt / 0.14);   // 140 ms cizgi buyumesi
      for (let i = 1; i < alive.length; i++) {
        const a = alive[i - 1], b = alive[i], last = i === alive.length - 1;
        const fade = (a.dead || b.dead) ? 0.08 : 1;
        const x = a.x + (b.x - a.x) * b.grow, y = a.y + (b.y - a.y) * b.grow;
        c.lineWidth = last ? 1.6 : 1;
        c.shadowBlur = last ? 14 : 0; c.shadowColor = U.rgb(p, 0.9);
        c.strokeStyle = last ? U.rgb(U.mix(p, [255, 255, 255], 0.45), 0.95 * fade) : `rgba(255,255,255,${(0.22 * fade).toFixed(3)})`;
        if (net.dotted) {
          // v2 alt mod: kavisli noktali yol (kismi kuadratik Bezier = cizgi buyumesi)
          const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy) || 1, bend = (i % 2 ? 1 : -1) * Math.min(90, L * 0.28);
          const qx = (a.x + b.x) / 2 - dy / L * bend, qy = (a.y + b.y) / 2 + dx / L * bend, t = b.grow, u = 1 - t;
          const ex = u * u * a.x + 2 * u * t * qx + t * t * b.x, ey = u * u * a.y + 2 * u * t * qy + t * t * b.y;
          c.setLineDash([0.1, last ? 7 : 9]); c.lineCap = 'round'; c.lineWidth = last ? 2.6 : 1.8;
          c.beginPath(); c.moveTo(a.x, a.y); c.quadraticCurveTo(a.x + (qx - a.x) * t, a.y + (qy - a.y) * t, ex, ey); c.stroke();
          c.setLineDash([]);
        } else { c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(x, y); c.stroke(); }
      }
      for (let i = 0; i < alive.length; i++) {
        const n = alive[i], act = i === alive.length - 1 && !n.dead;
        c.shadowBlur = act ? 22 : 0; c.shadowColor = U.rgb(p, 1);
        c.fillStyle = act ? '#fff' : `rgba(255,255,255,${n.dead ? 0.1 : 0.5})`;
        c.beginPath(); c.arc(n.x, n.y, act ? 4 + fc.pulse * 1.8 : 2, 0, 6.2832); c.fill();
      }
      c.shadowBlur = 0;
    }

    function build(src) {
      if (cur) { old = cur; old.wrap.classList.add('out'); old.fade = 1; const w = old.wrap; setTimeout(() => w.remove(), 900); }
      const wrap = document.createElement('div'); wrap.className = 'cs-words cs-' + style; layer.appendChild(wrap);
      const g = { wrap, line: new U.KLine(wrap, { cls: 'cs-w' }), nodes: [], fade: 1, src };
      g.line.set(src, true);
      const rnd = U.mulberry32(hashIdx(src));
      if (style === 'trajectory') placeTrajectory(g, rnd); else placeNetwork(g, rnd);
      requestAnimationFrame(() => wrap.classList.add('in'));
      cur = g;
    }

    function drawStars(c, fc) {
      const W = cv.w, H = cv.h, pulse = fc.pulse;
      for (const s of stars) {
        s.x += fc.dt * 0.004 * s.z; s.y -= fc.dt * 0.0015 * s.z;
        if (s.x > 1) s.x -= 1; if (s.y < 0) s.y += 1;
        const tw = 0.5 + 0.5 * Math.sin(fc.t / 1000 * s.sp + s.ph);
        c.globalAlpha = (0.18 + 0.55 * tw) * s.z * (0.85 + pulse * 0.3);
        c.beginPath(); c.arc(s.x * W, s.y * H, 0.5 + s.z * 1.1, 0, 6.2832); c.fill();
      }
      c.globalAlpha = 1;
    }
    function drawNetwork(c, g, fc, alpha) {
      const ws = g.line.words, n = g.nodes.length, p = U.neon(fc.col.p);
      for (let i = 1; i < n; i++) {
        const a = g.nodes[i - 1], b = g.nodes[i], t = ws[i].t, lead = U.clamp((t - ws[i - 1].t) * 0.6, 160, 650);
        const f = U.clamp((fc.ms - (t - lead)) / lead, 0, 1); if (f <= 0) continue;
        const x = a.x + (b.x - a.x) * f, y = a.y + (b.y - a.y) * f;
        c.strokeStyle = `rgba(255,255,255,${(0.55 * alpha).toFixed(3)})`; c.lineWidth = 1.1;
        c.shadowBlur = 8; c.shadowColor = U.rgb(p, 0.9);
        c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(x, y); c.stroke();
        if (f < 1) { c.fillStyle = '#fff'; c.shadowBlur = 16; c.beginPath(); c.arc(x, y, 2.6, 0, 6.2832); c.fill(); }
      }
      for (let i = 0; i < n; i++) {
        const nd = g.nodes[i], lit = fc.ms >= ws[i].t;
        c.shadowBlur = lit ? 18 : 0; c.shadowColor = U.rgb(p, 1);
        c.fillStyle = lit ? `rgba(255,255,255,${alpha})` : `rgba(255,255,255,${(0.35 * alpha).toFixed(3)})`;
        c.beginPath(); c.arc(nd.x, nd.y, lit ? 3.2 + fc.pulse * 1.4 : 1.8, 0, 6.2832); c.fill();
      }
      c.shadowBlur = 0;
    }
    function headS(g, fc) {
      const ws = g.line.words, segs = g.segs, ms = fc.ms;
      let ci = -1; for (let i = 0; i < ws.length; i++) { if (ws[i].t <= ms) ci = i; else break; }
      if (ci < 0) return segs[0] ? segs[0].a - 40 * (1 - U.clamp((ms - (ws[0].t - 900)) / 900, 0, 1)) : 0;
      const w = ws[ci], p = U.clamp((ms - w.t) / Math.max(60, w.e - w.t), 0, 1);
      if (p < 1 || !segs[ci + 1]) return segs[ci].a + (segs[ci].b - segs[ci].a) * p;
      const nt = ws[ci + 1].t, f = U.clamp((ms - w.e) / Math.max(60, nt - w.e), 0, 1);
      return segs[ci].b + (segs[ci + 1].a - segs[ci].b) * f;
    }
    function drawTrajectory(c, g, fc, alpha) {
      if (!g.path) return;
      const p = U.neon(fc.col.p), sh = headS(g, fc);
      for (let s = 0; s < g.L; s += 11) {
        const pt = pointAt(g, s), passed = s <= sh;
        c.fillStyle = passed ? `rgba(255,255,255,${(0.75 * alpha).toFixed(3)})` : `rgba(255,255,255,${(0.16 * alpha).toFixed(3)})`;
        c.beginPath(); c.arc(pt.x, pt.y, passed ? 1.5 : 1.1, 0, 6.2832); c.fill();
      }
      c.shadowColor = U.rgb(p, 1);
      for (let k = 0; k < 14; k++) {                           // kuyruklu yildiz izi
        const s = sh - k * 9; if (s < 0) break;
        const pt = pointAt(g, s); c.shadowBlur = k ? 6 : 22;
        c.fillStyle = k ? U.rgb(U.mix(p, [255, 255, 255], 0.4), ((1 - k / 14) * 0.7 * alpha).toFixed(3)) : `rgba(255,255,255,${alpha})`;
        c.beginPath(); c.arc(pt.x, pt.y, k ? 2.6 * (1 - k / 14) + 0.6 : 4 + fc.pulse * 2, 0, 6.2832); c.fill();
      }
      c.shadowBlur = 0;
    }
    function updateBox(fc) {
      const on = style === 'network' && !!A.S.settings.constellation_box && cur;
      let target = null;
      if (on) { const ci = cur.line.cur; if (ci >= 0 && ci < cur.nodes.length) target = cur.nodes[ci].r; }
      if (target) { bx.x.to = target.x - 10; bx.y.to = target.y - 4; bx.w.to = target.w + 20; bx.h.to = target.h + 8; bx.o.to = 1; if (bx.o.x < 0.02) { bx.x.snap(bx.x.to); bx.y.snap(bx.y.to); bx.w.snap(bx.w.to); bx.h.snap(bx.h.to); } }
      else bx.o.to = 0;
      for (const k in bx) bx[k].step(fc.dt);
      box.style.opacity = bx.o.x.toFixed(3);
      box.style.transform = `translate3d(${bx.x.x.toFixed(1)}px, ${bx.y.x.toFixed(1)}px, 0)`;
      box.style.width = Math.max(0, bx.w.x).toFixed(1) + 'px'; box.style.height = Math.max(0, bx.h.x).toFixed(1) + 'px';
    }

    return {
      enter() { cv.fit(); seedStars(); lastIdx = null; },
      resize() { cv.fit(); lastIdx = null; netClear(); },
      settings() {
        const st = A.S.settings, ns = st.constellation_style === 'trajectory' ? 'trajectory' : 'network';
        net.dotted = st.constellation_style === 'dotted';
        el.classList.toggle('cs-night', st.constellation_bg === 'night');
        el.classList.toggle('cs-traj', ns === 'trajectory');
        if (ns !== style) { style = ns; lastIdx = null; netClear(); if (cur) { cur.wrap.remove(); cur = null; } old = null; }
        net.focus = st.focus_scenes !== false;
        el.classList.toggle('cs-nofocus', !net.focus);
        el.classList.toggle('cs-boxon', !!st.constellation_box);
        if (stars.length !== Math.round(U.clamp(st.constellation_density || 80, 30, 160))) seedStars();
        lastIdx = null;
      },
      cover() { U.swapImage(pimg, A.S.cover && A.S.cover.data); },
      rebuild() { lastIdx = null; netClear(); },
      track() { const t = A.S.track || {}; ptB.textContent = t.title || '—'; ptS.textContent = t.artist || ''; netClear(); },
      leave() { if (cur) { cur.wrap.remove(); cur = null; } old = null; netClear(); },
      frame(fc) {
        const c = cv.ctx; c.clearRect(0, 0, cv.w, cv.h); c.fillStyle = '#fff';
        drawStars(c, fc);
        if (style === 'network') { netFrame(fc); netDraw(c, fc); ctl.sync(); return; }
        const src = A.hasSynced() ? fc.idx : A.statusText();
        if (src !== lastIdx) { lastIdx = src; build(src); }
        cur.line.frame(fc.ms);
        if (old) { old.fade -= fc.dt * 1.6; if (old.fade <= 0) old = null; else drawTrajectory(c, old, fc, old.fade * 0.6); }
        drawTrajectory(c, cur, fc, 1);
        updateBox(fc); ctl.sync();
      },
    };
  },
});
