// Craps felts for Domeroll and Rollhouse, drawn from the approved mockups at a fixed design size and zoomed to fit
// (CSS zoom keeps text sharp, unlike a scale transform).
//  - Rollhouse: the 3D tub. A tilted felt with the Pass line wrapping the left side, the Climb across the back, the
//    number boxes with a gold ODDS/LAY strip, Come, Field, Big 6/8, Don't pass + LAY ODDS, Pass line + PASS ODDS and
//    the proposition panel; the dice land in the band by the diamond wall.
//  - Domeroll: the glass dome above a flat layout (desktop), or the upright phone layout with Table / Props tabs.
import { craps, type TableView } from '@paper-moon/rules';
import { V, send, spotChips } from '../table.js';
import { esc, toast } from '../ui.js';
import type { Felt } from './index.js';
import { patch, q } from './util.js';
import { ThrowCam } from './throw3d.js';

const PIPS: Record<number, number[]> = { 1: [5], 2: [1, 9], 3: [1, 5, 9], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9] };
const face = (n: number, cls: string) => `<div class="face ${cls}">${Array.from({ length: 9 }, (_, i) => `<i${PIPS[n].includes(i + 1) ? ' class="p"' : ''}></i>`).join('')}</div>`;
/** rotateX / rotateY that bring each face to the front. */
const ROT: Record<number, [number, number]> = { 1: [0, 0], 2: [-90, 0], 3: [0, -90], 4: [0, 90], 5: [90, 0], 6: [0, 180] };
const cube = () => `<div class="die"><div class="cube">${face(1, 'f1')}${face(2, 'f2')}${face(3, 'f3')}${face(4, 'f4')}${face(5, 'f5')}${face(6, 'f6')}</div></div>`;

const PLACE: Record<number, string> = { 2: '11:2', 3: '11:4', 4: '9:5', 5: '7:5', 6: '7:6', 8: '7:6', 9: '7:5', 10: '9:5', 11: '11:4', 12: '11:2' };
const TRUE: Record<number, string> = { 2: '6:1', 3: '3:1', 4: '2:1', 5: '3:2', 6: '6:5', 8: '6:5', 9: '3:2', 10: '2:1', 11: '3:1', 12: '6:1' };
const LAYP: Record<number, string> = { 2: '1:6', 3: '1:3', 4: '1:2', 5: '2:3', 6: '5:6', 8: '5:6', 9: '2:3', 10: '1:2', 11: '1:3', 12: '1:6' };

let numberMode: 'place' | 'buy' | 'lay' = 'place';
/** Press mode: the next bet you tap doubles. */
let pressing = false;
/** Bets that the Bets On/Off button covers (they stay on the felt while off). */
const OFFABLE = /^(place|buy|lay|hard|big|comeOdds)\d+$/;
/** Come and don't come bets sit in the number box they travelled to (like a dealer moves them), odds on the gold strip. */
const numChips = (n: number) => `comePt${n} dcPt${n} place${n} buy${n} lay${n}`;
/** Your Bets On/Off state: your call, or the table default (off on the come-out roll, on once a point is set). */
const betsWorking = (v: TableView) => { const me = v.you != null ? v.seats[v.you] : null; return me?.working ?? v.dice!.point != null; };
let lastSeq = -1;
let phoneTab: 'table' | 'props' = 'table';
/** Set after the felt is rebuilt: put the dice back on the last roll without animating. */
let faces = true;

const numbersOf = (v: TableView) => (v.dice!.crapless ? [2, 3, 4, 5, 6, 8, 9, 10, 11, 12] : [4, 5, 6, 8, 9, 10]);
const numSub = (n: number) => numberMode === 'place' ? `place ${PLACE[n]}` : numberMode === 'buy' ? `buy ${TRUE[n]} −5%` : `lay ${LAYP[n]} −5%`;

