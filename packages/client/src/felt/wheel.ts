// The Tidewheel roulette wheel, built like a real one out of layers in CSS 3D: a thick wood bowl, the polished
// ball track, chrome diamonds, the turning rotor (coloured pockets, chrome frets, gold number ring), the domed cone
// and a gold turret. The rotor and the ball ring turn with CSS transitions to angles worked out from the winning
// pocket, so the ball always lands in the right number.
import { roulette } from '@paper-moon/rules';

const RR = '#b3121f', RK = '#111114', RG = '#0b7a3d';

const ring = (r1: number, r2: number, fill: string) =>
  `<path fill-rule="evenodd" d="M200,${200 - r2} a${r2},${r2} 0 1,0 0.01,0 Z M200,${200 - r1} a${r1},${r1} 0 1,0 0.01,0 Z" fill="${fill}"/>`;

/** Annular sector, angles in degrees clockwise from the top. */
function arc(r1: number, r2: number, a0: number, a1: number) {
  const pt = (r: number, a: number) => { const t = ((a - 90) * Math.PI) / 180; return [200 + r * Math.cos(t), 200 + r * Math.sin(t)].map(n => n.toFixed(2)).join(','); };
  return `M${pt(r2, a0)} A${r2},${r2} 0 0 1 ${pt(r2, a1)} L${pt(r1, a1)} A${r1},${r1} 0 0 0 ${pt(r1, a0)} Z`;
}

const defs = (p: string) => `<defs>
<radialGradient id="${p}wood" cx=".5" cy=".5" r=".5"><stop offset=".86" stop-color="#3b1708"/><stop offset=".93" stop-color="#7a3a17"/><stop offset=".97" stop-color="#9a5226"/><stop offset="1" stop-color="#4a1d0a"/></radialGradient>
<linearGradient id="${p}trk" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#c9864f"/><stop offset=".35" stop-color="#6a2d10"/><stop offset=".6" stop-color="#8a4420"/><stop offset="1" stop-color="#3a1506"/></linearGradient>
<linearGradient id="${p}gold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff1b8"/><stop offset=".45" stop-color="#e2b04a"/><stop offset="1" stop-color="#8a5c10"/></linearGradient>
<linearGradient id="${p}chr" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset=".3" stop-color="#b9bfc9"/><stop offset=".55" stop-color="#eef1f5"/><stop offset="1" stop-color="#6b7280"/></linearGradient>
<radialGradient id="${p}apr" cx=".5" cy=".5" r=".5"><stop offset=".82" stop-color="#1a0a04"/><stop offset=".9" stop-color="#5c2a10"/><stop offset="1" stop-color="#2a1006"/></radialGradient>
<radialGradient id="${p}cone" cx=".42" cy=".38" r=".62"><stop offset="0" stop-color="#4a5fae"/><stop offset=".55" stop-color="#1d2a5e"/><stop offset="1" stop-color="#0a1030"/></radialGradient>
<radialGradient id="${p}pk" cx=".5" cy=".5" r=".5"><stop offset=".52" stop-color="#000"/><stop offset=".62" stop-color="#2a1a10"/><stop offset=".64" stop-color="#140a05"/></radialGradient>
<radialGradient id="${p}gl" cx=".5" cy=".5" r=".5"><stop offset=".7" stop-color="#fff" stop-opacity="0"/><stop offset=".83" stop-color="#fff" stop-opacity=".22"/><stop offset=".86" stop-color="#fff" stop-opacity="0"/></radialGradient>
</defs>`;

const svg = (inner: string, p: string) => `<svg width="100%" height="100%" viewBox="0 0 400 400" aria-hidden="true">${defs(p)}${inner}</svg>`;
const z = (u: number) => `transform:translateZ(calc(var(--f) * ${u}))`;
const range = (a: number, b: number, s: number) => Array.from({ length: Math.ceil((b - a) / s) }, (_, i) => a + i * s);

