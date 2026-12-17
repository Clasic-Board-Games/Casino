// Rollhouse throw cam: when the shooter rolls, a 3D copy of the tub fades in over the felt, the camera swoops
// overhead, the dice tumble down the table along the path the server simulated (every seat plays the same one),
// bank off the rubber diamonds on the back wall and settle. The camera then drops in close, the roll shows big,
// and once the next betting window opens the camera swoops home while the stick slides the dice back to the band.
//
// The 3D felt is drawn from the live felt's own DOM (zones, labels, chips, puck), so it always matches the layout
// on screen, classic or crapless. three.js is loaded only when the first throw plays.
import { currentDice } from '../looks.js';
import type * as THREE_NS from 'three';
import { THROW_TABLE, THROW_TIMING, type TableView, type ThrowPath } from '@paper-moon/rules';
import { esc, fmt } from '../ui.js';

type Three = typeof THREE_NS;
const { len: L, wid: W, wall: WALL, band: BAND } = THROW_TABLE;
const RAIL = 2.2;
/** Box faces in three.js material order (+x, -x, +y, -y, +z, -z) and the number printed on each. */
const FACEV = [1, 6, 2, 5, 3, 4];
const FACEN: [number, number, number][] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const PIP: Record<number, [number, number][]> = {
  1: [[.5, .5]], 2: [[.27, .27], [.73, .73]], 3: [[.27, .27], [.5, .5], [.73, .73]], 4: [[.27, .27], [.73, .27], [.27, .73], [.73, .73]],
  5: [[.27, .27], [.73, .27], [.5, .5], [.27, .73], [.73, .73]], 6: [[.27, .24], [.73, .24], [.27, .5], [.73, .5], [.27, .76], [.73, .76]],
};
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const ease = (t: number) => (t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

export function dieSvg(v: number) {
  const d = currentDice(), face = d?.face ?? '#d42a1c', hi = d ? '#ffffff' : '#ff6a4f', pip = d?.pip ?? '#fbf8f1';
  return `<svg viewBox="0 0 100 100" aria-hidden="true"><rect x="4" y="4" width="92" height="92" rx="20" fill="${face}" stroke="${d?.edge ?? 'rgba(0,0,0,.25)'}" stroke-width="2"/><rect x="4" y="4" width="92" height="46" rx="20" fill="${hi}" opacity="${d ? '.18' : '.35'}"/>${PIP[v].map(([x, y]) => `<circle cx="${8 + x * 84}" cy="${8 + y * 84}" r="8.5" fill="${pip}"/>`).join('')}</svg>`;
}

// ---- sound: short synthesized clacks, no files ------------------------------------------------------------------
let ac: AudioContext | null = null;
let muted = localStorage.getItem('pm-throw-sound') === 'off';
function clack(kind: number, strength: number) {
  if (muted) return;
  try { ac ??= new AudioContext(); } catch { return; }
  if (ac.state === 'suspended') void ac.resume().catch(() => {});
  const dur = kind === 2 ? .09 : kind === 3 ? .04 : .06;
  const n = Math.floor(ac.sampleRate * dur);
  const buf = ac.createBuffer(1, n, ac.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, kind === 3 ? 6 : 3);
  const src = ac.createBufferSource(); src.buffer = buf;
  const f = ac.createBiquadFilter();
  f.type = kind === 0 ? 'lowpass' : 'bandpass';
  f.frequency.value = [700, 1100, 1500, 3400][kind];
  f.Q.value = kind === 0 ? .7 : 3;
  const g = ac.createGain(); g.gain.value = Math.min(1, strength / 22) * (kind === 2 ? 1 : .75) * .6;
  src.connect(f).connect(g).connect(ac.destination);
  src.start();
}

// ---- the 3D felt, drawn from the live DOM felt ------------------------------------------------------------------
/** Position of `el` inside `root` in layout pixels (ignores the felt's CSS tilt). */
function rel(el: HTMLElement, root: HTMLElement) {
  let x = 0, y = 0, e: HTMLElement | null = el;
  while (e && e !== root) { x += e.offsetLeft; y += e.offsetTop; e = e.offsetParent as HTMLElement | null; }
  return { x, y, w: el.offsetWidth, h: el.offsetHeight };
}
const visible = (c: string) => !!c && c !== 'transparent' && !/rgba\([^)]*,\s*0\)$/.test(c);