interface ZOpt { cls?: string; style?: string; chips?: string; lbl?: string; sub?: string; extra?: string }
/** One betting spot. `chips` lists the bet keys whose chips sit on it (defaults to the spot itself). */
function zone(spot: string | null, o: ZOpt) {
  const chips = o.chips ?? spot ?? '';
  return `<div class="z ${o.cls ?? ''}" ${spot ? `data-spot="${spot}"` : ''} style="${o.style ?? ''}">${o.extra ?? ''}<span class="zt">${o.lbl ? `<span class="zl">${o.lbl}</span>` : ''}${o.sub ? `<span class="zs">${o.sub}</span>` : ''}</span>${chips ? `<span class="zc" data-chips="${chips}"></span>` : ''}</div>`;
}
const at = (x: number, y: number, w: number, h: number) => `left:${x}%;top:${y}%;width:${w}%;height:${h}%`;
const climbLights = (k: 'small' | 'tall' | 'all') => `<span class="lights" data-lights="${k}">${craps.CLIMB[k].nums.map(n => `<i data-n="${n}">${n}</i>`).join('')}</span>`;

// ---- Rollhouse: tilted tub, zone geometry from the mockup (percent of the betting area) ----------------------------
function rollhouseZones(v: TableView) {
  const d = v.dice!;
  const nums = numbersOf(v);
  const bw = 71 / nums.length;
  const M = (x: number, y: number, w: number, h: number) => at(5 + (x * 66) / 71, y, (w * 66) / 71, h);
  const out: string[] = [];
  (['small', 'tall', 'all'] as const).forEach((k, i) => out.push(zone(k, { cls: 'climb', style: M(i * 23.67, 0, 23.67, 11), lbl: `${craps.CLIMB[k].label.toUpperCase()} · ${craps.CLIMB[k].pays} to 1`, extra: '', sub: '' }).replace('</span><span class="zc"', `${climbLights(k)}</span><span class="zc"`)));
  nums.forEach((n, i) => {
    out.push(zone(`num${n}`, { cls: `num${n === 6 || n === 8 ? ' warm' : ''}`, style: M(i * bw, 12, bw, 18), lbl: String(n), sub: numSub(n), chips: numChips(n), extra: `<span class="pk" data-puck="${n}"></span>` }));
    out.push(zone(`odds${n}`, { cls: 'odds row', style: M(i * bw, 30, bw, 7), lbl: `ODDS ${TRUE[n]}`, chips: `comeOdds${n} dcOdds${n}` }));
  });
  out.push(d.crapless ? zone(null, { cls: 'note', style: M(0, 38, 71, 5), lbl: "CRAPLESS TABLE · NO DON'T BETS" })
    : zone('dc', { cls: 'row dark', style: M(0, 38, 71, 5), lbl: "DON'T COME BAR", sub: '12 pushes' }));
  out.push(zone('come', { cls: 'row come', style: M(0, 44, 71, 14), lbl: 'COME', sub: d.crapless ? 'only 7 wins · all else is a point' : '7 or 11 wins · 2, 3, 12 lose', extra: '<span class="pk offpk" data-offpuck></span>' }));
  out.push(zone('big6', { cls: 'dark sm', style: M(57, 59, 7, 13), lbl: 'BIG 6', sub: '1 to 1' }));
  out.push(zone('big8', { cls: 'dark sm', style: M(64, 59, 7, 13), lbl: 'BIG 8', sub: '1 to 1' }));
  out.push(zone('field', { cls: 'row field', style: M(0, 59, 57, 13), lbl: 'FIELD &nbsp;2 · 3 · 4 · 9 · 10 · 11 · 12', sub: d.fieldTwelve === 3 ? '2 pays double · 12 pays triple' : '2 and 12 pay double' }));
  if (d.crapless) out.push(zone(null, { cls: 'note', style: M(0, 73, 71, 6), lbl: 'CRAPLESS · ONLY 7 WINS THE COME-OUT' }));
  else {
    out.push(zone('dp', { cls: 'row dark', style: M(0, 73, 53, 6), lbl: "DON'T PASS BAR", sub: '12 pushes' }));
    out.push(zone('dpOdds', { cls: 'gold dark tight', style: M(53, 73, 18, 6), lbl: 'LAY ODDS', sub: '<span data-lasub></span>' }));
  }
  out.push(zone('pass', { cls: 'side', style: at(0, 0, 5, 80), lbl: 'PASS LINE', chips: '' }));
  out.push(zone('pass', { cls: 'row pass', style: at(0, 80, 53, 20), lbl: 'PASS LINE', sub: d.crapless ? 'only 7 wins · all else is a point' : '7 or 11 wins · 2, 3, 12 lose' }));
  out.push(zone('passOdds', { cls: 'gold po', style: at(53, 80, 18, 20), lbl: 'PASS ODDS', sub: '<span data-posub></span>' }));
  [[6, 9], [10, 7], [8, 9], [4, 7]].forEach(([n, p], i) => out.push(zone(`hard${n}`, { cls: 'prop', style: at(73 + (i % 2) * 13.5, Math.floor(i / 2) * 17, 13.5, 17), lbl: `HARD ${n}`, sub: `${n / 2}+${n / 2} · ${p} to 1` })));
  out.push(zone('any7', { cls: 'prop row red', style: at(73, 35, 27, 10), lbl: 'ANY SEVEN', sub: '4 to 1' }));
  [['p2', '2', '30 to 1'], ['p12', '12', '30 to 1'], ['p3', '3', '15 to 1'], ['p11', '11', '15 to 1']].forEach(([k, l, s], i) => out.push(zone(k, { cls: 'prop row', style: at(73 + (i % 2) * 13.5, 46 + Math.floor(i / 2) * 8.5, 13.5, 8.5), lbl: l, sub: s })));
  out.push(zone('anyCraps', { cls: 'prop row', style: at(73, 64, 27, 10), lbl: 'ANY CRAPS', sub: '2, 3, 12 · 7 to 1' }));
  out.push(zone('horn', { cls: 'prop', style: at(73, 75, 13.5, 25), lbl: 'HORN', sub: '2·3·11·12' }));
  out.push(zone('ce', { cls: 'prop ce', style: at(86.5, 75, 13.5, 25), lbl: 'C &amp; E', sub: 'craps + 11' }));
  return out.join('');
}