function rotor(order: number[], p: string) {
  const n = order.length, st = 360 / n, o: string[] = [ring(104, 166, '#160b05')];
  order.forEach((v, i) => {
    const a0 = i * st - st / 2, a1 = a0 + st;
    const col = roulette.isZero(v) ? RG : roulette.REDS.has(v) ? RR : RK;
    o.push(`<path d="${arc(130, 165, a0, a1)}" fill="${col}"/><path d="${arc(106, 130, a0, a1)}" fill="url(#${p}pk)"/>`);
    const t = ((i * st - 90) * Math.PI) / 180, x = (200 + 151 * Math.cos(t)).toFixed(1), y = (200 + 151 * Math.sin(t)).toFixed(1);
    o.push(`<text x="${x}" y="${y}" transform="rotate(${(i * st).toFixed(2)} ${x} ${y})" text-anchor="middle" dominant-baseline="central" font-family="Inter,Arial" font-weight="800" font-size="${n === 37 ? 12.5 : 11.8}" fill="#fff">${roulette.label(v)}</text>`);
  });
  for (let i = 0; i < n; i++) {
    const a = (i * st - st / 2).toFixed(2);
    o.push(`<rect x="199.2" y="69" width="1.6" height="26" fill="url(#${p}chr)" transform="rotate(${a} 200 200)"/><rect x="199.4" y="35" width="1.2" height="35" fill="#e2b04a" opacity=".85" transform="rotate(${a} 200 200)"/>`);
  }
  o.push(`<circle cx="200" cy="200" r="165" fill="none" stroke="url(#${p}gold)" stroke-width="2"/><circle cx="200" cy="200" r="130.5" fill="none" stroke="url(#${p}gold)" stroke-width="1.4"/><circle cx="200" cy="200" r="105" fill="none" stroke="url(#${p}chr)" stroke-width="2.5"/><circle cx="200" cy="200" r="165" fill="url(#${p}gl)"/>`);
  return svg(o.join(''), p);
}

const cone = (p: string) => svg(`<circle cx="200" cy="200" r="104" fill="url(#${p}cone)"/>${range(0, 360, 45).map(a => `<circle cx="${(200 + 78 * Math.cos((a * Math.PI) / 180)).toFixed(1)}" cy="${(200 + 78 * Math.sin((a * Math.PI) / 180)).toFixed(1)}" r="3.2" fill="url(#${p}gold)"/>`).join('')}<circle cx="200" cy="200" r="66" fill="none" stroke="#ffffff" stroke-opacity=".08" stroke-width="10"/>`, p);

const turret = (p: string) => svg(`${[45, 135, 225, 315].map(a => `<g transform="rotate(${a} 200 200)"><rect x="196" y="128" width="8" height="72" rx="4" fill="url(#${p}gold)"/><circle cx="200" cy="130" r="8.5" fill="url(#${p}gold)"/><circle cx="198" cy="127.5" r="3" fill="#fff" opacity=".7"/></g>`).join('')}<circle cx="200" cy="200" r="26" fill="url(#${p}gold)"/><circle cx="210" cy="194" r="21" fill="#141d44"/><circle cx="192" cy="190" r="5" fill="#fff" opacity=".55"/>`, p);

/** One wheel. `p` keeps the SVG gradient ids apart when two wheels are on the page. */
export function wheelHtml(w: roulette.Wheel, p: string) {
  const q = (s: string) => p + s;
  const rim = svg(ring(188, 200, `url(#${q('r')}wood)`) + ring(188, 190.5, `url(#${q('r')}gold)`) + [192, 194.5, 197].map(r => `<circle cx="200" cy="200" r="${r}" fill="none" stroke="#2a0e04" stroke-opacity=".35" stroke-width=".6"/>`).join(''), q('r'));
  const track = svg(ring(174, 188, `url(#${q('k')}trk)`) + ring(174, 175.5, '#1a0802'), q('k'));
  const apron = svg(ring(166, 174, `url(#${q('a')}apr)`) + range(0, 360, 10).map(a => `<rect x="196.5" y="29" width="7" height="3.5" rx="1" fill="#d9c08a" opacity=".55" transform="rotate(${a} 200 200)"/>`).join(''), q('a'));
  const dia = svg(range(0, 360, 45).map(a => `<path d="M200,20 l5,5 l-5,9 l-5,-9 Z" fill="url(#${q('d')}chr)" stroke="#5b616d" stroke-width=".6" transform="rotate(${a + 22.5} 200 200)"/>`).join(''), q('d'));
  const walls = ['#3a1608', '#2e1106', '#240d04', '#1c0a03', '#140702'].map((c, i) => `<div class="wall" style="inset:${(0.4 + i * 0.25).toFixed(2)}%;background:radial-gradient(circle closest-side, ${c} 99%, transparent 100%);${z(-4 - i * 5)}"></div>`).join('');
  return `<div class="wt"><div class="wshadow" style="${z(-40)}"></div>${walls}
    <div class="lyr" style="${z(0)}">${apron}</div><div class="lyr" style="${z(12)}">${track}</div><div class="lyr" style="${z(16)}">${rim}</div><div class="lyr" style="${z(10)}">${dia}</div>
    <div class="idle"><div class="rot"><div class="lyr">${rotor(roulette.ORDER[w], q('o'))}</div><div class="lyr" style="${z(5)}">${cone(q('c'))}</div><div class="lyr" style="${z(18)}">${turret(q('t'))}</div></div>
      <div class="bring"><div class="trail"></div><div class="bsh rest"></div><div class="ball rest"></div></div></div>
    <div class="lyr glare" style="${z(24)}"></div></div>`;
}
