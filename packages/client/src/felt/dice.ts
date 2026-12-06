// Craps felts for Domeroll (glass dome above the layout, upright on phones) and Rollhouse (deep tub: the dice are
// thrown down the table, bounce off the diamond wall and land face up). Same bets, same spots.
import { craps, fmt, type TableView } from '@paper-moon/rules';
import { send, spotChips } from '../table.js';
import { toast, esc } from '../ui.js';
import type { Felt } from './index.js';
import { patch, q } from './util.js';

const PIPS: Record<number, number[]> = { 1: [5], 2: [1, 9], 3: [1, 5, 9], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9] };
const face = (n: number, cls: string) => `<div class="face ${cls}">${Array.from({ length: 9 }, (_, i) => `<i${PIPS[n].includes(i + 1) ? ' class="p"' : ''}></i>`).join('')}</div>`;
/** rotateX / rotateY that bring each face to the front. */
const ROT: Record<number, [number, number]> = { 1: [0, 0], 2: [-90, 0], 3: [0, -90], 4: [0, 90], 5: [90, 0], 6: [0, 180] };
const cube = () => `<div class="die"><div class="cube">${face(1, 'f1')}${face(2, 'f2')}${face(3, 'f3')}${face(4, 'f4')}${face(5, 'f5')}${face(6, 'f6')}</div></div>`;

let numberMode: 'place' | 'buy' | 'lay' = 'place';
let lastSeq = -1;

function numbersOf(v: TableView) { return v.dice!.crapless ? [2, 3, 4, 5, 6, 8, 9, 10, 11, 12] : [4, 5, 6, 8, 9, 10]; }

function spot(id: string, label: string, sub = '', cls = '') {
  return `<div class="sp ${cls}" data-spot="${id}"><span class="lbl">${label}</span>${sub ? `<span class="sub">${sub}</span>` : ''}<span class="cz" data-chips="${id}"></span></div>`;
}

function layoutHtml(v: TableView, rollhouse: boolean) {
  const d = v.dice!;
  const nums = numbersOf(v).map(n => `<div class="num" data-n="${n}">
      <div class="nb" data-spot="num${n}"><span class="nn">${n}</span><span class="pk" data-puck="${n}"></span>
        <span class="cz" data-chips="place${n}"></span><span class="cz buy" data-chips="buy${n}"></span><span class="cz lay" data-chips="lay${n}"></span>
        <span class="cz come" data-chips="comePt${n}"></span><span class="cz dcpt" data-chips="dcPt${n}"></span></div>
      <div class="os" data-spot="odds${n}"><span>ODDS / LAY</span><span class="cz" data-chips="comeOdds${n}"></span><span class="cz" data-chips="dcOdds${n}"></span></div></div>`).join('');
  const field = d.fieldTwelve === 3 ? 'FIELD · 2 pays double · 12 pays triple' : 'FIELD · 2 and 12 pay double';
  const noDont = d.crapless;
  return `
    <div class="nums" style="--n:${numbersOf(v).length}">${nums}</div>
    ${noDont ? '<div class="sp dc off"><span class="lbl">CRAPLESS</span><span class="sub">No don\'t bets</span></div>' : spot('dc', "DON'T COME", 'BAR 12', 'dc')}
    ${spot('come', 'COME', '', 'come').replace('</div>', '<span class="pk offpk" data-offpuck></span></div>')}
    ${spot('field', '<b>2 · 3 · 4 · 9 · 10 · 11 · 12</b>', field, 'field')}
    ${noDont ? '<div class="sp dp off"></div>' : spot('dp', "DON'T PASS BAR", '12 pushes', 'dp')}
    ${noDont ? '<div class="sp dpo off"></div>' : spot('dpOdds', 'LAY ODDS', '', 'dpo')}
    ${spot('pass', 'PASS LINE', '', 'pass')}
    ${spot('passOdds', 'PASS ODDS', '', 'po')}
    <div class="big">${spot('big6', 'BIG', '6', 'b6')}${spot('big8', 'BIG', '8', 'b8')}</div>
    <div class="props">
      <div class="ph">ONE ROLL · HARDWAYS</div>
      <div class="pg">${spot('hard6', '⚃⚃', 'Hard 6 · 9 to 1')}${spot('hard8', '⚃⚃', 'Hard 8 · 9 to 1')}${spot('hard4', '⚁⚁', 'Hard 4 · 7 to 1')}${spot('hard10', '⚄⚄', 'Hard 10 · 7 to 1')}</div>
      ${spot('any7', 'ANY SEVEN', '4 to 1', 'wide red')}
      <div class="pg">${spot('p2', 'Aces 2', '30 to 1')}${spot('p3', 'Ace-Deuce 3', '15 to 1')}${spot('p11', 'Yo 11', '15 to 1')}${spot('p12', 'Boxcars 12', '30 to 1')}</div>
      ${spot('anyCraps', 'ANY CRAPS', '7 to 1', 'wide')}
      ${rollhouse ? `<div class="pg two">${spot('horn', 'HORN', '2·3·11·12')}${spot('ce', 'C & E', 'craps / 11')}</div>` : ''}
    </div>
    <div class="climb"><div class="ph">THE CLIMB <span data-climbhits></span></div>
      <div class="pg three">${spot('small', 'LOW CLIMB', '2-6 · 34 to 1')}${spot('all', 'FULL CLIMB', 'all ten · 175 to 1')}${spot('tall', 'HIGH CLIMB', '8-12 · 34 to 1')}</div></div>`;
}