// ---- Domeroll: dome on top, flat layout below (desktop) or the upright phone layout ------------------------------
function domeNums(v: TableView, phone: boolean) {
  return numbersOf(v).map(n => `<div class="dnum">${zone(`num${n}`, { cls: `nb${n === 6 || n === 8 ? ' warm' : ''}`, lbl: String(n), sub: numSub(n), chips: numChips(n), extra: `<span class="pk" data-puck="${n}"></span>` })}${zone(`odds${n}`, { cls: 'odds row', lbl: phone ? TRUE[n] : `ODDS ${TRUE[n]}`, chips: `comeOdds${n} dcOdds${n}` })}</div>`).join('');
}
const fieldInner = (v: TableView) => `<span class="zl fl">FIELD</span><span class="zl fn"><b class="fring">2</b> 3 · 4 · 9 · 10 · 11 <b class="fring">12</b></span><span class="zs">${v.dice!.fieldTwelve === 3 ? '2 pays double · 12 pays triple' : '2 and 12 pay double'}</span>`;
function climbBox(v: TableView) {
  const d = v.dice!;
  return `<div class="climbbox"><div class="ch"><span class="zl">THE CLIMB</span><span class="zs">${d.climb.length ? `${d.climb.length} of 10 hit · opens after a 7` : 'All Tall Small · open now'}</span></div>
    <div class="clights">${[2, 3, 4, 5, 6, 8, 9, 10, 11, 12].map(n => `<i data-n="${n}">${n}</i>`).join('')}</div>
    <div class="cgrid">${(['small', 'tall', 'all'] as const).map(k => zone(k, { lbl: k === 'small' ? 'LOW' : k === 'tall' ? 'HIGH' : 'FULL', sub: `${k === 'all' ? 'all ten' : craps.CLIMB[k].nums.join(' ')}<br><b>${craps.CLIMB[k].pays}:1</b>` })).join('')}</div></div>`;
}
const hards = () => [[4, 7], [6, 9], [8, 9], [10, 7]].map(([n, p]) => zone(`hard${n}`, { cls: 'prop', lbl: `Hard ${n}`, sub: `${p}:1` })).join('');
const ones = () => [['p2', 'Aces', '2 · 30:1'], ['p3', 'Ace-Deuce', '3 · 15:1'], ['p11', 'Yo', '11 · 15:1'], ['p12', 'Boxcars', '12 · 30:1']].map(([k, l, s]) => zone(k, { cls: 'prop', lbl: l, sub: s })).join('');

