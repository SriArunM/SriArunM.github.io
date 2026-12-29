(() => {
  'use strict';
  const root = document.documentElement;
  const still = root.classList.contains('still');
  const $ = (s) => document.querySelector(s);

  const hero = $('.hero'), scene = $('.scene'), vid = $('.vid'), cv = $('.gl'), nav = $('.nav');
  const LOOP_END = 9.6;           // the clip jumps back to a thumbs-up after this point
  const HEAD = [0.70, 0.20];      // head position in the video (0..1), where the pattern spreads from
  const DESK = 0.822;              // desk line in the video (0..1): only the wall above it gets the pattern
  const isPhone = () => innerWidth <= 760;

  /* ---------------- Video loop ---------------- */
  const loopCheck = (t) => { if (t >= LOOP_END) vid.currentTime = 0; };
  if ('requestVideoFrameCallback' in HTMLVideoElement.prototype) {
    const onFrame = (_, meta) => { loopCheck(meta.mediaTime); vid.requestVideoFrameCallback(onFrame); };
    vid.requestVideoFrameCallback(onFrame);
  } else {
    vid.addEventListener('timeupdate', () => loopCheck(vid.currentTime));
  }
  if (still) { vid.removeAttribute('autoplay'); vid.pause(); }
  else vid.play().catch(() => {});

  /* ---------------- WebGL: pattern on the wall + pointer light ---------------- */
  const VS = `#version 300 es
  in vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }`;

  const FS = `#version 300 es
  precision highp float;
  uniform sampler2D uTex;
  uniform vec2 uRes;      // canvas size, device px
  uniform vec4 uMap;      // video offset x,y and drawn size w,h, device px
  uniform vec2 uHead, uMouse;
  uniform float uDpr, uReveal, uLight, uDesk;
  out vec4 o;

  float petal(vec2 p, float a, float w) {
    float c = cos(a), s = sin(a);
    vec2 q = vec2(c*p.x + s*p.y, -s*p.x + c*p.y) - vec2(0.17, 0.0);
    float e = length(q / vec2(0.135, 0.072));
    return 1.0 - smoothstep(1.0 - w, 1.0 + w, e);
  }

  // Paints out the small AI-generator sparkle by copying the wall from just beside it.
  vec3 hideStar(vec2 uv, vec3 c, vec2 s) {
    vec2 d = abs(uv - s) / vec2(0.0258, 0.0458);   // a diamond slightly larger than the sparkle
    float m = 1.0 - smoothstep(0.82, 1.0, d.x + d.y);
    if (m <= 0.0) return c;
    return mix(c, texture(uTex, vec2(uv.x + 0.05, uv.y)).rgb, m);
  }

  void main() {
    vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
    vec2 uv = (px - uMap.xy) / uMap.zw;
    vec3 c = texture(uTex, clamp(uv, 0.0, 1.0)).rgb;
    c = hideStar(uv, c, vec2(0.9063, 0.8333));
    c = hideStar(uv, c, vec2(0.9023, 0.0931));

    // Key the red wall by colour (Cb/Cr), so skin, hair and clothes stay untouched.
    float cb = 0.5 - 0.168736*c.r - 0.331264*c.g + 0.5*c.b;
    float cr = 0.5 + 0.5*c.r - 0.418688*c.g - 0.081312*c.b;
    float k = 1.0 - smoothstep(0.05, 0.09, distance(vec2(cb, cr), vec2(0.415, 0.80)));
    k *= 1.0 - smoothstep(uDesk - 0.006, uDesk + 0.004, uv.y);

    // Block-print tile: four-petal flowers with a dot between them.
    vec2 g = px / uDpr / 58.0;
    vec2 f = fract(g) - 0.5;
    float w = 0.06 * uDpr / max(uDpr, 1.0) + 0.04;
    float pat = 0.0;
    for (int i = 0; i < 4; i++) pat = max(pat, petal(f, float(i) * 1.5707963, w));
    vec2 f2 = fract(g + 0.5) - 0.5;
    float d2 = length(f2);
    pat = max(pat, 1.0 - smoothstep(0.042, 0.052, d2));

    // Pattern spreads out in a circle from behind the head.
    float rv = 1.0 - smoothstep(uReveal - 90.0*uDpr, uReveal, distance(px, uHead));
    float m = pat * k * rv;

    vec3 col = mix(c, c * vec3(0.80, 0.52, 0.60), m * 0.85);

    // Warm light that follows the cursor, shown only through the pattern.
    float L = exp(-pow(distance(px, uMouse) / (230.0 * uDpr), 2.0)) * uLight;
    col += vec3(1.0, 0.604, 0.431) * L * m * 0.6;

    o = vec4(col, 1.0);
  }`;

  let gl = null;
  try { gl = cv.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'high-performance' }); } catch (e) {}

  if (gl) {
    const sh = (type, src) => {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    let prog;
    try {
      prog = gl.createProgram();
      gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS));
      gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    } catch (e) { gl = null; }

    if (gl) {
      gl.useProgram(prog);
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(prog, 'p');
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

      const U = {};
      ['uTex', 'uRes', 'uMap', 'uHead', 'uMouse', 'uDpr', 'uReveal', 'uLight', 'uDesk'].forEach((n) => { U[n] = gl.getUniformLocation(prog, n); });
      gl.uniform1i(U.uTex, 0);
      gl.uniform1f(U.uDesk, DESK);

      let dpr = 1, W = 0, H = 0, map = [0, 0, 1, 1], head = [0, 0], maxR = 1;
      const mouse = { x: -9999, y: -9999, tx: -9999, ty: -9999, l: 0, tl: 0 };

      const layout = () => {
        dpr = Math.min(devicePixelRatio || 1, 1.5);
        const r = cv.getBoundingClientRect();
        W = Math.max(1, Math.round(r.width * dpr)); H = Math.max(1, Math.round(r.height * dpr));
        cv.width = W; cv.height = H;
        gl.viewport(0, 0, W, H);
        const vw = vid.videoWidth || 1280, vh = vid.videoHeight || 720;
        const s = Math.max(W / vw, H / vh), dw = vw * s, dh = vh * s;
        const fx = isPhone() ? 0.78 : 0.75, fy = isPhone() ? 0.3 : 0.45;  // like object-position
        map = [(W - dw) * fx, (H - dh) * fy, dw, dh];
        head = [map[0] + HEAD[0] * dw, map[1] + HEAD[1] * dh];
        maxR = Math.max(...[[0, 0], [W, 0], [0, H], [W, H]].map(([x, y]) => Math.hypot(x - head[0], y - head[1]))) + 120 * dpr;
      };

      // Reveal timing: after the opening layer, or instantly when motion is reduced.
      const revealStart = performance.now() + (root.classList.contains('intro') ? 2300 : 0);
      const revealDur = 1900;
      const ease = (t) => 1 - Math.pow(1 - t, 3);

      if (!still) {
        hero.addEventListener('pointermove', (e) => {
          if (e.pointerType !== 'mouse') return;
          const r = cv.getBoundingClientRect();
          mouse.tx = (e.clientX - r.left) * dpr; mouse.ty = (e.clientY - r.top) * dpr;
          if (mouse.x < -999) { mouse.x = mouse.tx; mouse.y = mouse.ty; }
          mouse.tl = 1;
        });
        hero.addEventListener('pointerleave', () => { mouse.tl = 0; });
      }

      let visible = true, shown = false, needsDraw = true;
      new IntersectionObserver(([en]) => {
        visible = en.isIntersecting;
        if (!still) { visible ? vid.play().catch(() => {}) : vid.pause(); }
      }).observe(hero);

      const draw = (now) => {
        requestAnimationFrame(draw);
        if (!visible || vid.readyState < 2) return;
        const t = Math.min(1, Math.max(0, (now - revealStart) / revealDur));
        const reveal = still ? maxR : ease(t) * maxR;
        mouse.x += (mouse.tx - mouse.x) * 0.12; mouse.y += (mouse.ty - mouse.y) * 0.12;
        mouse.l += (mouse.tl - mouse.l) * 0.08;
        if (still && !needsDraw) return;

        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, vid);
        gl.uniform2f(U.uRes, W, H);
        gl.uniform4f(U.uMap, map[0], map[1], map[2], map[3]);
        gl.uniform2f(U.uHead, head[0], head[1]);
        gl.uniform2f(U.uMouse, mouse.x, mouse.y);
        gl.uniform1f(U.uDpr, dpr);
        gl.uniform1f(U.uReveal, reveal);
        gl.uniform1f(U.uLight, mouse.l);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        needsDraw = false;
        if (!shown) { shown = true; scene.classList.add('has-gl'); }
      };

      const start = () => { layout(); needsDraw = true; requestAnimationFrame(draw); };
      if (vid.readyState >= 1) start(); else vid.addEventListener('loadedmetadata', start, { once: true });
      addEventListener('resize', () => { layout(); needsDraw = true; });
      vid.addEventListener('loadeddata', () => { needsDraw = true; });
      vid.addEventListener('seeked', () => { needsDraw = true; });
      window.__hero = { get shown() { return shown; } };
    }
  }
  if (!gl) cv.remove();   // fallback: the plain video stays visible

  /* ---------------- Scroll: smooth scroll, scene drift, nav ---------------- */
  const setNav = () => {
    const solid = isPhone() || scrollY > hero.offsetHeight - 80;
    nav.classList.toggle('solid', solid);
  };
  addEventListener('scroll', setNav, { passive: true });
  addEventListener('resize', setNav);
  setNav();

  let lenis = null;
  if (!still && window.gsap && window.ScrollTrigger && window.Lenis) {
    gsap.registerPlugin(ScrollTrigger);
    lenis = new Lenis({ lerp: 0.1 });
    lenis.on('scroll', ScrollTrigger.update);
    gsap.ticker.add((time) => lenis.raf(time * 1000));
    gsap.ticker.lagSmoothing(0);

    const mm = gsap.matchMedia();
    mm.add('(min-width: 761px)', () => {
      gsap.to(scene, { yPercent: 16, ease: 'none',
        scrollTrigger: { trigger: hero, start: 'top top', end: 'bottom top', scrub: true } });
      gsap.to('.hero-text', { opacity: 0, y: -70, ease: 'none',
        scrollTrigger: { trigger: hero, start: 'top top', end: '50% top', scrub: true } });
    });
  }

  document.querySelectorAll('a[href^="#"]').forEach((a) => {
    a.addEventListener('click', (e) => {
      const id = a.getAttribute('href');
      const target = id === '#top' ? 0 : document.querySelector(id);
      if (target === null) { e.preventDefault(); return; }   // section not built yet
      e.preventDefault();
      if (lenis) lenis.scrollTo(target, { offset: id === '#top' ? 0 : -60 });
      else (target === 0 ? scrollTo(0, 0) : target.scrollIntoView());
    });
  });

  /* ---------------- "Hear Sriarun": voice + captions + sound wave ---------------- */
  const btn = $('.hear'), lbl = btn.querySelector('.lbl'), cap = $('.caption'), au = $('#intro');
  const bars = [...btn.querySelectorAll('.wave i')];
  const CAPS = [
    [0.0,  "Hey, I'm Sriarun!"],
    [1.5,  'A Machine Learning Engineer, passionate about Generative AI.'],
    [4.85, 'I build Agentic AI applications and LLM-powered solutions.'],
    [8.7,  'My work spans AI agents, RAG, document intelligence,'],
    [12.45, 'LLM infrastructure, model serving, guardrails, evaluation, and observability.'],
    [17.8, 'The AI world never stands still, and neither does my curiosity!'],
    [21.85, "I'm always exploring new models, experimenting with frameworks,"],
    [25.55, 'breaking things, and finding better ways to build.'],
    [28.7, "Scroll down and let's explore!"],
    [30.7, 'Thanks for stopping by!'],
  ];
  let actx = null, an = null, data = null, raf = 0;

  const setOn = (on) => {
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', String(on));
    lbl.textContent = on ? 'Stop' : 'Hear Sriarun';
    if (!on) {
      cancelAnimationFrame(raf);
      cap.classList.remove('show');
      bars.forEach((b) => { b.style.transform = ''; });
    }
  };

  const tick = () => {
    const t = au.currentTime;
    let line = '';
    for (const [s, text] of CAPS) if (t >= s) line = text;
    if (line && cap.textContent !== line) cap.textContent = line;
    cap.classList.toggle('show', !!line);
    if (an) {
      an.getByteFrequencyData(data);
      bars.forEach((b, i) => { b.style.transform = `scaleY(${(0.25 + (data[2 + i * 3] / 255) * 0.85).toFixed(3)})`; });
    }
    raf = requestAnimationFrame(tick);
  };

  btn.addEventListener('click', async () => {
    if (!au.paused) { au.pause(); au.currentTime = 0; setOn(false); return; }
    if (!actx && !still && window.AudioContext) {
      try {
        actx = new AudioContext();
        const src = actx.createMediaElementSource(au);
        an = actx.createAnalyser(); an.fftSize = 64;
        src.connect(an); an.connect(actx.destination);
        data = new Uint8Array(an.frequencyBinCount);
      } catch (e) { an = null; }
    }
    if (actx && actx.state === 'suspended') { try { await actx.resume(); } catch (e) {} }
    au.currentTime = 0;
    try { await au.play(); } catch (e) { setOn(false); return; }
    setOn(true);
    cancelAnimationFrame(raf); tick();
  });
  au.addEventListener('ended', () => setOn(false));

  /* ---------------- About: ID badge drops in and swings like a pendulum ---------------- */
  const about = $('.about'), rig = $('.rig');
  if (about && rig && !still) {
    let th = 0, w = 0;            // swing angle (rad) and angular speed
    let y = -1.15, vy = 0;        // drop offset (in rig heights) and its speed
    let dropped = false, visible = false, running = false, last = 0, lastY = scrollY;
    rig.style.transform = 'translateY(-115%)';

    const step = (now) => {
      const dt = Math.min(0.033, (now - last) / 1000 || 0.016); last = now;
      // Scroll speed nudges the badge, like a real lanyard.
      const v = lenis ? lenis.velocity : (scrollY - lastY); lastY = scrollY;
      w += Math.max(-0.12, Math.min(0.12, v * 0.0005));
      if (dropped) { const ay = -130 * y - 13 * vy; vy += ay * dt; y += vy * dt; }
      const a = -9.5 * Math.sin(th) - 0.9 * w;   // gravity + air damping
      w += a * dt; th += w * dt;
      th = Math.max(-0.42, Math.min(0.42, th));
      rig.style.transform = `translateY(${(y * 100).toFixed(2)}%) rotate(${th.toFixed(4)}rad)`;
      const calm = Math.abs(th) < 0.0005 && Math.abs(w) < 0.0005 && Math.abs(y) < 0.0005 && Math.abs(vy) < 0.001;
      if (visible && !calm) requestAnimationFrame(step); else running = false;
    };
    const wake = () => { if (!running && visible) { running = true; last = performance.now(); requestAnimationFrame(step); } };

    new IntersectionObserver(([en]) => {
      visible = en.isIntersecting;
      if (visible && !dropped) { dropped = true; w += 0.55; }
      wake();
    }, { threshold: 0.3 }).observe(about);

    addEventListener('scroll', wake, { passive: true });
    rig.addEventListener('pointermove', (e) => { w += Math.max(-0.25, Math.min(0.25, e.movementX * 0.004)); wake(); });
    window.__badge = () => ({ th, y, dropped });
  }

  /* ---------------- Skills: rows slide on scroll, cards swing on their strings ---------------- */
  const skills = $('.skills');
  if (skills && !still && window.gsap && window.ScrollTrigger) {
    const st = { trigger: skills, start: 'top bottom', end: 'bottom top', scrub: true };
    gsap.fromTo('.r1', { xPercent: 0 }, { xPercent: -30, ease: 'none', scrollTrigger: st });
    gsap.fromTo('.r2', { xPercent: -30 }, { xPercent: 0, ease: 'none', scrollTrigger: { ...st } });
  }
  const hangs = [...document.querySelectorAll('.hang')];
  if (skills && hangs.length && !still) {
    const S = hangs.map((el, i) => ({ el, th: 0, w: 0, k: 7 + i * 1.3 }));   // different string lengths swing at different speeds
    let visible = false, running = false, last = 0, lastY = scrollY;
    const step = (now) => {
      const dt = Math.min(0.033, (now - last) / 1000 || 0.016); last = now;
      const v = lenis ? lenis.velocity : (scrollY - lastY); lastY = scrollY;
      let calm = true;
      for (const s of S) {
        s.w += Math.max(-0.08, Math.min(0.08, v * 0.0003));
        s.w += (-s.k * Math.sin(s.th) - 1.1 * s.w) * dt;
        s.th = Math.max(-0.3, Math.min(0.3, s.th + s.w * dt));
        s.el.style.transform = `rotate(${s.th.toFixed(4)}rad)`;
        if (Math.abs(s.th) > 0.0005 || Math.abs(s.w) > 0.0005) calm = false;
      }
      if (visible && !calm) requestAnimationFrame(step); else running = false;
    };
    const wake = () => { if (!running && visible) { running = true; last = performance.now(); requestAnimationFrame(step); } };
    let entered = false;
    new IntersectionObserver(([en]) => {
      visible = en.isIntersecting;
      if (visible && !entered) { entered = true; S.forEach((s, i) => { s.w += (i % 2 ? -1 : 1) * (0.35 + i * 0.05); }); }
      wake();
    }, { threshold: 0.2 }).observe(document.querySelector('.rail-area'));
    addEventListener('scroll', wake, { passive: true });
    S.forEach((s) => s.el.addEventListener('pointerenter', (e) => {
      const r = s.el.getBoundingClientRect();
      s.w += (e.clientX < r.left + r.width / 2 ? 0.3 : -0.3); wake();
    }));
    window.__cards = () => S.map((s) => +s.th.toFixed(3));
  }

  /* ---------------- Work: stacking cards ---------------- */
  const wcards = [...document.querySelectorAll('.wcard')];
  if (wcards.length && !still && window.gsap && window.ScrollTrigger) {
    gsap.matchMedia().add('(min-width: 761px)', () => {
      wcards.slice(0, -1).forEach((card, i) => {
        // Animate filter with fromTo from brightness(1), or GSAP reads "none" as black and the card flashes dark.
        gsap.fromTo(card, { scale: 1, filter: 'brightness(1)' }, {
          scale: 0.93, filter: 'brightness(0.6)', ease: 'none',
          scrollTrigger: { trigger: wcards[i + 1], start: 'top bottom', end: 'top 96px', scrub: true },
        });
      });
    });
  }

  // Run each mock's animation only while it is on screen.
  const whenVisible = (el, on, off) => new IntersectionObserver(([en]) => (en.isIntersecting ? on() : off()), { threshold: 0.25 }).observe(el);

  const journey = $('.journey');
  if (journey) {
    const steps = [...journey.querySelectorAll('.steps li')];
    const modes = [...journey.querySelectorAll('.mode span')];
    const dots = [...journey.querySelectorAll('.dots i')];
    if (still) {
      steps.forEach((s) => s.classList.add('lit'));
      dots.forEach((d) => d.classList.add('lit'));
    } else {
      let tick = 0, timer = 0, mode = 0;
      const run = () => {
        const k = tick % 9;                              // 6 steps, then a short pause
        if (k === 0) {
          mode = (tick / 9) % 2;
          modes.forEach((m, i) => m.classList.toggle('on', i === mode));
        }
        steps.forEach((s, i) => s.classList.toggle('lit', i < k));
        dots.forEach((d, i) => d.classList.toggle('lit', i === tick % 9));
        tick++;
      };
      whenVisible(journey, () => { if (!timer) { run(); timer = setInterval(run, 850); } },
        () => { clearInterval(timer); timer = 0; });
    }
  }

  const ingest = $('.ingest');
  if (ingest && !still) whenVisible(ingest, () => ingest.classList.add('in'), () => ingest.classList.remove('in'));

  const gsvg = $('.gateway svg');
  if (gsvg) {
    if (still) gsvg.querySelectorAll('.pulses').forEach((p) => p.remove());
    else whenVisible(gsvg, () => gsvg.unpauseAnimations(), () => gsvg.pauseAnimations());
  }

  /* ---------------- College projects: drag and throw ---------------- */
  const play = $('.playground');
  const pcards = [...document.querySelectorAll('.pcard')];
  const canDrag = matchMedia('(min-width: 761px)');
  if (play && pcards.length) {
    const P = pcards.map((el) => ({ el, x: 0, y: 0, vx: 0, vy: 0, r: 0, vr: 0, drag: false, hx: [] }));
    let z = 10, running = false, last = 0;

    const tidy = (animate) => {
      const W = play.clientWidth, H = play.clientHeight;
      const cw = pcards[0].offsetWidth;
      const spots = [[0.04, 0.08, -6], [0.29, 0.30, 4], [0.53, 0.07, -3], [0.75, 0.34, 7]];
      P.forEach((p, i) => {
        const [fx, fy, rot] = spots[i % spots.length];
        const tx = Math.min(W - cw - 10, fx * W), ty = Math.min(H - p.el.offsetHeight - 10, fy * H);
        if (animate && !still && window.gsap) {
          p.vx = p.vy = p.vr = 0;
          gsap.to(p, { x: tx, y: ty, r: rot, duration: 0.8, ease: 'back.out(1.4)', delay: i * 0.05, onUpdate: () => place(p) });
        } else { p.x = tx; p.y = ty; p.r = rot; place(p); }
      });
    };
    const place = (p) => { p.el.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) rotate(${p.r.toFixed(2)}deg)`; };

    const step = (now) => {
      const dt = Math.min(0.033, (now - last) / 1000 || 0.016); last = now;
      const W = play.clientWidth, H = play.clientHeight;
      let moving = false;
      for (const p of P) {
        if (p.drag) { moving = true; continue; }
        const f = Math.pow(0.04, dt);                 // friction
        p.vx *= f; p.vy *= f; p.vr *= f;
        p.x += p.vx * dt; p.y += p.vy * dt; p.r = Math.max(-14, Math.min(14, p.r + p.vr * dt));
        const w = p.el.offsetWidth, h = p.el.offsetHeight;
        if (p.x < 0) { p.x = 0; p.vx = Math.abs(p.vx) * 0.55; }
        if (p.x > W - w) { p.x = W - w; p.vx = -Math.abs(p.vx) * 0.55; }
        if (p.y < 0) { p.y = 0; p.vy = Math.abs(p.vy) * 0.55; }
        if (p.y > H - h) { p.y = H - h; p.vy = -Math.abs(p.vy) * 0.55; }
        place(p);
        if (Math.abs(p.vx) + Math.abs(p.vy) + Math.abs(p.vr) > 2) moving = true;
      }
      if (moving) requestAnimationFrame(step); else running = false;
    };
    const wake = () => { if (!running) { running = true; last = performance.now(); requestAnimationFrame(step); } };

    P.forEach((p) => {
      let ox = 0, oy = 0;
      p.el.addEventListener('pointerdown', (e) => {
        if (!canDrag.matches) return;
        if (window.gsap) gsap.killTweensOf(p);
        p.drag = true; p.el.classList.add('grab'); p.el.style.zIndex = ++z;
        p.el.setPointerCapture(e.pointerId);
        const r = play.getBoundingClientRect();
        ox = e.clientX - r.left - p.x; oy = e.clientY - r.top - p.y;
        p.hx = [[e.clientX, e.clientY, performance.now()]];
        wake();
      });
      p.el.addEventListener('pointermove', (e) => {
        if (!p.drag) return;
        const r = play.getBoundingClientRect();
        const nx = e.clientX - r.left - ox, ny = e.clientY - r.top - oy;
        p.r = Math.max(-12, Math.min(12, (p.r + (nx - p.x) * 0.08) * 0.92));   // tilt while dragging
        p.x = nx; p.y = ny; place(p);
        p.hx.push([e.clientX, e.clientY, performance.now()]); if (p.hx.length > 6) p.hx.shift();
      });
      const release = () => {
        if (!p.drag) return;
        p.drag = false; p.el.classList.remove('grab');
        const a = p.hx[0], b = p.hx[p.hx.length - 1], t = Math.max(16, b[2] - a[2]) / 1000;
        p.vx = Math.max(-3000, Math.min(3000, (b[0] - a[0]) / t));
        p.vy = Math.max(-3000, Math.min(3000, (b[1] - a[1]) / t));
        p.vr = Math.max(-40, Math.min(40, p.vx * 0.02));
        wake();
      };
      p.el.addEventListener('pointerup', release);
      p.el.addEventListener('pointercancel', release);
    });

    $('.shuffle').addEventListener('click', () => tidy(true));
    const init = () => { if (canDrag.matches) tidy(false); else P.forEach((p) => { p.el.style.transform = ''; }); };
    init();
    addEventListener('resize', init);
    if (document.fonts) document.fonts.ready.then(init);
    window.__pcards = () => P.map((p) => [Math.round(p.x), Math.round(p.y)]);
  }
  /* ---------- Experience: line fills as you scroll, entries light up ---------- */
  const tl = $('.tl');
  if (tl && !still && window.gsap && window.ScrollTrigger) {
    gsap.fromTo('.tl-fill', { scaleY: 0 }, { scaleY: 1, ease: 'none',
      scrollTrigger: { trigger: tl, start: 'top 65%', end: 'bottom 65%', scrub: true } });
    document.querySelectorAll('.ti').forEach((li) => ScrollTrigger.create({
      trigger: li, start: 'top 65%', onToggle: (st) => li.classList.toggle('on', st.isActive || st.progress > 0),
      end: 'max' }));
  } else if (tl) document.querySelectorAll('.ti').forEach((li) => li.classList.add('on'));
})();
