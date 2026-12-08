/* LuneWin v4.0 - Kawarp akiskan arka plan (sifir bagimlilik, WebGL2).
   Album kapagi -> Simplex Noise domain warping (dusuk cozunurluklu FBO) -> N gecis Kawase blur (ping-pong)
   -> ekrana bilesim (karartma + vinyet + kick nabzi + dithering, bantlanma yok).
   Profiller: 144Hz {passes 5, scale .75} / 240Hz {3, .60} / Kalite {8, 1.0}. Dinamik cozunurluk: kare suresi
   uzun kalirsa olcek dusurulur, rahatlayinca geri cikar. Pasifken (gizli pencere, Game Mode, CSS motoru) hic cizmez. */
(() => {
'use strict';

const PROFILES = { 144: { passes: 5, scale: 0.75 }, 240: { passes: 3, scale: 0.60 }, quality: { passes: 8, scale: 1.0 } };
const BLUR_DIV = 4;          // blur tamponu = tuval / 4 (zaten bulanik: ucuz ve puruzsuz)

const VS = `#version 300 es
in vec2 p; out vec2 uv;
void main(){ uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;

// Ashima simplex noise 3D (MIT)
const NOISE = `
vec3 mod289(vec3 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 mod289(vec4 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 permute(vec4 x){return mod289(((x*34.0)+1.0)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-0.85373472095314*r;}
float snoise(vec3 v){
  const vec2 C=vec2(1.0/6.0,1.0/3.0); const vec4 D=vec4(0.0,0.5,1.0,2.0);
  vec3 i=floor(v+dot(v,C.yyy)); vec3 x0=v-i+dot(i,C.xxx);
  vec3 g=step(x0.yzx,x0.xyz); vec3 l=1.0-g; vec3 i1=min(g.xyz,l.zxy); vec3 i2=max(g.xyz,l.zxy);
  vec3 x1=x0-i1+C.xxx; vec3 x2=x0-i2+C.yyy; vec3 x3=x0-D.yyy;
  i=mod289(i);
  vec4 p=permute(permute(permute(i.z+vec4(0.0,i1.z,i2.z,1.0))+i.y+vec4(0.0,i1.y,i2.y,1.0))+i.x+vec4(0.0,i1.x,i2.x,1.0));
  float n_=0.142857142857; vec3 ns=n_*D.wyz-D.xzx;
  vec4 j=p-49.0*floor(p*ns.z*ns.z); vec4 x_=floor(j*ns.z); vec4 y_=floor(j-7.0*x_);
  vec4 x=x_*ns.x+ns.yyyy; vec4 y=y_*ns.x+ns.yyyy; vec4 h=1.0-abs(x)-abs(y);
  vec4 b0=vec4(x.xy,y.xy); vec4 b1=vec4(x.zw,y.zw);
  vec4 s0=floor(b0)*2.0+1.0; vec4 s1=floor(b1)*2.0+1.0; vec4 sh=-step(h,vec4(0.0));
  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy; vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
  vec3 p0=vec3(a0.xy,h.x); vec3 p1=vec3(a0.zw,h.y); vec3 p2=vec3(a1.xy,h.z); vec3 p3=vec3(a1.zw,h.w);
  vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
  p0*=norm.x;p1*=norm.y;p2*=norm.z;p3*=norm.w;
  vec4 m=max(0.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.0); m=m*m;
  return 42.0*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
}`;

const FS_WARP = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D uA, uB; uniform float uMix, uTime, uAmb, uKick, uHas, uAspect;
uniform vec3 uC0, uC1, uC2;
${NOISE}
vec3 sampleCover(sampler2D t, vec2 q){ return texture(t, q).rgb; }
void main(){
  vec2 p = (uv - 0.5) * vec2(uAspect, 1.0);
  float t = uTime * (0.045 + 0.03 * uAmb);
  // iki katmanli domain warping (Inigo Quilez): q -> r -> son koordinat
  vec2 q = vec2(snoise(vec3(p * 1.25, t)), snoise(vec3(p * 1.25 + 5.2, t)));
  vec2 r = vec2(snoise(vec3(p * 1.25 + 3.6 * q + vec2(1.7, 9.2), t * 1.3)), snoise(vec3(p * 1.25 + 3.6 * q + vec2(8.3, 2.8), t * 1.3)));
  float ang = uTime * 0.02;
  mat2 R = mat2(cos(ang), -sin(ang), sin(ang), cos(ang));
  vec2 w = R * (p * (0.78 - 0.04 * uKick)) + (0.30 + 0.12 * uAmb) * r;
  vec2 cuv = w / vec2(uAspect, 1.0) + 0.5;
  cuv = abs(mod(cuv + 1.0, 2.0) - 1.0);          // aynali sarma: dikis yok
  vec3 col;
  if (uHas > 0.5) col = mix(sampleCover(uA, cuv), sampleCover(uB, cuv), uMix);
  else {
    float n = snoise(vec3(w * 1.4, t * 0.8)) * 0.5 + 0.5;
    float m = snoise(vec3(w * 0.9 + 4.0, t)) * 0.5 + 0.5;
    col = mix(mix(uC2, uC0, n), uC1, m * 0.6);
  }
  // doygunluk artisi
  float l = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(vec3(l), col, 1.45);
  o = vec4(col, 1.0);
}`;

const FS_KAWASE = `#version 300 es
precision mediump float;
in vec2 uv; out vec4 o;
uniform sampler2D uT; uniform vec2 uTexel; uniform float uOff;
void main(){
  vec2 d = uTexel * (uOff + 0.5);
  o = 0.25 * (texture(uT, uv + vec2( d.x,  d.y)) + texture(uT, uv + vec2(-d.x,  d.y)) +
              texture(uT, uv + vec2( d.x, -d.y)) + texture(uT, uv + vec2(-d.x, -d.y)));
}`;

const FS_OUT = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D uT; uniform float uKick, uDim; uniform vec2 uRes;
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
void main(){
  vec3 c = texture(uT, uv).rgb;
  c *= uDim * (1.0 + 0.10 * uKick);
  vec2 v = uv - 0.5; c *= 1.0 - dot(v, v) * 0.9;          // vinyet
  c += (hash(gl_FragCoord.xy) - 0.5) / 255.0;            // dithering: 8-bit bantlanmayi kir
  o = vec4(c, 1.0);
}`;

function compile(gl, type, src) {
  const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
  return s;
}
function program(gl, fs) {
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, VS)); gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
  gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i); u[a.name] = gl.getUniformLocation(p, a.name); }
  return { p, u };
}
function hexRgb(h) { const m = /^#?([0-9a-f]{6})$/i.exec(h || ''); if (!m) return [0.1, 0.1, 0.12]; const v = parseInt(m[1], 16); return [(v >> 16 & 255) / 255, (v >> 8 & 255) / 255, (v & 255) / 255]; }

const K = {
  ok: false, active: false, canvas: null, gl: null, profile: PROFILES[144], scale: 0.75, dynScale: 1,
  texA: null, texB: null, mix: 1, hasTex: 0, pal: [[0.3, 0.2, 0.5], [0.8, 0.3, 0.4], [0.05, 0.05, 0.08]],
  fbo: [], w: 0, h: 0, bw: 0, bh: 0, slowT: 0, fastT: 0, frames: 0, err: null,

  init(parent) {
    try {
      const c = document.createElement('canvas'); c.id = 'gl-bg'; c.setAttribute('aria-hidden', 'true');
      const gl = c.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false, powerPreference: 'low-power', preserveDrawingBuffer: false });
      if (!gl) throw new Error('WebGL2 yok');
      parent.insertBefore(c, parent.querySelector('#bg-tint'));
      this.canvas = c; this.gl = gl;
      const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      // shader'lar BIR KEZ derlenir
      this.pw = program(gl, FS_WARP); this.pk = program(gl, FS_KAWASE); this.po = program(gl, FS_OUT);
      this.texA = this.blankTex(); this.texB = this.blankTex();
      c.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.ok = false; this.err = 'context lost'; });
      this.ok = true;
    } catch (e) { this.ok = false; this.err = String(e && e.message || e); console.warn('kawarp devre disi:', this.err); }
    return this.ok;
  },
  blankTex() {
    const gl = this.gl, t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([20, 20, 26, 255]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  },
  setProfile(name) { this.profile = PROFILES[name] || PROFILES[144]; this.dynScale = 1; this.resize(true); },
  setPalette(p) { if (p) this.pal = [hexRgb(p.primary), hexRgb(p.secondary), hexRgb(p.deep)]; },
  setImage(src) {
    if (!this.ok) return;
    if (!src) { this.hasTex = 0; return; }
    const img = new Image();
    img.onload = () => {
      const gl = this.gl; if (!gl) return;
      // eski B -> A (gecis kaynagi), yeni kapak B'ye; uMix 0 -> 1
      const old = this.texA; this.texA = this.texB; this.texB = old;
      gl.bindTexture(gl.TEXTURE_2D, this.texB);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      this.mix = this.hasTex ? 0 : 1; this.hasTex = 1;
    };
    img.src = src;
  },
  makeTarget(w, h) {
    const gl = this.gl, t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    return { t, f };
  },
  resize(force) {
    if (!this.ok) return;
    const s = this.profile.scale * this.dynScale;
    const w = Math.max(64, Math.round(innerWidth * s)), h = Math.max(64, Math.round(innerHeight * s));
    if (!force && w === this.w && h === this.h) return;
    const gl = this.gl;
    this.w = w; this.h = h; this.canvas.width = w; this.canvas.height = h;
    this.bw = Math.max(16, Math.round(w / BLUR_DIV)); this.bh = Math.max(16, Math.round(h / BLUR_DIV));
    this.fbo.forEach((x) => { gl.deleteTexture(x.t); gl.deleteFramebuffer(x.f); });
    this.fbo = [this.makeTarget(this.bw, this.bh), this.makeTarget(this.bw, this.bh)];
  },
  setActive(on) {
    on = !!on && this.ok;
    if (on === this.active) return;
    this.active = on;
    if (this.canvas) this.canvas.classList.toggle('on', on);
    if (on) this.resize(false);
  },
  /* main loop'tan: yalnizca aktifken ve Game Mode kapaliyken cagrilir */
  frame(t, dt, dsp) {
    if (!this.active || !this.ok || document.hidden) return;
    const gl = this.gl;
    this.resize(false);
    this.adapt(dt);
    this.mix = Math.min(1, this.mix + dt / 1.2);
    const amb = dsp ? dsp.a || 0 : 0, kick = dsp ? dsp.k || 0 : 0;
    // 1) warp -> fbo0
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo[0].f); gl.viewport(0, 0, this.bw, this.bh);
    let P = this.pw; gl.useProgram(P.p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.texA); gl.uniform1i(P.u.uA, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.texB); gl.uniform1i(P.u.uB, 1);
    gl.uniform1f(P.u.uMix, this.mix); gl.uniform1f(P.u.uTime, t / 1000); gl.uniform1f(P.u.uAmb, amb); gl.uniform1f(P.u.uKick, kick);
    gl.uniform1f(P.u.uHas, this.hasTex); gl.uniform1f(P.u.uAspect, innerWidth / Math.max(1, innerHeight));
    gl.uniform3fv(P.u.uC0, this.pal[0]); gl.uniform3fv(P.u.uC1, this.pal[1]); gl.uniform3fv(P.u.uC2, this.pal[2]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    // 2) Kawase ping-pong
    P = this.pk; gl.useProgram(P.p); gl.uniform1i(P.u.uT, 0); gl.uniform2f(P.u.uTexel, 1 / this.bw, 1 / this.bh);
    gl.activeTexture(gl.TEXTURE0);
    let src = 0;
    for (let i = 0; i < this.profile.passes; i++) {
      const dst = 1 - src;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo[dst].f);
      gl.bindTexture(gl.TEXTURE_2D, this.fbo[src].t);
      gl.uniform1f(P.u.uOff, i);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      src = dst;
    }
    // 3) ekrana bilesim
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, this.w, this.h);
    P = this.po; gl.useProgram(P.p);
    gl.bindTexture(gl.TEXTURE_2D, this.fbo[src].t); gl.uniform1i(P.u.uT, 0);
    gl.uniform1f(P.u.uKick, kick); gl.uniform1f(P.u.uDim, 0.78); gl.uniform2f(P.u.uRes, this.w, this.h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.frames++;
  },
  /* dinamik cozunurluk: 2 sn boyunca >20 ms kare -> olcek x0.85 (min .35); 6 sn <9 ms -> geri buyut */
  adapt(dt) {
    if (dt > 0.02) { this.slowT += dt; this.fastT = 0; } else if (dt < 0.009) { this.fastT += dt; this.slowT = Math.max(0, this.slowT - dt); }
    if (this.slowT > 2 && this.dynScale > 0.35) { this.dynScale = Math.max(0.35, this.dynScale * 0.85); this.slowT = 0; this.resize(true); }
    if (this.fastT > 6 && this.dynScale < 1) { this.dynScale = Math.min(1, this.dynScale / 0.85); this.fastT = 0; this.resize(true); }
  },
  debug() { return { ok: this.ok, active: this.active, err: this.err, w: this.w, h: this.h, passes: this.profile.passes, dyn: +this.dynScale.toFixed(2), frames: this.frames }; },
};
window.Kawarp = K;
})();