function domeDesk(v: TableView) {
  const d = v.dice!;
  return `<div class="dmain">
      ${d.crapless ? '<div class="z note dc">no Don\'t bets</div>' : zone('dc', { cls: 'dc', lbl: "DON'T<br>COME", sub: 'bar 12' })}
      <div class="dnums" style="--n:${numbersOf(v).length}">${domeNums(v, false)}</div>
      <div class="dbig">${zone('big6', { lbl: '6', sub: 'BIG', cls: 'big' })}${zone('big8', { lbl: '8', sub: 'BIG', cls: 'big' })}</div>
      ${zone('come', { cls: 'dcome', lbl: 'COME', extra: '<span class="pk offpk" data-offpuck></span>' })}
      ${zone('field', { cls: 'dfield', extra: fieldInner(v) })}
      <div class="ddp">${d.crapless ? '<div class="z note">CRAPLESS · every number but 7 is a point</div>' : `${zone('dp', { cls: 'grow', lbl: "DON'T PASS BAR <b class='twelve'>12</b>" })}${zone('dpOdds', { cls: 'lay', lbl: 'LAY ODDS' })}`}</div>
      <div class="dpass">${zone('pass', { cls: 'grow passz', lbl: 'PASS LINE' })}${zone('passOdds', { cls: 'oddsz', lbl: 'ODDS', sub: `behind the line · ${d.odds === '345' ? '3-4-5x' : d.odds}` })}</div>
    </div>
    <div class="dprops">${zone('any7', { cls: 'row seven', lbl: 'SEVEN', sub: '4 to 1' })}<div class="g2">${hards()}</div><div class="g2">${ones()}</div>${zone('anyCraps', { cls: 'row', lbl: 'ANY CRAPS', sub: '7 to 1' })}</div>
    <div class="dside">${climbBox(v)}<div class="wm">DOMEROLL</div><div class="wm2">PAPER MOON CASINO</div></div>`;
}
function domePhone(v: TableView) {
  const d = v.dice!;
  const tabs = `<div class="ptabs"><button data-ptab="table" class="${phoneTab === 'table' ? 'on' : ''}">Table</button><button data-ptab="props" class="${phoneTab === 'props' ? 'on' : ''}">Props + the Climb</button></div>`;
  const table = `<div class="ptable">
      <div class="pnums" style="--n:${numbersOf(v).length}">${domeNums(v, true)}</div>
      <div class="prow">${d.crapless ? '' : zone('dc', { cls: 'w34', lbl: "DON'T COME", sub: 'bar 12' })}${zone('come', { cls: 'grow pcome', lbl: 'COME', extra: '<span class="pk offpk" data-offpuck></span>' })}</div>
      <div class="prow">${zone('big6', { cls: 'pbig', lbl: '6', sub: 'BIG' })}${zone('big8', { cls: 'pbig', lbl: '8', sub: 'BIG' })}${zone('field', { cls: 'grow pfield', extra: fieldInner(v) })}</div>
      ${d.crapless ? '' : `<div class="prow">${zone('dp', { cls: 'grow', lbl: "DON'T PASS BAR <b class='twelve'>12</b>" })}${zone('dpOdds', { cls: 'w70', lbl: 'LAY' })}</div>`}
      <div class="prow">${zone('pass', { cls: 'grow ppass', lbl: 'PASS LINE' })}${zone('passOdds', { cls: 'w70', lbl: 'ODDS' })}</div></div>`;
  const props = `<div class="pprops">${climbBox(v)}<div class="g2">${zone('any7', { cls: 'seven', lbl: 'SEVEN', sub: '4 to 1' })}${zone('anyCraps', { lbl: 'ANY CRAPS', sub: '7 to 1' })}</div><div class="g4">${hards()}</div><div class="g4">${ones()}</div></div>`;
  return `${tabs}${phoneTab === 'table' ? table : props}`;
}

