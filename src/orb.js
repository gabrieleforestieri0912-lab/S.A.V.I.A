/**
 * S.A.V.I.A — Nucleo olografico
 *
 * Sfera di filamenti dorati su gusci concentrici: orbite, fasci paralleli,
 * tracce "a circuito", nodi, anelli esterni e un nucleo a vortice.
 * Bagliore (bloom) fatto a mano con render target: nessuna dipendenza oltre
 * a three.min.js.
 *
 * Reagisce a:
 *   - stato della conversazione  → window.saviaOrbSet(mode)
 *   - microfono (LocalSTT.level) e voce di SAVIA (SaviaTTS.level)
 *   - impulsi                    → window.saviaOrbPulse(v)
 *
 * Clic sulla sfera = parla subito. Senza WebGL resta il reattore SVG.
 */
(function () {
  'use strict';

  const MODES = {
    idle:    { energy: 0.10, spin: 0.30, flow: 0.35 },
    listen:  { energy: 0.24, spin: 0.45, flow: 0.55 },
    heard:   { energy: 0.60, spin: 0.90, flow: 1.10 },
    capture: { energy: 0.50, spin: 0.65, flow: 0.90 },
    think:   { energy: 0.62, spin: 1.90, flow: 1.80 },
    speak:   { energy: 0.66, spin: 0.75, flow: 1.10 }
  };

  let modeName = 'idle';
  let target = MODES.idle;
  let pulse = 0;
  let level = 0;

  window.saviaOrbSet = function (mode) {
    const next = MODES[mode] ? mode : 'idle';
    if (next !== modeName && (next === 'heard' || next === 'think')) pulse = Math.min(1, pulse + 0.8);
    modeName = next;
    target = MODES[next];
  };
  window.saviaOrbPulse = function (v) {
    pulse = Math.min(1, pulse + (typeof v === 'number' ? v : 0.6));
  };
  window.saviaOrb = { mode: () => modeName, level: () => level };

  const canvas = document.getElementById('savia-orb');
  const wrap = document.getElementById('savia-orb-wrap');
  const fallback = document.getElementById('reactor-fallback');

  function showFallback() {
    if (fallback) fallback.style.display = '';
    if (canvas) canvas.style.display = 'none';
    document.body.classList.add('orb-fallback');
  }

  if (!canvas || !wrap) return;

  // PRNG con seme fisso: la sfera è identica a ogni avvio
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function startOrb() {
    const T = window.THREE;
    const rnd = mulberry32(20260511);
    const rr = (a, b) => a + rnd() * (b - a);
    const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let renderer;
    try {
      renderer = new T.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance' });
    } catch (e) { showFallback(); return; }
    renderer.setPixelRatio(1);
    renderer.setClearColor(0x000000, 1);

    const scene = new T.Scene();
    const CAM_Z = 6;
    const camera = new T.PerspectiveCamera(32, 1, 0.1, 50);
    camera.position.set(0, 0, CAM_Z);

    const world = new T.Group();
    scene.add(world);

    // ── Uniform condivise ──────────────────────────────────────────────
    const U = {
      uTime: { value: 0 },
      uEnergy: { value: 0.1 },
      uLevel: { value: 0 },
      uFlow: { value: 0.35 },
      uWave: { value: -1 },        // raggio dell'onda d'urto (−1 = spenta)
      uWaveAmp: { value: 0 },
      uCenterZ: { value: -CAM_Z },
      uRadius: { value: 1 },
      uPx: { value: 1 },
      uDeep: { value: new T.Color('#c2410c') },
      uAmber: { value: new T.Color('#ff8a12') },
      uGold: { value: new T.Color('#ffc552') },
      uHot: { value: new T.Color('#fff1c9') }
    };

    const COMMON_VERT = [
      'uniform float uTime; uniform float uEnergy; uniform float uLevel;',
      'uniform float uCenterZ; uniform float uRadius;',
      'varying float vRad; varying float vFront;',
      'vec4 orbProject(vec3 p, float seed) {',
      '  float r = length(p);',
      '  vRad = r;',
      '  float wob = sin(uTime * 1.9 + seed * 37.0 + r * 5.0);',
      '  p *= 1.0 + uLevel * 0.07 * wob * (0.35 + r) + uEnergy * 0.012 * sin(uTime * 0.9 + r * 8.0);',
      '  vec4 mv = modelViewMatrix * vec4(p, 1.0);',
      '  vFront = clamp((mv.z - uCenterZ) / (uRadius * 1.15) * 0.5 + 0.5, 0.0, 1.0);',
      '  return mv;',
      '}'
    ].join('\n');

    const lineMaterial = new T.ShaderMaterial({
      uniforms: U,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: T.AdditiveBlending,
      vertexShader: [
        'attribute float aT; attribute float aSeed; attribute float aBright;',
        'varying float vT; varying float vSeed; varying float vBright;',
        COMMON_VERT,
        'void main() {',
        '  vT = aT; vSeed = aSeed; vBright = aBright;',
        '  gl_Position = projectionMatrix * orbProject(position, aSeed);',
        '}'
      ].join('\n'),
      fragmentShader: [
        'uniform float uTime; uniform float uEnergy; uniform float uLevel; uniform float uFlow;',
        'uniform float uWave; uniform float uWaveAmp;',
        'uniform vec3 uDeep; uniform vec3 uAmber; uniform vec3 uGold; uniform vec3 uHot;',
        'varying float vT; varying float vSeed; varying float vBright; varying float vRad; varying float vFront;',
        'void main() {',
        // impulso che corre lungo il filamento, con scia
        '  float speed = 0.05 + 0.2 * fract(vSeed * 7.31);',
        '  float head = fract(uTime * uFlow * speed + vSeed * 3.7);',
        '  float behind = fract(head - vT);',
        '  float comet = exp(-behind * 11.0) * step(0.2, fract(vSeed * 13.7 + 0.1));',
        '  float flick = 0.82 + 0.18 * sin(uTime * 2.6 + vSeed * 90.0);',
        '  float base = vBright * (0.24 + 0.34 * uEnergy) * flick;',
        '  float wave = uWaveAmp * exp(-pow((vRad - uWave) * 7.0, 2.0));',
        '  float glow = base + comet * vBright * (0.55 + 0.6 * uEnergy + 1.4 * uLevel) + wave * 0.9;',
        '  vec3 col = mix(uGold, uAmber, smoothstep(0.25, 0.8, vRad));',
        '  col = mix(col, uDeep, smoothstep(0.85, 1.25, vRad) * 0.75);',
        '  col = mix(col, uHot, clamp(comet * 0.75 + wave * 0.5, 0.0, 1.0));',
        '  float depth = mix(0.16, 1.0, vFront * vFront);',
        '  gl_FragColor = vec4(col * glow * depth, 1.0);',
        '}'
      ].join('\n')
    });

    const pointMaterial = new T.ShaderMaterial({
      uniforms: U,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: T.AdditiveBlending,
      vertexShader: [
        'attribute float aSeed; attribute float aSize;',
        'uniform float uPx;',
        'varying float vSeed;',
        COMMON_VERT,
        'void main() {',
        '  vSeed = aSeed;',
        '  vec4 mv = orbProject(position, aSeed);',
        '  gl_Position = projectionMatrix * mv;',
        '  float tw = 0.65 + 0.35 * sin(uTime * (1.5 + aSeed * 3.0) + aSeed * 50.0);',
        '  gl_PointSize = aSize * tw * (1.0 + uEnergy * 0.5 + uLevel * 0.9) * uPx * (6.0 / -mv.z);',
        '}'
      ].join('\n'),
      fragmentShader: [
        'uniform float uEnergy; uniform float uLevel; uniform float uWave; uniform float uWaveAmp;',
        'uniform vec3 uAmber; uniform vec3 uGold; uniform vec3 uHot;',
        'varying float vSeed; varying float vRad; varying float vFront;',
        'void main() {',
        '  float d = length(gl_PointCoord - vec2(0.5));',
        '  if (d > 0.5) discard;',
        '  float a = smoothstep(0.5, 0.0, d);',
        '  float wave = uWaveAmp * exp(-pow((vRad - uWave) * 7.0, 2.0));',
        '  vec3 col = mix(uGold, uAmber, smoothstep(0.3, 1.0, vRad));',
        '  col = mix(col, uHot, 0.35 + 0.4 * fract(vSeed * 5.3));',
        '  float depth = mix(0.2, 1.0, vFront * vFront);',
        '  gl_FragColor = vec4(col * a * a * (0.55 + 0.5 * uEnergy + 0.8 * uLevel + wave) * depth, 1.0);',
        '}'
      ].join('\n')
    });

    // ── Costruttori di geometria ───────────────────────────────────────
    function LineSet() { this.pos = []; this.t = []; this.seed = []; this.bright = []; }
    LineSet.prototype.polyline = function (pts, seed, bright) {
      const n = pts.length;
      for (let i = 0; i < n - 1; i++) {
        const a = pts[i], b = pts[i + 1];
        this.pos.push(a[0], a[1], a[2], b[0], b[1], b[2]);
        this.t.push(i / (n - 1), (i + 1) / (n - 1));
        this.seed.push(seed, seed);
        this.bright.push(bright, bright);
      }
    };
    LineSet.prototype.build = function () {
      const g = new T.BufferGeometry();
      g.setAttribute('position', new T.BufferAttribute(new Float32Array(this.pos), 3));
      g.setAttribute('aT', new T.BufferAttribute(new Float32Array(this.t), 1));
      g.setAttribute('aSeed', new T.BufferAttribute(new Float32Array(this.seed), 1));
      g.setAttribute('aBright', new T.BufferAttribute(new Float32Array(this.bright), 1));
      const mesh = new T.LineSegments(g, lineMaterial);
      mesh.frustumCulled = false;
      return mesh;
    };

    function PointSet() { this.pos = []; this.seed = []; this.size = []; }
    PointSet.prototype.add = function (p, size) {
      this.pos.push(p[0], p[1], p[2]); this.seed.push(rnd()); this.size.push(size);
    };
    PointSet.prototype.build = function () {
      const g = new T.BufferGeometry();
      g.setAttribute('position', new T.BufferAttribute(new Float32Array(this.pos), 3));
      g.setAttribute('aSeed', new T.BufferAttribute(new Float32Array(this.seed), 1));
      g.setAttribute('aSize', new T.BufferAttribute(new Float32Array(this.size), 1));
      const pts = new T.Points(g, pointMaterial);
      pts.frustumCulled = false;
      return pts;
    };

    function randomAxis() {
      const y = rr(-1, 1), a = rr(0, Math.PI * 2), s = Math.sqrt(1 - y * y);
      return [Math.cos(a) * s, y, Math.sin(a) * s];
    }
    function basis(n) {
      const h = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
      let u = [n[1] * h[2] - n[2] * h[1], n[2] * h[0] - n[0] * h[2], n[0] * h[1] - n[1] * h[0]];
      const ul = Math.hypot(u[0], u[1], u[2]);
      u = [u[0] / ul, u[1] / ul, u[2] / ul];
      const v = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
      return { n, u, v };
    }
    const Y_BASIS = { n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, 1] };

    // punto sulla sfera: asse n, angolo polare theta, azimut a
    function sph(b, r, theta, a) {
      const st = Math.sin(theta), ct = Math.cos(theta), ca = Math.cos(a), sa = Math.sin(a);
      return [
        r * (b.n[0] * ct + (b.u[0] * ca + b.v[0] * sa) * st),
        r * (b.n[1] * ct + (b.u[1] * ca + b.v[1] * sa) * st),
        r * (b.n[2] * ct + (b.u[2] * ca + b.v[2] * sa) * st)
      ];
    }
    // arco lungo l'azimut (parallelo) o lungo l'angolo polare (meridiano)
    function arcAz(b, r, theta, a0, len) {
      const steps = Math.max(2, Math.ceil(Math.abs(len) * Math.sin(theta) * r / 0.045) + 1);
      const pts = [];
      for (let i = 0; i < steps; i++) pts.push(sph(b, r, theta, a0 + len * (i / (steps - 1))));
      return pts;
    }
    function arcPolar(b, r, a, t0, len) {
      const steps = Math.max(2, Math.ceil(Math.abs(len) * r / 0.045) + 1);
      const pts = [];
      for (let i = 0; i < steps; i++) pts.push(sph(b, r, t0 + len * (i / (steps - 1)), a));
      return pts;
    }
    const clampTheta = (t) => Math.max(0.12, Math.min(Math.PI - 0.12, t));

    // ── Gusci concentrici ──────────────────────────────────────────────
    const SHELLS = [
      { r: 0.30, orbits: 70,  bundles: 4,  circuits: 10, pins: 14, bright: 1.25 },
      { r: 0.50, orbits: 90,  bundles: 8,  circuits: 20, pins: 20, bright: 1.05 },
      { r: 0.68, orbits: 105, bundles: 12, circuits: 30, pins: 26, bright: 0.9 },
      { r: 0.85, orbits: 150, bundles: 18, circuits: 46, pins: 30, bright: 0.82 },
      { r: 1.00, orbits: 190, bundles: 26, circuits: 64, pins: 36, bright: 0.82 }
    ];
    const shells = [];

    SHELLS.forEach(function (cfg, idx) {
      const lines = new LineSet();
      const nodes = new PointSet();
      const jitter = () => cfg.r * (1 + rr(-0.03, 0.03));

      // orbite: archi di cerchio massimo, orientati a caso
      for (let i = 0; i < cfg.orbits; i++) {
        const b = basis(randomAxis());
        const len = rnd() < 0.18 ? rr(2.4, 5.2) : rr(0.35, 1.9);
        lines.polyline(arcAz(b, jitter(), Math.PI / 2, rr(0, Math.PI * 2), len), rnd(), cfg.bright * rr(0.35, 1));
      }

      // fasci: archi paralleli ravvicinati, come una pista di dati
      for (let i = 0; i < cfg.bundles; i++) {
        const theta = clampTheta(Math.acos(rr(-0.92, 0.92)));
        const a0 = rr(0, Math.PI * 2);
        const len = rr(0.5, 2.2);
        const k = 3 + Math.floor(rnd() * 5);
        const r = jitter();
        const seed = rnd();
        for (let j = 0; j < k; j++) {
          const th = clampTheta(theta + j * 0.016 / cfg.r * 0.9);
          lines.polyline(arcAz(Y_BASIS, r, th, a0 + rr(-0.04, 0.04), len * rr(0.82, 1)), seed + j * 0.013, cfg.bright * rr(0.55, 1));
        }
      }

      // circuiti: tratti che corrono lungo i paralleli e svoltano sui meridiani
      for (let i = 0; i < cfg.circuits; i++) {
        let theta = clampTheta(Math.acos(rr(-0.9, 0.9)));
        let az = rr(0, Math.PI * 2);
        const r = jitter();
        const seed = rnd();
        const steps = 3 + Math.floor(rnd() * 4);
        let pts = [];
        let along = rnd() < 0.5;
        for (let s = 0; s < steps; s++) {
          let piece;
          if (along) {
            const d = rr(0.12, 0.6) * (rnd() < 0.5 ? -1 : 1) / Math.max(0.35, Math.sin(theta));
            piece = arcAz(Y_BASIS, r, theta, az, d);
            az += d;
          } else {
            const next = clampTheta(theta + rr(0.06, 0.3) * (rnd() < 0.5 ? -1 : 1));
            piece = arcPolar(Y_BASIS, r, az, theta, next - theta);
            theta = next;
          }
          pts = pts.concat(s === 0 ? piece : piece.slice(1));
          along = !along;
        }
        lines.polyline(pts, seed, cfg.bright * rr(0.6, 1.1));
        nodes.add(pts[0], rr(1.6, 2.6));
        nodes.add(pts[pts.length - 1], rr(1.6, 3.2));
      }

      // spinotti radiali con nodo in punta
      for (let i = 0; i < cfg.pins; i++) {
        const dir = randomAxis();
        const r0 = cfg.r, r1 = cfg.r + rr(0.04, 0.13);
        const a = [dir[0] * r0, dir[1] * r0, dir[2] * r0];
        const b = [dir[0] * r1, dir[1] * r1, dir[2] * r1];
        lines.polyline([a, b], rnd(), cfg.bright * 0.9);
        nodes.add(b, rr(1.4, 2.4));
      }

      const tilt = new T.Group();
      tilt.rotation.set(rr(-0.9, 0.9), rr(0, Math.PI), rr(-0.9, 0.9));
      const spin = new T.Group();
      spin.add(lines.build());
      spin.add(nodes.build());
      tilt.add(spin);
      world.add(tilt);
      shells.push({ spin, speed: (idx % 2 ? -1 : 1) * (0.26 - idx * 0.035) });
    });

    // ── Pulviscolo ─────────────────────────────────────────────────────
    const dust = (function () {
      const set = new PointSet();
      for (let i = 0; i < 1500; i++) {
        const d = randomAxis();
        const r = 0.2 + Math.pow(rnd(), 0.7) * 1.05;
        set.add([d[0] * r, d[1] * r, d[2] * r], rr(0.5, 1.5));
      }
      const pts = set.build();
      world.add(pts);
      return pts;
    })();

    // ── Anelli esterni ─────────────────────────────────────────────────
    const ringTilt = new T.Group();
    ringTilt.rotation.x = 0.36;
    ringTilt.rotation.z = -0.12;
    world.add(ringTilt);
    const rings = [];

    function makeRing(build, speed) {
      const lines = new LineSet();
      const nodes = new PointSet();
      build(lines, nodes);
      const g = new T.Group();
      g.add(lines.build());
      if (nodes.pos.length) g.add(nodes.build());
      ringTilt.add(g);
      rings.push({ g, speed });
    }

    makeRing(function (lines) {
      // tre archi spessi (linee vicine) con varchi
      for (let k = 0; k < 3; k++) {
        const a0 = k * (Math.PI * 2 / 3) + 0.2;
        for (let j = 0; j < 3; j++) lines.polyline(arcAz(Y_BASIS, 1.2 + j * 0.008, Math.PI / 2, a0, 1.55), 0.11 + k * 0.21, 0.95);
      }
    }, 0.11);

    makeRing(function (lines) {
      // corona di tacche, come una ghiera graduata
      for (let i = 0; i < 120; i++) {
        const a = (i / 120) * Math.PI * 2;
        const long = i % 5 === 0;
        const r0 = 1.315, r1 = long ? 1.365 : 1.338;
        lines.polyline([sph(Y_BASIS, r0, Math.PI / 2, a), sph(Y_BASIS, r1, Math.PI / 2, a)], (i % 30) / 30, long ? 0.9 : 0.5);
      }
      lines.polyline(arcAz(Y_BASIS, 1.31, Math.PI / 2, 0, Math.PI * 2), 0.5, 0.4);
    }, -0.07);

    makeRing(function (lines, nodes) {
      const arcs = [[0.3, 2.1], [2.9, 1.1], [4.4, 1.5]];
      arcs.forEach(function (a, k) {
        const pts = arcAz(Y_BASIS, 1.5, Math.PI / 2, a[0], a[1]);
        lines.polyline(pts, 0.3 + k * 0.17, 0.7);
        nodes.add(pts[0], 2.6);
        nodes.add(pts[pts.length - 1], 2.6);
      });
    }, 0.045);

    // ── Nucleo a vortice ───────────────────────────────────────────────
    const vortex = (function () {
      const n = 2600;
      const pos = new Float32Array(n * 3);
      const seed = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const r = 0.02 + Math.pow(rnd(), 1.7) * 0.44;
        pos[i * 3] = r;                         // raggio
        pos[i * 3 + 1] = rr(-0.5, 0.5) * r * 0.85; // quota
        pos[i * 3 + 2] = rr(0, Math.PI * 2);    // angolo iniziale
        seed[i] = rnd();
      }
      const g = new T.BufferGeometry();
      g.setAttribute('position', new T.BufferAttribute(pos, 3));
      g.setAttribute('aSeed', new T.BufferAttribute(seed, 1));
      const m = new T.ShaderMaterial({
        uniforms: U,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        blending: T.AdditiveBlending,
        vertexShader: [
          'attribute float aSeed;',
          'uniform float uTime; uniform float uEnergy; uniform float uLevel; uniform float uFlow; uniform float uPx;',
          'varying float vHeat;',
          'void main() {',
          '  float r = position.x * (1.0 + uLevel * 0.5 + uEnergy * 0.12);',
          '  float ang = position.z + uTime * (0.22 + uFlow * 0.5) / (position.x + 0.1);',
          '  vec3 p = vec3(cos(ang) * r, position.y + sin(uTime * 2.0 + aSeed * 30.0) * 0.012, sin(ang) * r);',
          '  vec4 mv = modelViewMatrix * vec4(p, 1.0);',
          '  gl_Position = projectionMatrix * mv;',
          '  vHeat = 1.0 - smoothstep(0.0, 0.46, position.x);',
          '  gl_PointSize = (1.1 + aSeed * 2.0 + vHeat * 1.6) * (1.0 + uLevel * 1.2) * uPx * (6.0 / -mv.z);',
          '}'
        ].join('\n'),
        fragmentShader: [
          'uniform float uEnergy; uniform float uLevel;',
          'uniform vec3 uAmber; uniform vec3 uGold; uniform vec3 uHot;',
          'varying float vHeat;',
          'void main() {',
          '  float d = length(gl_PointCoord - vec2(0.5));',
          '  if (d > 0.5) discard;',
          '  float a = smoothstep(0.5, 0.0, d);',
          '  vec3 col = mix(uAmber, uGold, vHeat);',
          '  col = mix(col, uHot, vHeat * vHeat);',
          '  gl_FragColor = vec4(col * a * (0.3 + vHeat * 0.6) * (0.6 + uEnergy * 0.7 + uLevel * 1.3), 1.0);',
          '}'
        ].join('\n')
      });
      const pts = new T.Points(g, m);
      pts.frustumCulled = false;
      const holder = new T.Group();
      holder.rotation.set(0.5, 0, 0.28);
      holder.add(pts);
      world.add(holder);
      return holder;
    })();

    const coreGlow = (function () {
      const c = document.createElement('canvas');
      c.width = c.height = 256;
      const ctx = c.getContext('2d');
      const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
      g.addColorStop(0, 'rgba(255,246,214,1)');
      g.addColorStop(0.12, 'rgba(255,214,128,0.8)');
      g.addColorStop(0.35, 'rgba(255,140,24,0.26)');
      g.addColorStop(1, 'rgba(255,110,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 256, 256);
      const sprite = new T.Sprite(new T.SpriteMaterial({
        map: new T.CanvasTexture(c), transparent: true, opacity: 0.7,
        blending: T.AdditiveBlending, depthTest: false, depthWrite: false
      }));
      world.add(sprite);
      return sprite;
    })();

    // ── Bagliore: scena → sfocature → composizione ─────────────────────
    const fsScene = new T.Scene();
    const fsCam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const FsGeo = T.PlaneBufferGeometry || T.PlaneGeometry;
    const fsQuad = new T.Mesh(new FsGeo(2, 2), null);
    fsQuad.frustumCulled = false;
    fsScene.add(fsQuad);

    const FS_VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

    const blurMat = new T.ShaderMaterial({
      uniforms: { tex: { value: null }, uDir: { value: new T.Vector2() } },
      depthTest: false, depthWrite: false,
      vertexShader: FS_VERT,
      fragmentShader: [
        'uniform sampler2D tex; uniform vec2 uDir; varying vec2 vUv;',
        'void main() {',
        '  vec3 c = texture2D(tex, vUv).rgb * 0.227027;',
        '  c += (texture2D(tex, vUv + uDir * 1.3846).rgb + texture2D(tex, vUv - uDir * 1.3846).rgb) * 0.316216;',
        '  c += (texture2D(tex, vUv + uDir * 3.2308).rgb + texture2D(tex, vUv - uDir * 3.2308).rgb) * 0.070270;',
        '  gl_FragColor = vec4(c, 1.0);',
        '}'
      ].join('\n')
    });

    const compositeMat = new T.ShaderMaterial({
      uniforms: {
        tScene: { value: null }, tBloomA: { value: null }, tBloomB: { value: null },
        uCenter: { value: new T.Vector2(0.5, 0.5) }, uAspect: { value: 1 },
        uOrb: { value: 0.3 }, uBloom: { value: 1 }, uGlow: { value: 0.5 }, uTime: U.uTime
      },
      depthTest: false, depthWrite: false,
      vertexShader: FS_VERT,
      fragmentShader: [
        'uniform sampler2D tScene; uniform sampler2D tBloomA; uniform sampler2D tBloomB;',
        'uniform vec2 uCenter; uniform float uAspect; uniform float uOrb; uniform float uBloom; uniform float uGlow; uniform float uTime;',
        'varying vec2 vUv;',
        'float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }',
        'void main() {',
        '  vec3 col = texture2D(tScene, vUv).rgb;',
        '  col += texture2D(tBloomA, vUv).rgb * uBloom * 0.85;',
        '  col += texture2D(tBloomB, vUv).rgb * uBloom * 1.25;',
        '  vec2 d = (vUv - uCenter) * vec2(uAspect, 1.0);',
        '  float dist = length(d) / max(uOrb, 0.001);',
        // fondo: nero caldo, con l'alone della sfera
        '  vec3 bg = vec3(0.016, 0.010, 0.006);',
        '  bg += vec3(0.20, 0.085, 0.016) * exp(-dist * dist * 0.55) * uGlow;',
        '  bg += vec3(0.05, 0.02, 0.004) * exp(-dist * 0.55) * uGlow;',
        '  col += bg;',
        '  col = 1.0 - exp(-col * 1.35);',
        '  vec2 q = (vUv - 0.5) * vec2(uAspect, 1.0);',
        '  col *= 1.0 - 0.42 * smoothstep(0.35, 1.05, length(q));',
        '  col += (hash(gl_FragCoord.xy + fract(uTime) * 61.0) - 0.5) / 160.0;',
        '  gl_FragColor = vec4(col, 1.0);',
        '}'
      ].join('\n')
    });

    const rtOpts = { minFilter: T.LinearFilter, magFilter: T.LinearFilter, format: T.RGBAFormat, depthBuffer: false, stencilBuffer: false };
    const rtScene = new T.WebGLRenderTarget(4, 4, rtOpts);
    const rtA1 = new T.WebGLRenderTarget(4, 4, rtOpts);
    const rtA2 = new T.WebGLRenderTarget(4, 4, rtOpts);
    const rtB1 = new T.WebGLRenderTarget(4, 4, rtOpts);
    const rtB2 = new T.WebGLRenderTarget(4, 4, rtOpts);

    function blurPass(src, dst, dx, dy) {
      blurMat.uniforms.tex.value = src.texture;
      blurMat.uniforms.uDir.value.set(dx, dy);
      fsQuad.material = blurMat;
      renderer.setRenderTarget(dst);
      renderer.render(fsScene, fsCam);
    }

    // ── Dimensioni ─────────────────────────────────────────────────────
    let quality = 1;      // si abbassa da solo se la scheda grafica fatica
    let cssW = 2, cssH = 2, orbPx = 100;
    const centerNdc = new T.Vector3();
    const ORB_Y = 0.3;     // la sfera sta un po' sopra il centro: sotto ci sono i sottotitoli

    function resize() {
      cssW = Math.max(2, wrap.clientWidth);
      cssH = Math.max(2, wrap.clientHeight);
      const dpr = window.devicePixelRatio || 1;
      let pr = Math.min(2, Math.max(1.25, dpr * 1.25)) * quality;
      const maxPixels = 3.4e6;
      if (cssW * cssH * pr * pr > maxPixels) pr = Math.sqrt(maxPixels / (cssW * cssH));
      const w = Math.max(2, Math.round(cssW * pr)), h = Math.max(2, Math.round(cssH * pr));
      renderer.setSize(w, h, false);
      rtScene.setSize(w, h);
      rtA1.setSize(Math.round(w / 2), Math.round(h / 2));
      rtA2.setSize(Math.round(w / 2), Math.round(h / 2));
      rtB1.setSize(Math.round(w / 5), Math.round(h / 5));
      rtB2.setSize(Math.round(w / 5), Math.round(h / 5));

      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      // diametro della sfera ≈ 54% dell'altezza del palco
      const visH = 2 * CAM_Z * Math.tan((camera.fov * Math.PI / 180) / 2);
      const diameterPx = Math.min(cssW * 0.5, cssH * 0.54);
      const s = (diameterPx / cssH) * visH / 2;
      world.scale.setScalar(s);
      world.position.y = ORB_Y * s;
      orbPx = diameterPx / 2;
      U.uRadius.value = s;
      U.uPx.value = pr * Math.max(0.7, Math.min(1.6, diameterPx / 520));
      compositeMat.uniforms.uAspect.value = w / h;
      compositeMat.uniforms.uOrb.value = (diameterPx / 2) / cssH;
    }
    if (window.ResizeObserver) new ResizeObserver(resize).observe(wrap);
    window.addEventListener('resize', resize);
    resize();

    // ── Puntatore: leggera parallasse, clic = parla ────────────────────
    let mx = 0, my = 0, tiltX = 0, tiltY = 0;
    function orbCenterCss() {
      centerNdc.set(0, world.position.y, 0).project(camera);
      return { x: (centerNdc.x * 0.5 + 0.5) * cssW, y: (1 - (centerNdc.y * 0.5 + 0.5)) * cssH };
    }
    function insideOrb(ev) {
      const rect = canvas.getBoundingClientRect();
      const c = orbCenterCss();
      return Math.hypot(ev.clientX - rect.left - c.x, ev.clientY - rect.top - c.y) < orbPx * 1.05;
    }
    canvas.addEventListener('pointermove', function (ev) {
      const rect = canvas.getBoundingClientRect();
      mx = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      my = ((ev.clientY - rect.top) / rect.height) * 2 - 1;
      canvas.style.cursor = insideOrb(ev) ? 'pointer' : '';
    });
    canvas.addEventListener('pointerleave', function () { mx = 0; my = 0; });
    canvas.addEventListener('click', function (ev) {
      if (!insideOrb(ev)) return;
      pulse = Math.min(1, pulse + 0.5);
      if (typeof window.saviaPushToTalk === 'function') window.saviaPushToTalk();
    });
    window.saviaOrb.center = orbCenterCss;
    window.saviaOrb.radius = () => orbPx;

    // ── Ciclo ──────────────────────────────────────────────────────────
    const clock = new T.Clock();
    let energy = 0.1, spin = 0.3, flow = 0.35;
    let waveT = -1;
    let slowFrames = 0, frames = 0;
    const motion = reducedMotion ? 0.35 : 1;

    function readLevel() {
      let mic = 0, voice = 0;
      try { if (window.LocalSTT && (modeName === 'listen' || modeName === 'capture' || modeName === 'heard')) mic = Math.min(1, Math.sqrt(Math.max(0, window.LocalSTT.level())) * 2.6); } catch (e) { /* ignore */ }
      try { if (window.SaviaTTS) voice = window.SaviaTTS.level(); } catch (e) { /* ignore */ }
      return Math.max(mic * 0.85, voice);
    }

    function tick() {
      requestAnimationFrame(tick);
      const dt = Math.min(clock.getDelta(), 0.05);
      const t = clock.elapsedTime;

      // qualità adattiva: se si scende sotto ~30 fps per un po', meno pixel
      frames++;
      if (dt > 0.036) slowFrames++;
      if (frames >= 120) {
        if (slowFrames > 70 && quality > 0.55) { quality *= 0.8; resize(); }
        frames = 0; slowFrames = 0;
      }

      const k = Math.min(1, dt * 3.2);
      energy += (target.energy - energy) * k;
      spin += (target.spin - spin) * k;
      flow += (target.flow - flow) * k;

      const lv = readLevel();
      level += (lv - level) * (lv > level ? 0.45 : 0.12);

      if (pulse > 0.02 && waveT < 0) waveT = 0;
      if (waveT >= 0) {
        waveT += dt * 1.25;
        if (waveT > 1.5) waveT = -1;
      }
      pulse = Math.max(0, pulse - dt * 1.3);

      const e = Math.min(1, energy + pulse * 0.35);
      U.uTime.value = t;
      U.uEnergy.value = e;
      U.uLevel.value = level;
      U.uFlow.value = flow;
      U.uWave.value = waveT < 0 ? -1 : waveT;
      U.uWaveAmp.value = waveT < 0 ? 0 : Math.max(0, 1 - waveT / 1.5);

      const sp = spin * motion;
      for (let i = 0; i < shells.length; i++) shells[i].spin.rotation.y += dt * shells[i].speed * (0.5 + sp);
      for (let i = 0; i < rings.length; i++) rings[i].g.rotation.y += dt * rings[i].speed * (0.6 + sp * 0.8);
      dust.rotation.y -= dt * 0.03 * (0.5 + sp);
      vortex.rotation.y += dt * 0.12 * motion;

      const gs = 0.62 + e * 0.22 + level * 0.5 + Math.sin(t * 2.2) * 0.015;
      coreGlow.scale.set(gs, gs, 1);
      coreGlow.material.opacity = Math.min(1, 0.5 + e * 0.3 + level * 0.5);

      tiltX += (my * 0.16 - tiltX) * Math.min(1, dt * 2.5);
      tiltY += (mx * 0.24 - tiltY) * Math.min(1, dt * 2.5);
      world.rotation.x = tiltX + Math.sin(t * 0.23) * 0.05 * motion;
      world.rotation.y = tiltY;

      centerNdc.set(0, world.position.y, 0).project(camera);
      compositeMat.uniforms.uCenter.value.set(centerNdc.x * 0.5 + 0.5, centerNdc.y * 0.5 + 0.5);
      compositeMat.uniforms.uBloom.value = 0.8 + e * 0.5 + level * 0.9;
      compositeMat.uniforms.uGlow.value = 0.45 + e * 0.5 + level * 0.8;

      // 1) scena, 2) bagliore stretto, 3) bagliore largo, 4) composizione
      renderer.setRenderTarget(rtScene);
      renderer.clear();
      renderer.render(scene, camera);

      blurPass(rtScene, rtA1, 1 / rtA1.width, 0);
      blurPass(rtA1, rtA2, 0, 1 / rtA2.height);
      blurPass(rtA2, rtB1, 1.6 / rtB1.width, 0);
      blurPass(rtB1, rtB2, 0, 1.6 / rtB2.height);
      blurPass(rtB2, rtB1, 2.4 / rtB1.width, 0);
      blurPass(rtB1, rtB2, 0, 2.4 / rtB2.height);

      compositeMat.uniforms.tScene.value = rtScene.texture;
      compositeMat.uniforms.tBloomA.value = rtA2.texture;
      compositeMat.uniforms.tBloomB.value = rtB2.texture;
      fsQuad.material = compositeMat;
      renderer.setRenderTarget(null);
      renderer.render(fsScene, fsCam);
    }
    tick();
    document.body.classList.add('orb-ready');
  }

  function boot() {
    try { startOrb(); } catch (e) { console.error('[orb]', e); showFallback(); }
  }

  if (window.THREE) boot();
  else {
    let tries = 0;
    const timer = setInterval(function () {
      if (window.THREE) { clearInterval(timer); boot(); }
      else if (++tries > 40) { clearInterval(timer); showFallback(); }
    }, 150);
  }
})();