function make(rollhouse: boolean): Felt {
  let layoutKey = '';
  return {
    setup(el) {
      layoutKey = '';
      lastSeq = -1;
      el.innerHTML = `<div class="dicehost">${rollhouse
        ? `<div class="tub"><div class="tubwall"></div><div class="diamonds"></div><div class="dice">${cube()}${cube()}</div><div class="readout" data-readout></div></div>`
        : `<div class="domebox"><div class="dome"><div class="dice">${cube()}${cube()}</div><div class="shine"></div></div><div class="domebase"></div><div class="readout" data-readout></div></div>`}
        <div class="hist" data-hist></div></div>
        <div class="layout" data-layout></div>`;
    },
    render(v, el) {
      const d = v.dice!;
      const key = `${d.crapless}-${d.buyLay}-${d.fieldTwelve}`;
      const lay = q(el, '[data-layout]')!;
      if (key !== layoutKey) { layoutKey = key; lay.innerHTML = layoutHtml(v, rollhouse); lay.classList.toggle('crapless', d.crapless); }
      // Chips on every spot.
      for (const cz of lay.querySelectorAll<HTMLElement>('[data-chips]')) patch(cz, spotChips(cz.dataset.chips!, 30));
      for (const pk of lay.querySelectorAll<HTMLElement>('[data-puck]')) patch(pk, d.point === Number(pk.dataset.puck) ? '<span class="puck on">ON</span>' : '');
      const offPuck = d.point == null ? '<span class="puck off">OFF</span>' : '';
      patch(q(lay, '[data-offpuck]'), offPuck);
      // Locked bets carry a lock.
      const me = v.you != null ? v.seats[v.you] : null;
      for (const b of lay.querySelectorAll<HTMLElement>('.mybet')) b.classList.toggle('locked', !!me && !!craps.lockedReason({ point: d.point, climb: d.climb }, me.bets, b.dataset.bet!));
      patch(q(lay, '[data-climbhits]'), d.climb.length ? `rolled: ${d.climb.sort((a, b) => a - b).join(' ')}` : '');
      patch(q(el, '[data-hist]'), d.history.slice(0, 14).map(n => `<span class="${n === 7 ? 'sev' : ''}">${n}</span>`).join(''));
      // Dice.
      const dice = el.querySelectorAll<HTMLElement>('.die');
      if (d.roll && d.roll.seq !== lastSeq) {
        const fresh = lastSeq !== -1;
        lastSeq = d.roll.seq;
        const vals = [d.roll.d1, d.roll.d2];
        dice.forEach((die, i) => {
          const [rx, ry] = ROT[vals[i]];
          die.style.setProperty('--rx', `${rx}deg`); die.style.setProperty('--ry', `${ry}deg`);
          die.style.setProperty('--sx', `${(i ? 1 : -1) * (180 + Math.random() * 360)}deg`);
          die.classList.remove('roll'); void die.offsetWidth;
          if (fresh) die.classList.add('roll');
        });
        const ro = q(el, '[data-readout]')!;
        ro.innerHTML = '';
        setTimeout(() => { ro.innerHTML = `<b>${d.roll!.d1} + ${d.roll!.d2} = ${d.roll!.total}</b><span>${esc(d.roll!.call)}</span>`; }, fresh ? 2300 : 0);
      }
      el.classList.toggle('portrait', !rollhouse && innerHeight > innerWidth);
    },
    actions(v) {
      const d = v.dice!;
      const modes = d.buyLay ? `<div class="seg mini" role="radiogroup" aria-label="Number boxes">${(['place', 'buy', 'lay'] as const).map(m => `<button data-act="mode-${m}" class="${numberMode === m ? 'on' : ''}">${m === 'place' ? 'Place' : m === 'buy' ? 'Buy' : 'Lay'}</button>`).join('')}</div>` : '';
      const shooter = rollhouse && v.you != null && d.shooter === v.you && v.phase === 'betting';
      return `${modes}${shooter ? '<button class="gold" data-act="roll">Roll the dice</button>' : ''}`;
    },
    onAction(act, _b, v) {
      if (act.startsWith('mode-')) { numberMode = act.slice(5) as typeof numberMode; document.dispatchEvent(new Event('rerack')); toast(numberMode === 'place' ? 'Number boxes take place bets.' : numberMode === 'buy' ? 'Number boxes take buy bets (true odds, 5% on wins).' : 'Number boxes take lay bets (win on a 7, 5% on wins).'); }
      if (act === 'roll') send('roll');
      void v;
    },
    readyButton(v) { return rollhouse ? (v.dice!.shooter === v.you ? '' : '') : 'Ready'; },
    spotFor(spot, v) {
      const n = /^num(\d+)$/.exec(spot)?.[1];
      if (n) return `${numberMode}${n}`;
      const o = /^odds(\d+)$/.exec(spot)?.[1];
      if (o) {
        const me = v.you != null ? v.seats[v.you] : null;
        if (me?.bets[`comePt${o}`]) return `comeOdds${o}`;
        if (me?.bets[`dcPt${o}`]) return `dcOdds${o}`;
        toast('Odds go behind your come or don\'t come bet on that number.', { error: true });
        return null;
      }
      return spot;
    },
    betLabel: craps.label,
    rules(v) {
      const d = v.dice!;
      return `<h2>${rollhouse ? 'Rollhouse' : 'Domeroll'} rules</h2>
        <p>${rollhouse ? 'A shooter throws two dice down the table. The shooter rolls when ready or when the roll timer runs out; the dice pass to the next seat on a seven out.' : 'Two dice tumble in the glass dome and every seat bets the same roll. Bets close when the timer runs out (or everyone presses Ready).'}</p>
        <h3>Line bets</h3><p>Come-out roll: Pass wins on 7${d.crapless ? '' : ' or 11, loses on 2, 3 or 12'}; any other number becomes the point. Pass then wins if the point repeats before a 7. ${d.crapless ? 'Crapless: 2, 3, 11 and 12 are points too, and there are no don\'t bets.' : "Don't pass is the opposite (12 pushes)."} Come and Don't come work the same once a point is on.</p>
        <h3>Odds</h3><p>${d.odds === '345' ? '3-4-5x: up to 3x on 4 and 10, 4x on 5 and 9, 5x on 6 and 8.' : `Up to ${d.odds} your flat bet.`} Odds pay true odds: 2 to 1 on 4/10, 3 to 2 on 5/9, 6 to 5 on 6/8. PASS ODDS sits beside the Pass line, LAY ODDS beside the Don't pass bar, and come odds on the gold strip under each number.</p>
        <h3>Numbers</h3><p>Place 4/10 pays 9 to 5, 5/9 7 to 5, 6/8 7 to 6.${d.buyLay ? ' Buy pays true odds and Lay wins on a 7 at true odds, both with 5% taken from wins only.' : ''} Place and buy bets are off on the come-out roll. Big 6 and Big 8 pay even money and always work.</p>
        <h3>One roll and hardways</h3><p>Field: 3, 4, 9, 10, 11 pay even, 2 pays double, 12 pays ${d.fieldTwelve === 3 ? 'triple' : 'double'}. Any 7 4 to 1, Any craps 7 to 1, Aces and Boxcars 30 to 1, Ace-Deuce and Yo 15 to 1. Hard 6/8 9 to 1, hard 4/10 7 to 1.</p>
        <h3>The Climb</h3><p>Opens after a seven, before the next roll. Low Climb (2, 3, 4, 5, 6 before a 7) and High Climb (8, 9, 10, 11, 12) pay 34 to 1, Full Climb (all ten) pays 175 to 1.</p>
        <h3>Taking bets down</h3><p>Drag a bet to the chip rack or off the table. Right-click or long-press takes one chip. Pass line bets after a point, come bets on a number and a running Climb are locked.</p>
        <p class="note">Table limits ${fmt(0)}: see the top bar. Play chips only.</p>`.replace(' ' + fmt(0), '');
    },
  };
}

export const domeroll = make(false);
export const rollhouse = make(true);