// ---- shared -------------------------------------------------------------------------------------------------------
const W = { rollhouse: [1180, 640], rhphone: [1180, 470], desk: [1120, 700], phone: [390, 700] } as const;
/** Pick the layout for the space the felt has. */
function modeFor(rollhouse: boolean, el: HTMLElement): keyof typeof W {
  if (rollhouse) return el.clientHeight < 420 ? 'rhphone' : 'rollhouse';
  return el.clientHeight > el.clientWidth * 1.15 ? 'phone' : 'desk';
}

function zoomTo(box: HTMLElement, stage: HTMLElement, w: number, h: number) {
  const s = Math.min(box.clientWidth / w, box.clientHeight / h) || 1;
  stage.style.width = `${w}px`; stage.style.height = `${h}px`;
  stage.style.zoom = String(s);
}

function make(rollhouse: boolean): Felt {
  let key = '';
  /** Rollhouse: the 3D throw cam over the felt. */
  let cam: ThrowCam | null = null;
  let mode: keyof typeof W = rollhouse ? 'rollhouse' : 'desk';
  const build = (el: HTMLElement, v: TableView) => {
    const d = v.dice!;
    mode = modeFor(rollhouse, el);
    key = `${mode}-${d.crapless}-${d.fieldTwelve}-${numberMode}-${phoneTab}`;
    const stage = q(el, '[data-stage]')!;
    stage.className = `cstage ${mode === 'rhphone' ? 'rollhouse rhphone' : mode}`;
    if (rollhouse) {
      stage.innerHTML = `<div class="call" data-call></div><div class="tview"><div class="ttable">
          <div class="tfelt"><div class="weave"></div><div class="band"><span class="bwm">ROLLHOUSE</span><div class="dice">${cube()}${cube()}</div></div>
            <div class="zones">${rollhouseZones(v)}</div></div>
          <div class="wall back"></div><div class="wall left"></div><div class="wall right"></div><div class="trail"></div></div></div>
          <div class="hist" data-hist></div>`;
    } else {
      stage.innerHTML = `<div class="domearea"><div class="ptpuck" data-pt></div><div class="domewrap"><div class="dome"><div class="dice">${cube()}${cube()}</div><div class="shine"></div></div></div>
          <div class="readout" data-readout></div><div class="hist" data-hist></div></div>
        <div class="drail"><div class="dfelt ${mode}">${mode === 'phone' ? domePhone(v) : domeDesk(v)}</div></div>`;
    }
    faces = true;
  };
  return {
    setup(el) {
      key = ''; lastSeq = -1;
      el.innerHTML = `<div class="cbox"><div data-stage></div></div>`;
      cam = null;
      if (rollhouse) { cam = new ThrowCam(el); cam.preload(); }
      el.addEventListener('click', e => {
        const t = (e.target as HTMLElement).closest<HTMLElement>('[data-ptab]');
        if (t) { e.stopPropagation(); phoneTab = t.dataset.ptab as typeof phoneTab; if (V) this.render(V, el); }
      }, true);
    },
    render(v, el) {
      const d = v.dice!;
      const wantMode = modeFor(rollhouse, el);
      const want = `${wantMode}-${d.crapless}-${d.fieldTwelve}-${numberMode}-${phoneTab}`;
      if (want !== key) build(el, v);
      const stage = q(el, '[data-stage]')!;
      zoomTo(q(el, '.cbox')!, stage, W[mode][0], W[mode][1]);
      // Chips on every spot.
      for (const cz of stage.querySelectorAll<HTMLElement>('[data-chips]')) {
        const keys = cz.dataset.chips!.split(' ').filter(Boolean);
        const small = cz.closest('.odds,.prop,.climb,.cgrid,.sm,.big,.pbig') || (d.crapless && cz.closest('.num,.nb')) ? 24 : 30;
        patch(cz, keys.map(k => {
          const h = spotChips(k, small, 3);
          return h && /^(comePt|dcPt)/.test(k) ? `<span class="ctag" data-t="${k.startsWith('dc') ? "DON'T" : 'COME'}">${h}</span>` : h;
        }).join(''));
      }
      for (const pk of stage.querySelectorAll<HTMLElement>('[data-puck]')) patch(pk, d.point === Number(pk.dataset.puck) ? '<span class="puck on">ON</span>' : '');
      const om = d.point ? (d.odds === '345' ? (d.point === 6 || d.point === 8 ? 5 : d.point === 5 || d.point === 9 ? 4 : 3) : parseInt(d.odds)) : 0;
      patch(q(stage, '[data-posub]'), d.point ? `pays ${TRUE[d.point]} · up to ${om}x` : 'after the point');
      patch(q(stage, '[data-lasub]'), d.point ? `pays ${LAYP[d.point]}` : 'after the point');
      patch(q(stage, '[data-offpuck]'), d.point == null ? '<span class="puck off">OFF</span>' : '');
      patch(q(stage, '[data-pt]'), d.point == null ? '<b>OFF</b><span>POINT</span>' : `<b>${d.point}</b><span>POINT</span>`);
      q(stage, '[data-pt]')?.classList.toggle('on', d.point != null);
      // Climb lights.
      for (const i of stage.querySelectorAll<HTMLElement>('.lights i, .clights i')) i.classList.toggle('hit', d.climb.includes(Number(i.dataset.n)));
      // Locked bets carry a lock.
      const me = v.you != null ? v.seats[v.you] : null;
      const working = betsWorking(v);
      for (const b of stage.querySelectorAll<HTMLElement>('.mybet')) {
        b.classList.toggle('locked', !!me && !!craps.lockedReason({ point: d.point, climb: d.climb }, me.bets, b.dataset.bet!));
        b.classList.toggle('betoff', !working && OFFABLE.test(b.dataset.bet!));
      }
      stage.classList.toggle('pressing', pressing);
      patch(q(stage, '[data-hist]'), d.history.slice(0, 12).map(n => `<span class="${n === 7 ? 'sev' : ''}">${n}</span>`).join(''));
      // Dice.
      const dice = stage.querySelectorAll<HTMLElement>('.die');
      const ro = q(stage, '[data-readout]') ?? q(stage, '[data-call]');
      // Rollhouse: the shooter's throw plays in 3D over the felt; the band dice and the stickman's call wait for it.
      const throwing = !!(cam && d.throw && d.roll && d.throw.seq === d.roll.seq && v.phase === 'dealing' && d.roll.seq !== lastSeq);
      if (throwing) {
        const r = d.roll!;
        void cam!.play(v, d.throw!, q(stage, '.tfelt')!, () => {
          if (ro && lastSeq === r.seq) ro.innerHTML = `<i>STICKMAN</i><b>${r.d1} + ${r.d2} = ${r.total}</b><span>${esc(r.call)}</span>`;
        });
      }
      cam?.view(v);
      if (d.roll && (d.roll.seq !== lastSeq || faces)) {
        const fresh = lastSeq !== -1 && d.roll.seq !== lastSeq && !throwing;
        faces = false;
        lastSeq = d.roll.seq;
        const vals = [d.roll.d1, d.roll.d2];
        dice.forEach((die, i) => {
          const [rx, ry] = ROT[vals[i]];
          die.style.setProperty('--rx', `${rx}deg`); die.style.setProperty('--ry', `${ry}deg`);
          die.style.setProperty('--sx', `${(i ? 1 : -1) * (180 + Math.random() * 360)}deg`);
          die.classList.remove('roll'); void die.offsetWidth;
          if (fresh) die.classList.add('roll');
        });
        if (ro && throwing) ro.innerHTML = `<i>STICKMAN</i><span>${esc(v.message)}</span>`;
        else if (ro) {
          ro.innerHTML = '';
          const r = d.roll;
          setTimeout(() => { ro.innerHTML = `${rollhouse ? '<i>STICKMAN</i>' : ''}<b>${r.d1} + ${r.d2} = ${r.total}</b><span>${esc(r.call)}</span>`; }, fresh ? 2200 : 0);
        }
      } else if (ro && !d.roll && !ro.innerHTML) {
        ro.innerHTML = `${rollhouse ? '<i>STICKMAN</i>' : ''}<span>${esc(v.message)}</span>`;
      }
    },
    actions(v) {
      const d = v.dice!;
      const modes = d.buyLay ? `<div class="seg mini" role="radiogroup" aria-label="Number boxes">${(['place', 'buy', 'lay'] as const).map(m => `<button data-act="mode-${m}" class="${numberMode === m ? 'on' : ''}">${m === 'place' ? 'Place' : m === 'buy' ? 'Buy' : 'Lay'}</button>`).join('')}</div>` : '';
      const shooter = rollhouse && v.you != null && d.shooter === v.you && v.phase === 'betting';
      const me = v.you != null ? v.seats[v.you] : null;
      const seated = !!me && v.phase === 'betting';
      const on = betsWorking(v);
      const extra = me ? `<button data-act="press" class="${pressing ? 'gold' : 'soft'}" ${seated ? '' : 'disabled'} title="Tap Press, then tap one of your bets to double it">${pressing ? 'Tap a bet…' : 'Press'}</button>
        <button data-act="working" class="onoff ${on ? 'on' : 'off'}" ${seated ? '' : 'disabled'} title="Turn your place, buy, lay, hardway, Big 6/8 and come odds bets on or off">Bets ${on ? 'ON' : 'OFF'}</button>` : '';
      return `${modes}${extra}${shooter ? '<button class="gold big" data-act="roll">Roll the dice</button>' : ''}`;
    },
    onAction(act, _b, v) {
      if (act.startsWith('mode-')) {
        numberMode = act.slice(5) as typeof numberMode;
        document.dispatchEvent(new Event('rerack'));
        this.render(v, document.querySelector('#felt')!);
        toast(numberMode === 'place' ? 'Number boxes take place bets.' : numberMode === 'buy' ? 'Number boxes take buy bets (true odds, 5% on wins).' : 'Number boxes take lay bets (win on a 7, 5% on wins).');
      }
      if (act === 'roll') send('roll');
      if (act === 'press') {
        pressing = !pressing;
        document.dispatchEvent(new Event('rerack'));
        this.render(v, document.querySelector('#felt')!);
        if (pressing) toast('Tap one of your bets to press it (double it).');
      }
      if (act === 'working') {
        const dflt = v.dice!.point != null;
        const want = !betsWorking(v);
        send('working', { on: want === dflt ? null : want });
        toast(want ? 'Your bets are ON: place, buy, lay, hardways, Big 6/8 and come odds work this roll.' : 'Your bets are OFF: they stay on the table but don\'t win or lose until you turn them back on.');
      }
    },
    readyButton() { return rollhouse ? '' : 'Ready'; },
    tapBet(target, v) {
      if (!pressing) return false;
      pressing = false;
      document.dispatchEvent(new Event('rerack'));
      const me = v.you != null ? v.seats[v.you] : null;
      let key = target.closest<HTMLElement>('.mybet[data-bet]')?.dataset.bet ?? null;
      if (!key) {
        const sp = target.closest<HTMLElement>('[data-spot]')?.dataset.spot;
        // A tap on a number box presses your bet in it (place, buy or lay), a tap on the gold strip your come odds.
        const n = sp && /\d+$/.exec(sp)?.[0];
        const cands = !sp ? [] : sp.startsWith('num') ? [`${numberMode}${n}`, `place${n}`, `buy${n}`, `lay${n}`] : sp.startsWith('odds') ? [`comeOdds${n}`, `dcOdds${n}`] : sp === 'pass' ? ['passOdds'] : sp === 'dp' ? ['dpOdds'] : [sp];
        key = cands.find(k => me?.bets[k]) ?? null;
      }
      if (key) send('press', { spot: key }); else toast('Press doubles one of your bets. Tap Press, then tap your bet.', { error: true });
      return true;
    },
    spotFor(spot, v) {
      const n = /^num(\d+)$/.exec(spot)?.[1];
      if (n) return `${numberMode}${n}`;
      const me = v.you != null ? v.seats[v.you] : null;
      const o = /^odds(\d+)$/.exec(spot)?.[1];
      if (o) {
        if (me?.bets[`comePt${o}`]) return `comeOdds${o}`;
        if (me?.bets[`dcPt${o}`]) return `dcOdds${o}`;
        toast('Odds go behind your come or don\'t come bet on that number.', { error: true });
        return null;
      }
      // With a point on, a tap on your Pass line or Don't pass adds odds behind it.
      if (spot === 'pass' && v.dice!.point && me?.bets.pass) return 'passOdds';
      if (spot === 'dp' && v.dice!.point && me?.bets.dp) return 'dpOdds';
      return spot;
    },
    betLabel: craps.label,
    rules(v) {
      const d = v.dice!;
      return `<h2>${rollhouse ? 'Rollhouse' : 'Domeroll'} rules</h2>
        <p>${rollhouse ? 'A shooter throws two dice down the table. There is no roll timer: the shooter rolls when ready, and the dice pass to the next seat on a seven out (or when the shooter leaves).' : 'Two dice tumble in the glass dome and every seat bets the same roll. There is no timer: the dome pops once everyone at the table presses Ready.'}</p>
        <h3>Line bets</h3><p>Come-out roll: Pass wins on 7${d.crapless ? '' : ' or 11, loses on 2, 3 or 12'}; any other number becomes the point. Pass then wins if the point repeats before a 7. ${d.crapless ? 'Crapless: 2, 3, 11 and 12 are points too, and there are no don\'t bets.' : "Don't pass is the opposite (12 pushes)."} Come and Don't come work the same once a point is on.</p>
        <h3>Odds</h3><p>${d.odds === '345' ? '3-4-5x: up to 3x on 4 and 10, 4x on 5 and 9, 5x on 6 and 8.' : `Up to ${d.odds} your flat bet.`} Odds pay true odds: ${d.crapless ? '6 to 1 on 2/12, 3 to 1 on 3/11, ' : ''}2 to 1 on 4/10, 3 to 2 on 5/9, 6 to 5 on 6/8 (each number's odds payout is printed on its gold strip).${d.crapless ? ' On a crapless table you can take up to 3x odds on 2, 3, 11 and 12.' : ''} PASS ODDS sits beside the Pass line, LAY ODDS beside the Don't pass bar, and come odds on the gold strip under each number.</p>
        <h3>Numbers</h3><p>Place ${d.crapless ? '2/12 pays 11 to 2, 3/11 11 to 4, ' : ''}4/10 pays 9 to 5, 5/9 7 to 5, 6/8 7 to 6.${d.buyLay ? ' Buy pays true odds and Lay wins on a 7 at true odds, both with 5% taken from wins only.' : ''} Place and buy bets are off on the come-out roll. Big 6 and Big 8 pay even money and always work.</p>
        <h3>One roll and hardways</h3><p>Field: 3, 4, 9, 10, 11 pay even, 2 pays double, 12 pays ${d.fieldTwelve === 3 ? 'triple' : 'double'}. Any 7 4 to 1, Any craps 7 to 1, Aces and Boxcars 30 to 1, Ace-Deuce and Yo 15 to 1.${d.buyLay ? ' Horn takes any amount: it splits evenly across 2, 3, 11 and 12, and chips that don\'t divide by four go to 12 first, then 2, then 3. The winning number pays 30 to 1 (2 or 12) or 15 to 1 (3 or 11) on its share and the other shares lose. C &amp; E: craps 7 to 1, 11 15 to 1.' : ''} Hard 6/8 9 to 1, hard 4/10 7 to 1.</p>
        <h3>The Climb</h3><p>Opens after a seven, before the next roll. Low Climb (2, 3, 4, 5, 6 before a 7) and High Climb (8, 9, 10, 11, 12) pay 34 to 1, Full Climb (all ten) pays 175 to 1.</p>
        <h3>Press and Bets On/Off</h3><p>Press: tap Press, then tap one of your bets to double it. Bets On/Off: turn your place, buy, lay, hardway, Big 6/8 and come odds bets off (they stay on the table and don't win or lose) or on (they work even on the come-out roll). The button shows ON once a point is set and OFF on the come-out, until you change it. Come bets sit in the box of the number they rolled, marked COME.</p>
        <h3>Taking bets down</h3><p>Drag a bet to the chip rack or off the table. Right-click or long-press takes one chip. Pass line bets after a point, come bets on a number and a running Climb are locked.</p>
        <p class="note">Play chips only.</p>`;
    },
  };
}

export const domeroll = make(false);
export const rollhouse = make(true);