function drawFelt(g: CanvasRenderingContext2D, felt: HTMLElement, CW: number, CH: number) {
  const FW = felt.offsetWidth || 1116, FH = felt.offsetHeight || 524;
  const sx = CW / FW, sy = CH / FH;
  const gr = g.createRadialGradient(CW * .4, CH * .3, 20, CW * .45, CH * .45, CW * .7);
  gr.addColorStop(0, '#17876d'); gr.addColorStop(.55, '#0e5a49'); gr.addColorStop(1, '#0a4639');
  g.fillStyle = gr; g.fillRect(0, 0, CW, CH);
  for (let i = 0; i < 24000; i++) { g.fillStyle = `rgba(${Math.random() < .5 ? '255,255,255' : '0,0,0'},${Math.random() * .045})`; g.fillRect(Math.random() * CW, Math.random() * CH, 2, 2); }
  g.strokeStyle = 'rgba(242,193,78,.85)'; g.lineWidth = 5; g.strokeRect(3, 3, CW - 6, CH - 6);
  // The band by the diamond wall where the dice land.
  const bx = CW - (BAND / (2 * L)) * CW;
  g.save(); g.setLineDash([14, 12]); g.globalAlpha = .3; g.beginPath(); g.moveTo(bx, 10); g.lineTo(bx, CH - 10); g.stroke(); g.restore();
  g.save(); g.translate(CW - (BAND / (4 * L)) * CW, CH / 2); g.rotate(Math.PI / 2); g.fillStyle = 'rgba(242,193,78,.3)'; g.font = `400 ${Math.round(CH * .09)}px 'Alfa Slab One', Georgia, serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('ROLLHOUSE', 0, 0); g.restore();
  const zones = felt.querySelector<HTMLElement>('.zones');
  if (!zones) return;
  const skip = (e: Element) => !!e.closest('.stacks, .pk');
  for (const e of zones.querySelectorAll<HTMLElement>('*')) {
    if (skip(e)) continue;
    const cs = getComputedStyle(e);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    const r = rel(e, felt);
    const x = r.x * sx, y = r.y * sy, w = r.w * sx, h = r.h * sy;
    const bg = cs.backgroundColor, bw = parseFloat(cs.borderTopWidth) || 0;
    const rad = Math.min(parseFloat(cs.borderTopLeftRadius) || 0, r.w / 2, r.h / 2) * sx;
    if (visible(bg) || (bw && visible(cs.borderTopColor))) {
      g.beginPath(); g.roundRect(x, y, w, h, rad);
      if (visible(bg)) { g.fillStyle = bg; g.fill(); }
      if (bw && visible(cs.borderTopColor)) { g.strokeStyle = cs.borderTopColor; g.lineWidth = Math.max(2, bw * sx); g.stroke(); }
    }
    let text = '';
    for (const n of e.childNodes) if (n.nodeType === 3) text += n.textContent;
    text = text.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    if (cs.textTransform === 'uppercase') text = text.toUpperCase();
    const vertical = cs.writingMode.startsWith('vertical');
    const fs = parseFloat(cs.fontSize) * sx;
    g.save();
    g.translate(x + w / 2, y + h / 2);
    if (vertical) g.rotate(-Math.PI / 2);
    g.fillStyle = cs.color; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `${cs.fontWeight} ${fs}px ${cs.fontFamily}`;
    const room = (vertical ? h : w) * 1.02;
    const tw = g.measureText(text).width;
    if (tw > room && room > 0) g.scale(room / tw, 1);
    g.fillText(text, 0, 0);
    g.restore();
  }
}

/** Chips and pucks on the live felt, in table units, so the 3D felt carries the same bets. */
function readBets(felt: HTMLElement) {
  const FW = felt.offsetWidth || 1116, FH = felt.offsetHeight || 524;
  const toX = (px: number) => (px / FW) * 2 * L - L, toZ = (py: number) => (py / FH) * 2 * W - W;
  const chips = [...felt.querySelectorAll<HTMLElement>('.zones .chip')].map(c => {
    const r = rel(c, felt);
    const st = c.getAttribute('style') ?? '';
    const color = st.match(/radial-gradient\(circle,\s*(#[0-9a-fA-F]{6}|rgb\([^)]*\)) 0 68%/)?.[1] ?? '#c8102e';
    const ring = st.match(/box-shadow:\s*0 0 0 \d+px (#[0-9a-fA-F]{3,6}|rgb\([^)]*\))/)?.[1] ?? null;
    const layers = Math.round((Number(st.match(/translateY\(-(\d+)px\)/)?.[1] ?? 0)) / 2) + 1;
    return { x: toX(r.x + r.w / 2), z: toZ(r.y + r.h / 2), r: (r.w / 2 / FW) * 2 * L, color, ring, text: c.textContent ?? '', layers };
  });
  const pucks = [...felt.querySelectorAll<HTMLElement>('.zones .puck')].map(p => {
    const r = rel(p, felt);
    return { x: toX(r.x + r.w / 2), z: toZ(r.y + r.h / 2), on: p.classList.contains('on') };
  });
  const dice = [...felt.querySelectorAll<HTMLElement>('.band .die')].map(d => {
    const r = rel(d, felt);
    return { x: toX(r.x + r.w / 2), z: toZ(r.y + r.h / 2) };
  });
  return { chips, pucks, dice };
}

// ---- the throw cam ----------------------------------------------------------------------------------------------
interface Pose { p: THREE_NS.Vector3; t: THREE_NS.Vector3; u: THREE_NS.Vector3 }

export class ThrowCam {
  readonly el: HTMLDivElement;
  private T: Three | null = null;
  private loading: Promise<Three> | null = null;
  private renderer!: THREE_NS.WebGLRenderer;
  private scene!: THREE_NS.Scene;
  private cam!: THREE_NS.PerspectiveCamera;
  private feltTex!: THREE_NS.CanvasTexture;
  private feltCanvas = document.createElement('canvas');
  private betGroup!: THREE_NS.Group;
  private dice: { g: THREE_NS.Group; m: THREE_NS.Mesh }[] = [];
  private repaintDice: () => void = () => {};
  private diceKey = 'null';
  private rings: { m: THREE_NS.Mesh; t: number }[] = [];
  private camNow: Pose | null = null;
  private tween: { from: Pose; to: Pose; dur: number; lift: number; t: number; done: () => void } | null = null;
  private anim: ((dt: number) => boolean) | null = null;
  private last = 0;
  private raf = 0;
  private shake = 0;
  private skipping = false;
  private seq = -1;
  private holding: (() => void) | null = null;
  private holdUntil = 0;
  /** The table's phase from the latest update (the next betting window releases the camera). */
  private phase = '';
  /** Your win or loss for the roll on the card, once the table has settled it. */
  private netHtml = '';
  private chipMats = new Map<string, THREE_NS.Material[]>();
  /** True while the overlay is showing a throw. */
  active = false;

  constructor(host: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'throwcam';
    this.el.innerHTML = `<canvas></canvas><div class="tcflash"></div><div class="tchint">Dice must hit the back wall</div>
      <div class="tccard" aria-live="polite"></div>
      <div class="tcbtns"><button class="tcsnd" title="Dice sound" aria-label="Dice sound">${muted ? '🔇' : '🔊'}</button><button class="tcskip">Skip ›</button></div>`;
    host.appendChild(this.el);
    this.el.querySelector('.tcskip')!.addEventListener('click', e => { e.stopPropagation(); this.skip(); });
    this.el.querySelector('.tcsnd')!.addEventListener('click', e => {
      e.stopPropagation(); muted = !muted; localStorage.setItem('pm-throw-sound', muted ? 'off' : 'on');
      (e.currentTarget as HTMLElement).textContent = muted ? '🔇' : '🔊';
    });
    this.el.querySelector('.tccard')!.addEventListener('click', () => this.skip());
  }

  /** Start loading three.js early so the first throw doesn't wait on it. */
  preload() { void this.load().catch(() => {}); }

  private load() {
    this.loading ??= import('three').then(T => { this.T = T; this.build(T); return T; });
    return this.loading;
  }

  private build(T: Three) {
    const canvas = this.el.querySelector('canvas')!;
    const r = this.renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: false });
    r.setPixelRatio(Math.min(devicePixelRatio, 2));
    r.shadowMap.enabled = true; r.shadowMap.type = T.PCFSoftShadowMap;
    r.outputColorSpace = T.SRGBColorSpace; r.toneMapping = T.ACESFilmicToneMapping; r.toneMappingExposure = 1.05;
    const scene = this.scene = new T.Scene();
    scene.background = new T.Color('#0f1115');
    this.cam = new T.PerspectiveCamera(40, 16 / 9, .5, 400);
    const tex = (w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void) => {
      const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d')!, w, h);
      const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8; return t;
    };
    // Felt.
    this.feltCanvas.width = 2048; this.feltCanvas.height = Math.round(2048 * W / L);
    this.feltTex = new T.CanvasTexture(this.feltCanvas); this.feltTex.colorSpace = T.SRGBColorSpace; this.feltTex.anisotropy = 8;
    const felt = new T.Mesh(new T.PlaneGeometry(2 * L, 2 * W), new T.MeshStandardMaterial({ map: this.feltTex, roughness: .95 }));
    felt.rotation.x = -Math.PI / 2; felt.receiveShadow = true; scene.add(felt);
    // Walls: plain felt-green sides, the rubber-diamond wall at the far end.
    const wallMat = new T.MeshStandardMaterial({ color: '#0b3d32', roughness: .95 });
    const box = (w: number, h: number, d: number, x: number, y: number, z: number, m: THREE_NS.Material) => {
      const b = new T.Mesh(new T.BoxGeometry(w, h, d), m); b.position.set(x, y, z); b.receiveShadow = true; scene.add(b); return b;
    };
    box(2 * L, WALL, .4, 0, WALL / 2, -W - .2, wallMat); box(2 * L, WALL, .4, 0, WALL / 2, W + .2, wallMat); box(.4, WALL, 2 * W, -L - .2, WALL / 2, 0, wallMat);
    box(.4, WALL, 2 * W, L + .2, WALL / 2, 0, new T.MeshStandardMaterial({ color: '#121917', roughness: .8 }));
    const pyr = new T.ConeGeometry(.42, .34, 4, 1); pyr.rotateY(Math.PI / 4); pyr.rotateZ(Math.PI / 2);
    const cols = Math.floor(2 * W / .6), rows = Math.floor((WALL - .2) / .6);
    const inst = new T.InstancedMesh(pyr, new T.MeshStandardMaterial({ color: '#2b3a35', roughness: .55, flatShading: true }), cols * rows);
    const mm = new T.Matrix4(); let k = 0;
    for (let rr = 0; rr < rows; rr++) for (let c = 0; c < cols; c++) { mm.makeTranslation(L - .17, .42 + rr * .6, -W + .3 + c * .6 + (rr % 2 ? .3 : 0)); inst.setMatrixAt(k++, mm); }
    inst.receiveShadow = true; scene.add(inst);
    const gold = new T.MeshStandardMaterial({ color: '#f2c14e', metalness: .8, roughness: .3 });
    box(.12, .12, 2 * W, L - .05, WALL - .05, 0, gold);
    // Padded leather rail, gold piping, wood apron.
    const ring = (ow: number, oh: number, rad: number) => {
      const s = new T.Shape(); const x = -ow / 2, y = -oh / 2;
      s.moveTo(x + rad, y); s.lineTo(x + ow - rad, y); s.quadraticCurveTo(x + ow, y, x + ow, y + rad); s.lineTo(x + ow, y + oh - rad);
      s.quadraticCurveTo(x + ow, y + oh, x + ow - rad, y + oh); s.lineTo(x + rad, y + oh); s.quadraticCurveTo(x, y + oh, x, y + oh - rad);
      s.lineTo(x, y + rad); s.quadraticCurveTo(x, y, x + rad, y); return s;
    };
    const hole = () => { const h = new T.Path(); h.moveTo(-L - .4, -W - .4); h.lineTo(L + .4, -W - .4); h.lineTo(L + .4, W + .4); h.lineTo(-L - .4, W + .4); h.lineTo(-L - .4, -W - .4); return h; };
    const rs = ring(2 * L + 2 * RAIL + .8, 2 * W + 2 * RAIL + .8, 2.2); rs.holes.push(hole());
    const railG = new T.ExtrudeGeometry(rs, { depth: .5, bevelEnabled: true, bevelThickness: .5, bevelSize: .45, bevelSegments: 5, curveSegments: 10 });
    railG.rotateX(-Math.PI / 2);
    const rail = new T.Mesh(railG, new T.MeshStandardMaterial({ color: '#2a160d', roughness: .55 }));
    rail.position.y = WALL; rail.receiveShadow = true; scene.add(rail);
    for (const [x, z, l, v] of [[0, -W - .42, 2 * L + .8, 0], [0, W + .42, 2 * L + .8, 0], [-L - .42, 0, 2 * W + .8, 1], [L + .42, 0, 2 * W + .8, 1]]) {
      const p = new T.Mesh(new T.CylinderGeometry(.09, .09, l, 8), gold); p.rotation.z = Math.PI / 2; if (v) p.rotation.y = Math.PI / 2; p.position.set(x, WALL + .02, z); scene.add(p);
    }
    const ap = ring(2 * L + 2 * RAIL + 2, 2 * W + 2 * RAIL + 2, 2.8); ap.holes.push(hole());
    const apG = new T.ExtrudeGeometry(ap, { depth: WALL + .4, bevelEnabled: true, bevelThickness: .2, bevelSize: .2, bevelSegments: 2 }); apG.rotateX(-Math.PI / 2);
    const apron = new T.Mesh(apG, new T.MeshStandardMaterial({ color: '#7a3f22', roughness: .45 })); apron.position.y = -.4; scene.add(apron);
    // Lights.
    scene.add(new T.HemisphereLight('#ffe9c4', '#1b1020', .85));
    const key = new T.DirectionalLight('#fff1d6', 1.6); key.position.set(-4, 50, 6); key.castShadow = true; key.shadow.mapSize.set(2048, 2048);
    Object.assign(key.shadow.camera, { left: -24, right: 24, top: 14, bottom: -14, near: 5, far: 90 }); key.shadow.bias = -.0006; key.shadow.normalBias = .02;
    scene.add(key);
    for (const x of [-12, 0, 12]) { const p = new T.PointLight('#ffd49a', 22, 40, 1.6); p.position.set(x, 16, 0); scene.add(p); }
    // Bets (rebuilt from the live felt for each throw).
    this.betGroup = new T.Group(); scene.add(this.betGroup);
    // Dice: rounded red cubes with cream pips (or the shooter's Locker casino dice, repainted per throw).
    const paintFace = (g: CanvasRenderingContext2D, w: number, v: number) => {
      const d = currentDice();
      const gg = g.createRadialGradient(80, 70, 10, 128, 128, 190);
      if (d) { gg.addColorStop(0, '#ffffff'); gg.addColorStop(.25, d.face); gg.addColorStop(1, d.edge); }
      else { gg.addColorStop(0, '#ff6a4f'); gg.addColorStop(.8, '#c4231b'); gg.addColorStop(1, '#9c1712'); }
      g.fillStyle = gg; g.fillRect(0, 0, w, w);
      for (const [px, py] of PIP[v]) {
        const x = px * w, y = py * w, rr = w * .088;
        g.fillStyle = 'rgba(0,0,0,.35)'; g.beginPath(); g.arc(x + 2, y + 3, rr + 2, 0, 7); g.fill();
        g.fillStyle = d?.pip ?? '#fbf8f1'; g.beginPath(); g.arc(x, y, rr, 0, 7); g.fill();
        g.fillStyle = 'rgba(0,0,0,.12)'; g.beginPath(); g.arc(x + rr * .25, y + rr * .3, rr * .7, 0, 7); g.fill();
      }
    };
    const faceMats = FACEV.map(v => new T.MeshPhysicalMaterial({
      map: tex(256, 256, (g, w) => paintFace(g, w, v)), roughness: .22, clearcoat: 1, clearcoatRoughness: .12,
    }));
    this.repaintDice = () => {
      const key = JSON.stringify(currentDice());
      if (key === this.diceKey) return;
      this.diceKey = key;
      faceMats.forEach((m, i) => {
        const c = (m.map as THREE_NS.CanvasTexture).image as HTMLCanvasElement;
        paintFace(c.getContext('2d')!, c.width, FACEV[i]);
        m.map!.needsUpdate = true;
      });
    };
    const geo = new T.BoxGeometry(1, 1, 1, 7, 7, 7);
    { const p = geo.attributes.position, n = geo.attributes.normal, rr = .15, h = .5 - rr, v = new T.Vector3(), c = new T.Vector3();
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i);
        c.set(Math.max(-h, Math.min(h, v.x)), Math.max(-h, Math.min(h, v.y)), Math.max(-h, Math.min(h, v.z)));
        const d = v.clone().sub(c).normalize();
        p.setXYZ(i, c.x + d.x * rr, c.y + d.y * rr, c.z + d.z * rr); n.setXYZ(i, d.x, d.y, d.z);
      } }
    this.dice = [0, 1].map(i => {
      const g = new T.Group(); const m = new T.Mesh(geo, faceMats); m.castShadow = true; m.receiveShadow = true; g.add(m); scene.add(g);
      g.position.set(-15.5 + i * 1.3, .5, -.6 + i * 1.2); g.rotation.y = i ? .5 : -.3;
      return { g, m };
    });
    const rm = new T.MeshBasicMaterial({ color: '#ffd66e', transparent: true, opacity: 0, side: T.DoubleSide, depthWrite: false });
    this.rings = [0, 1].map(() => { const m = new T.Mesh(new T.RingGeometry(.6, .9, 40), rm.clone()); m.rotation.y = Math.PI / 2; scene.add(m); return { m, t: 9 }; });
    new ResizeObserver(() => this.resize()).observe(this.el);
    this.resize();
  }

  private resize() {
    if (!this.T) return;
    const w = this.el.clientWidth, h = this.el.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.cam.aspect = w / h; this.cam.updateProjectionMatrix();
  }

  // ---- camera poses ----
  private get tanH() { return Math.tan((20 * Math.PI) / 180); }
  /** Close to the table view on screen: the tub seen from the players' side, tilted like the live felt. */
  private poseSeat(): Pose {
    const T = this.T!; const a = this.cam.aspect, th = this.tanH;
    const d = Math.max((2 * L + RAIL) / (2 * th * a), (2 * W + RAIL) * .62 / (2 * th)) * .97;
    const el = (60 * Math.PI) / 180;
    return { p: new T.Vector3(0, d * Math.sin(el), d * Math.cos(el) + .6), t: new T.Vector3(0, 0, .6), u: new T.Vector3(0, 1, 0) };
  }
  private poseTop(): Pose {
    const T = this.T!; const th = this.tanH;
    const d = Math.max((2 * W + 2 * RAIL + 1) / (2 * th), (2 * L + 2 * RAIL + 1) / (2 * th * this.cam.aspect));
    return { p: new T.Vector3(0, d, .001), t: new T.Vector3(0, 0, 0), u: new T.Vector3(0, 0, -1) };
  }
  /** Straight down over the dice, with them in the upper part of the screen and the roll card below. */
  private poseZoom(): Pose {
    const T = this.T!; const th = this.tanH;
    const [a, b] = this.dice.map(d => d.g.position);
    const m = new T.Vector3().addVectors(a, b).multiplyScalar(.5); m.y = 0;
    const d = Math.max((Math.abs(a.z - b.z) + 2.6) / (.62 * th), (Math.abs(a.x - b.x) + 3) / (2 * th * this.cam.aspect), 7 / th);
    m.z += .42 * d * th;
    const hw = d * th * this.cam.aspect;
    m.x = Math.min(m.x, L + RAIL + 1.5 - hw);
    return { p: new T.Vector3(m.x, d, m.z + .001), t: m, u: new T.Vector3(0, 0, -1) };
  }
  private goCam(to: Pose, ms: number, lift = 0) {
    if (reduced() || this.skipping) { this.camNow = to; return Promise.resolve(); }
    return new Promise<void>(done => { this.tween = { from: this.camNow!, to, dur: ms / 1000, lift, t: 0, done }; });
  }

  // ---- per throw ----
  private chipMat(color: string, text: string, ring: string | null) {
    const T = this.T!;
    const key = `${color}|${text}|${ring}`;
    let m = this.chipMats.get(key);
    if (m) return m;
    const top = document.createElement('canvas'); top.width = top.height = 128;
    const g = top.getContext('2d')!;
    g.fillStyle = ring ?? color; g.beginPath(); g.arc(64, 64, 64, 0, 7); g.fill();
    g.fillStyle = color; g.beginPath(); g.arc(64, 64, ring ? 56 : 64, 0, 7); g.fill();
    g.fillStyle = '#fbf8f1'; for (let i = 0; i < 6; i++) { g.save(); g.translate(64, 64); g.rotate((i * Math.PI) / 3); g.fillRect(-6, -56, 12, 18); g.restore(); }
    g.strokeStyle = '#fbf8f1'; g.lineWidth = 3; g.beginPath(); g.arc(64, 64, 36, 0, 7); g.stroke();
    g.fillStyle = '#f4efe6'; g.beginPath(); g.arc(64, 64, 29, 0, 7); g.fill();
    g.fillStyle = ring ? '#14100c' : color; g.font = `900 ${text.length > 3 ? 16 : 22}px Inter, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, 64, 66);
    const t = new T.CanvasTexture(top); t.colorSpace = T.SRGBColorSpace;
    m = [new T.MeshStandardMaterial({ color, roughness: .5 }), new T.MeshStandardMaterial({ map: t, roughness: .45 }), new T.MeshStandardMaterial({ color })];
    this.chipMats.set(key, m);
    return m;
  }
  private dress(felt: HTMLElement) {
    const T = this.T!;
    drawFelt(this.feltCanvas.getContext('2d')!, felt, this.feltCanvas.width, this.feltCanvas.height);
    this.feltTex.needsUpdate = true;
    this.betGroup.clear();
    const { chips, pucks } = readBets(felt);
    for (const c of chips) {
      const r = Math.max(.5, Math.min(.9, c.r * 1.25));
      const geo = new T.CylinderGeometry(r, r, .13, 32);
      for (let i = 0; i < Math.min(8, c.layers); i++) {
        const m = new T.Mesh(geo, this.chipMat(c.color, i === c.layers - 1 ? c.text : '', c.ring));
        m.position.set(c.x, .065 + i * .135, c.z); m.castShadow = true; m.receiveShadow = true; this.betGroup.add(m);
      }
    }
    for (const p of pucks) {
      const t = document.createElement('canvas'); t.width = t.height = 128; const g = t.getContext('2d')!;
      g.fillStyle = p.on ? '#fbf8f1' : '#14161b'; g.beginPath(); g.arc(64, 64, 64, 0, 7); g.fill();
      g.strokeStyle = p.on ? '#14161b' : '#fbf8f1'; g.lineWidth = 6; g.beginPath(); g.arc(64, 64, 54, 0, 7); g.stroke();
      g.fillStyle = p.on ? '#14161b' : '#fbf8f1'; g.font = '900 40px Inter, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(p.on ? 'ON' : 'OFF', 64, 67);
      const tx = new T.CanvasTexture(t); tx.colorSpace = T.SRGBColorSpace;
      const m = new T.Mesh(new T.CylinderGeometry(.75, .75, .28, 32), [new T.MeshStandardMaterial({ color: '#d9d4ca' }), new T.MeshStandardMaterial({ map: tx }), new T.MeshStandardMaterial({ color: '#111' })]);
      m.position.set(p.x, .14, p.z); m.castShadow = true; this.betGroup.add(m);
    }
    return readBets(felt).dice;
  }

  private loop = (now: number) => {
    const T = this.T!;
    const dt = Math.min(.05, (now - (this.last || now)) / 1000); this.last = now;
    if (this.tween) {
      const tw = this.tween; tw.t += dt / tw.dur; const k = ease(Math.min(1, tw.t));
      this.camNow = { p: tw.from.p.clone().lerp(tw.to.p, k), t: tw.from.t.clone().lerp(tw.to.t, k), u: tw.from.u.clone().lerp(tw.to.u, k) };
      this.camNow.p.y += Math.sin(Math.PI * k) * tw.lift;
      if (tw.t >= 1) { this.camNow = tw.to; this.tween = null; tw.done(); }
    }
    if (this.anim && this.anim(dt)) this.anim = null;
    if (this.holding && this.phase === 'betting' && now >= this.holdUntil) { const h = this.holding; this.holding = null; h(); }
    for (const r of this.rings) { r.t += dt * 1.6; const k = Math.min(1, r.t); r.m.scale.setScalar(1 + k * 2.2); (r.m.material as THREE_NS.MeshBasicMaterial).opacity = (1 - k) * .9; }
    if (this.camNow) {
      this.cam.position.copy(this.camNow.p); this.cam.up.copy(this.camNow.u).normalize(); this.cam.lookAt(this.camNow.t);
      if (this.shake > 0) { this.shake = Math.max(0, this.shake - dt); this.cam.position.x += (Math.random() - .5) * this.shake * .6; this.cam.position.z += (Math.random() - .5) * this.shake * .6; }
    }
    void T;
    this.renderer.render(this.scene, this.cam);
    this.raf = this.active ? requestAnimationFrame(this.loop) : 0;
  };

  private skip() {
    if (!this.active) return;
    if (this.holding) { const h = this.holding; this.holding = null; h(); return; }
    this.skipping = true;
    if (this.tween) { const tw = this.tween; this.tween = null; this.camNow = tw.to; tw.done(); }
  }

  /** Play one throw. Resolves once the dice have stopped and the roll is up on the card. */
  async play(v: TableView, path: ThrowPath, felt: HTMLElement, onLanded: () => void) {
    if (path.seq === this.seq) return;
    this.seq = path.seq;
    let T: Three;
    try { T = await this.load(); } catch { onLanded(); return; }
    const roll = v.dice!.roll!;
    this.skipping = false; this.holding = null;
    this.repaintDice();
    this.resize();
    const home = this.dress(felt);
    const want = [roll.d1, roll.d2];
    const card = this.el.querySelector<HTMLElement>('.tccard')!;
    card.classList.remove('show'); card.innerHTML = '';
    const f = path.f, n = path.frames;
    const at = (fi: number, die: number) => { const o = fi * 14 + die * 7; return [f[o] / 100, f[o + 1] / 100, f[o + 2] / 100, f[o + 3] / 1e4, f[o + 4] / 1e4, f[o + 5] / 1e4, f[o + 6] / 1e4]; };
    // Turn each die model so the rolled number is the face that ends on top, keeping the die's look unchanged now.
    const from = this.dice.map((d, i) => {
      const visual = d.m.getWorldQuaternion(new T.Quaternion());
      const up = new T.Vector3(...FACEN[path.up[i]]), wantN = new T.Vector3(...FACEN[FACEV.indexOf(want[i])]);
      const rq = new T.Quaternion().setFromUnitVectors(wantN, up);
      if (wantN.dot(up) < -.99) rq.setFromAxisAngle(Math.abs(up.x) > .5 ? new T.Vector3(0, 1, 0) : new T.Vector3(1, 0, 0), Math.PI);
      d.m.quaternion.copy(rq);
      d.g.quaternion.copy(visual.multiply(rq.clone().invert()));
      return { p: d.g.position.clone(), q: d.g.quaternion.clone() };
    });
    // Start where the live felt is, then fade in.
    this.camNow = this.poseSeat();
    this.active = true;
    document.body.classList.add('throwcam-on');
    this.el.classList.add('on');
    this.el.querySelector('.tchint')!.classList.add('show');
    this.last = 0;
    if (!this.raf) this.raf = requestAnimationFrame(this.loop);
    // 1) Swoop overhead while the dice lift into the shooter's throw.
    const swoopMs = THROW_TIMING.swoop;
    const startQ = [0, 1].map(i => { const s = at(0, i); return new T.Quaternion(s[3], s[4], s[5], s[6]); });
    let lt = 0;
    this.anim = dt => {
      lt += dt / (swoopMs / 1000);
      const k = this.skipping ? 1 : ease(Math.min(1, Math.max(0, (lt - .35) / .65)));
      this.dice.forEach((d, i) => {
        const s = at(0, i);
        d.g.position.lerpVectors(from[i].p, new T.Vector3(s[0], s[1], s[2]), k); d.g.position.y += Math.sin(Math.PI * k) * 2.5;
        d.g.quaternion.slerpQuaternions(from[i].q, startQ[i], k);
      });
      return lt >= 1 || this.skipping;
    };
    await this.goCam(this.poseTop(), swoopMs, 6);
    // 2) The recorded throw.
    await new Promise<void>(done => {
      let t = 0, ev = 0;
      const qa = new T.Quaternion(), qb = new T.Quaternion();
      this.anim = dt => {
        t = this.skipping ? 1e9 : t + dt;
        const fi = t * path.fps; const i0 = Math.min(n - 1, Math.floor(fi)), i1 = Math.min(n - 1, i0 + 1), u = Math.min(1, fi - Math.floor(fi));
        this.dice.forEach((d, i) => {
          const A = at(i0, i), B = at(i1, i);
          d.g.position.set(A[0] + (B[0] - A[0]) * u, A[1] + (B[1] - A[1]) * u, A[2] + (B[2] - A[2]) * u);
          qa.set(A[3], A[4], A[5], A[6]); qb.set(B[3], B[4], B[5], B[6]); d.g.quaternion.slerpQuaternions(qa, qb, u);
        });
        while (ev < path.hits.length && path.hits[ev] <= fi) {
          const [, kind, die, s10] = path.hits.slice(ev, ev + 4); ev += 4;
          if (this.skipping) continue;
          clack(kind, s10 / 10);
          if (kind === 2) {
            const r = this.rings[die]; const p = this.dice[die].g.position;
            r.m.position.set(L - .2, Math.max(.6, p.y), p.z); r.t = 0; this.shake = .3;
            const fl = this.el.querySelector<HTMLElement>('.tcflash')!;
            const pr = new T.Vector3(L, p.y, p.z).project(this.cam);
            fl.style.setProperty('--fx', `${(pr.x + 1) * 50}%`); fl.style.setProperty('--fy', `${(1 - pr.y) * 50}%`);
            fl.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 450 });
          }
        }
        if (i0 >= n - 1) { done(); return true; }
        return false;
      };
    });
    this.el.querySelector('.tchint')!.classList.remove('show');
    // 3) Drop in close over the dice and show the roll big.
    await this.goCam(this.poseZoom(), THROW_TIMING.zoom);
    const c = roll.call;
    const cls = /seven out|craps/i.test(c) ? 'lose' : /winner/i.test(c) ? 'win' : /point is/i.test(c) ? 'pt' : '';
    card.innerHTML = `<div class="tcfaces">${dieSvg(roll.d1)}<span class="op">+</span>${dieSvg(roll.d2)}<span class="op">=</span><span class="tot">${roll.total}</span></div><div class="tccall ${cls}">${esc(c)}</div><div class="tcnet">${this.netHtml}</div>`;
    card.classList.add('show');
    onLanded();
    // 4) Hold until the next betting window opens (or someone taps the card), then swoop home.
    // At least 2.4 s on the card, at most 8 s.
    this.holdUntil = performance.now() + 2400;
    await new Promise<void>(done => { this.holding = done; setTimeout(() => { if (this.holding === done) { this.holding = null; done(); } }, 8000); });
    this.holding = null;
    card.classList.remove('show');
    this.skipping = false;
    const endQ = this.dice.map((d, i) => {
      // Flat, with the rolled face up and square to the table (how the live felt shows the dice in the band).
      const up = new T.Vector3(...FACEN[path.up[i]]);
      return new T.Quaternion().setFromUnitVectors(up, new T.Vector3(0, 1, 0));
    });
    const startP = this.dice.map(d => d.g.position.clone()), startR = this.dice.map(d => d.g.quaternion.clone());
    const dest = this.dice.map((_, i) => home[i] ? new T.Vector3(home[i].x, .5, home[i].z) : new T.Vector3(L - BAND / 2, .5, i ? 1.4 : -1.4));
    let st = 0;
    this.anim = dt => {
      st += dt / .9; const k = ease(Math.min(1, Math.max(0, st)));
      this.dice.forEach((d, i) => { d.g.position.lerpVectors(startP[i], dest[i], k); d.g.quaternion.slerpQuaternions(startR[i], endQ[i], k); });
      return st >= 1;
    };
    await this.goCam(this.poseSeat(), 1100, 5);
    this.el.classList.remove('on');
    await wait(reduced() ? 0 : 350);
    document.body.classList.remove('throwcam-on');
    this.active = false;
  }

  /** Called on every table update: shows your win or loss on the card; the next betting window releases the camera. */
  view(v: TableView) {
    const me = v.you != null ? v.seats[v.you] : null;
    const net = this.el.querySelector<HTMLElement>('.tcnet');
    if (v.phase === 'dealing') this.netHtml = '';
    if (v.phase === 'result' && me?.lastNet != null) {
      this.netHtml = me.lastNet === 0 ? '' : `<b class="${me.lastNet > 0 ? 'win' : 'loss'}">${me.lastNet > 0 ? 'You win' : 'You lose'} ${fmt(Math.abs(me.lastNet))}</b>`;
      if (net && net.innerHTML !== this.netHtml) net.innerHTML = this.netHtml;
    }
    this.phase = v.phase;
  }
}
