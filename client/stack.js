// The column: slab n sits at height n. A white one lands, the column sinks by one, forever. Scrolling pulls it apart into the contract's layers.
import { WebGLRenderer, Scene, PerspectiveCamera, BoxGeometry, InstancedMesh, InstancedBufferAttribute, ShaderMaterial, Object3D, Color, Vector3 } from '/vendor/three.js';
const cv = document.getElementById('gl'), stage = document.getElementById('stage'), $ = (i) => document.getElementById(i);
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const N = 26, W = 3.5, H = 0.36, GAP = 0.035, STEP = H + GAP, CYCLE = 3.6;
let R; try { R = new WebGLRenderer({ canvas: cv, antialias: true, alpha: true }); } catch (e) { cv.remove(); }
if (R) {
  const scene = new Scene(), cam = new PerspectiveCamera(20, 1, 1, 100);
  const geo = new BoxGeometry(W, H, W), tint = new InstancedBufferAttribute(new Float32Array(N * 3), 3), seed = new InstancedBufferAttribute(new Float32Array(N), 1), shade = new InstancedBufferAttribute(new Float32Array(N), 1);
  geo.setAttribute('tint', tint); geo.setAttribute('seed', seed); geo.setAttribute('shade', shade);
  const mat = new ShaderMaterial({
    vertexShader: `attribute vec3 tint; attribute float seed; attribute float shade; varying vec3 vN,vP,vT; varying float vS,vO; void main(){ vN=normalize(mat3(instanceMatrix)*normal); vP=position; vT=tint; vS=seed; vO=shade; gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.); }`,
    fragmentShader: `varying vec3 vN,vP,vT; varying float vS,vO;
      float h(vec3 p){ p=fract((p+vec3(61.,37.,83.))*.3183+vS*.37+.1); p*=17.; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
      float n(vec3 x){ vec3 i=floor(x),f=fract(x); f=f*f*(3.-2.*f); return mix(mix(mix(h(i),h(i+vec3(1,0,0)),f.x),mix(h(i+vec3(0,1,0)),h(i+vec3(1,1,0)),f.x),f.y),mix(mix(h(i+vec3(0,0,1)),h(i+vec3(1,0,1)),f.x),mix(h(i+vec3(0,1,1)),h(i+vec3(1,1,1)),f.x),f.y),f.z); }
      void main(){ vec3 N=normalize(vN); float top=step(.5,N.y);
        float l=mix(N.x*.5+.0>N.z*.5?.62:.40,1.,top);
        float g=n(vP*9.)*.5+n(vP*28.)*.3+n(vP*80.)*.2; l*=.9+.2*g;
        float pit=smoothstep(.73,.8,n(vP*vec3(15.,22.,15.)+vS)); l*=1.-.22*pit;
        l*=mix(mix(.72,1.05,smoothstep(-${(H / 2).toFixed(3)},${(H / 2).toFixed(3)},vP.y)),1.,top);
        if(top>.5){ float d=max(abs(vP.x),abs(vP.z))/${(W / 2).toFixed(2)}; l*=1.-vO*.6*(1.-smoothstep(.75,1.15,d)); l*=1.+.1*smoothstep(.985,.995,d); }
        gl_FragColor=vec4(vT*l,1.); }`,
  });
  const mesh = new InstancedMesh(geo, mat, N); mesh.frustumCulled = false; scene.add(mesh);
  const C = { white: new Color(1, 1, 1), hero: new Color(0.2, 0.32, 1), free: new Color(1, 1, 1), bond: new Color(0.5, 0.63, 1), stake: new Color(0.17, 0.3, 1), code: new Color(0.075, 0.08, 0.1) };
  // three.js is bundled with colour management on; keep raw sRGB by writing gl_FragColor directly
  const o = new Object3D(), c = new Color(), v = new Vector3(), rnd = (n) => { const s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s); };
  const ease = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
  const group = (k) => (k < 2 ? 0 : k < 5 ? 1 : k < 10 ? 2 : 3), MID = [0.5, 3, 7];
  let w = 0, hgt = 0, mob = false;
  const size = () => { w = cv.clientWidth; hgt = cv.clientHeight; mob = w < 820; R.setPixelRatio(Math.min(devicePixelRatio, 2)); R.setSize(w, hgt, false); cam.aspect = w / hgt; };
  addEventListener('resize', size); size();
  const lays = [...document.querySelectorAll('.lay')], hero = [$('pitch'), $('apy')], word = $('word');
  let seen = true; new IntersectionObserver((e) => (seen = e[0].isIntersecting)).observe(stage);
  let t = 0, last = 0, sm = 0;
  function frame(now) {
    requestAnimationFrame(frame); if (!seen || document.hidden) { last = now; return; }
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    const raw = Math.min(1, Math.max(0, -stage.getBoundingClientRect().top / (stage.offsetHeight - innerHeight))); sm += (raw - sm) * (still ? 1 : 1 - Math.exp(-dt * 9));
    const ex = ease((sm - 0.04) / 0.22); if (!still && ex < 0.02) t += dt; else if (!still) { const p = (t / CYCLE) % 1; if (p < 0.97) t += dt * 2.5; }
    const k0 = still ? 0 : Math.floor(t / CYCLE), p = still ? 0.99 : (t / CYCLE) % 1;
    const fall = Math.min(1, p / 0.2), y0 = (1 - fall * fall) * 7, hit = p > 0.2 ? Math.exp(-(p - 0.2) * 26) * Math.sin((p - 0.2) * 60) * 0.035 : 0, sink = ease((p - 0.32) / 0.25);
    for (let i = 0; i < N; i++) { // i = 0 is the newest slab
      const id = k0 - i + 1000, g = group(i), spread = ex * (g === 0 ? 0 : g === 1 ? 1.7 : g === 2 ? 3.4 : 5.4);
      o.position.set((rnd(id) - 0.5) * 0.2, (i === 0 ? STEP + y0 * (1 - ex) : (1 - i) * STEP) - sink * STEP - spread - (i ? hit : 0), (rnd(id + 7) - 0.5) * 0.2);
      o.rotation.y = (rnd(id + 3) - 0.5) * 0.09 + ex * 0.0; o.updateMatrix(); mesh.setMatrixAt(i, o.matrix);
      const age = i === 0 ? 0 : i === 1 ? ease(p / 0.2) : 1; c.copy(C.white).lerp(C.hero, still && i === 0 ? 0 : age); c.lerp([C.free, C.bond, C.stake, C.code][g], ex);
      tint.setXYZ(i, c.r, c.g, c.b); seed.setX(i, id % 97);
      const above = i === 0 ? 0 : i === 1 ? ease((p - 0.05) / 0.15) : 1, edge = i === 2 || i === 5 || i === 10; shade.setX(i, above * (edge ? 1 - ex : 1));
    }
    mesh.instanceMatrix.needsUpdate = tint.needsUpdate = seed.needsUpdate = shade.needsUpdate = true;
    // focus travels down the layers as you scroll
    const s = (sm - 0.28) / 0.66 * 3, focus = ex * (0.4 + Math.min(2.4, Math.max(0, s - 0.4)) * 2.35);
    const dist = (mob ? 37 : 26) + ex * (mob ? 1 : 5), look = (mob ? 1.7 : -0.35) + (mob ? ex * 0.9 : 0) - focus, a = 0.72 + sm * 0.55;
    cam.position.set(Math.sin(a) * dist * 0.88, look + dist * 0.42, Math.cos(a) * dist * 0.88); cam.lookAt(0, look, 0); cam.updateProjectionMatrix(); cam.updateMatrixWorld();
    const out = 1 - ease(sm / 0.1); hero.forEach((e) => { e.style.opacity = out; e.style.visibility = out < 0.02 ? 'hidden' : ''; }); word.style.transform = `translateX(-50%) translateY(${ease(sm / 0.24) * (mob ? 0 : 130)}%)`; if (mob) word.style.opacity = out;
    lays.forEach((el, g) => { mesh.getMatrixAt(Math.round(MID[g]), o.matrix); v.setFromMatrixPosition(o.matrix).project(cam); const q = s - g, on = ease((q + 0.05) / 0.22) * (g === 2 ? 1 : 1 - ease((q - 0.8) / 0.2)); el.style.opacity = on; if (!mob) el.style.top = Math.min(hgt * 0.8, Math.max(hgt * 0.24, (0.5 - v.y / 2) * hgt)) + 'px'; });
    R.render(scene, cam);
  }
  requestAnimationFrame(frame);
}
