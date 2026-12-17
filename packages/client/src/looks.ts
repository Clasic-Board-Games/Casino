// Locker looks at the casino tables (Game-Launcher docs/PROGRESS.md "Casino cosmetics"):
//  - Felt: the first seat's casino felt dresses the table (felt colour and rail), like the host picks a table theme.
//  - Chips: each player's chip style paints the edge spots of their own chips (the denomination colour stays).
//  - Dice: the shooter's casino dice (Rollhouse); the first seat's at Domeroll, where the house rolls.
//  - Card backs: the first seat's casino card back is the shoe's; a hold'em player's hole cards use their own.
// Anything missing means the casino's normal look.
import type { TableView } from '@paper-moon/rules';
import { cardBack, chipStyle, dice, felt, onLooksChange, shade, styleTag, wantLooks, type Dice } from './cosmetics.js';

export type ChipLook = { main: string; edge: string } | null;

let view: TableView | null = null;
const listeners = new Set<() => void>();
/** Called when a look arrives after the table was drawn (redraw the felt). */
export function onCasinoLooks(fn: () => void) { listeners.add(fn); }
onLooksChange(() => { if (view) apply(view); listeners.forEach(f => f()); });

const idOf = (v: TableView, seat: number | null | undefined) => (seat == null ? null : v.seats[seat]?.id ?? null);
const firstSeat = (v: TableView) => v.seats.find(s => s && s.id)?.id ?? null;

/** Chip style of the player at this seat (null = normal chips). */
export function chipLookOf(seat: number | null | undefined): ChipLook {
  return view ? chipStyle(idOf(view, seat)) : null;
}

let diceLook: Dice | null = null;
/** The dice the current roll is drawn with (null = the casino's red dice). */
export const currentDice = () => diceLook;

export function applyCasinoLooks(v: TableView) {
  view = v;
  wantLooks(v.seats.map(s => s?.id));
  apply(v);
}

function apply(v: TableView) {
  const owner = firstSeat(v);
  const f = felt(owner);
  styleTag('pmFelt', f ? `
.tfelt { background: radial-gradient(120% 100% at 40% 30%, ${shade(f.felt, 0.18)} 0%, ${f.felt} 55%, ${shade(f.felt, -0.3)} 100%) !important; }
.trail { border-color: ${f.rail} !important; }
.dfelt { background-color: ${f.felt} !important; }
.drail { background: linear-gradient(180deg, ${shade(f.rail, 0.25)}, ${f.rail} 55%, ${shade(f.rail, -0.3)}) !important; }
.velvet { background: radial-gradient(circle at 50% 30%, ${shade(f.felt, 0.2)}, ${f.felt} 55%, ${shade(f.felt, -0.35)}) !important; border-color: ${f.rail} !important; }
.felt-he { background: radial-gradient(circle at 50% 25%, ${shade(f.felt, 0.18)}, ${f.felt} 55%, ${shade(f.felt, -0.3)}) !important; border-color: ${f.rail} !important; }
.felt-tidewheel { background: radial-gradient(90% 90% at 40% 30%, ${shade(f.felt, 0.18)}, ${f.felt} 45%, ${shade(f.felt, -0.4)}) !important; }` : null);

  // Dice: the shooter's at Rollhouse, the table owner's at Domeroll.
  const shooter = v.game === 'rollhouse' ? idOf(v, v.dice?.shooter ?? null) : owner;
  diceLook = dice(shooter, true);
  const d = diceLook;
  styleTag('pmDice', d ? `.face, .rollhouse .face { background: radial-gradient(circle at 30% 25%, ${shade(d.face, 0.25)}, ${d.face} 75%) !important; box-shadow: inset 0 0 0 2px ${d.edge} !important; }
.face i.p, .rollhouse .face i.p { background: ${d.pip} !important; }` : null);

  // Card backs: the shoe's (first seat), then each hold'em seat's own hole cards.
  let css = '';
  const shoe = cardBack(owner, true);
  if (shoe) css += `.card.back { background: url("${shoe.url}") center / 100% 100% no-repeat !important; border-color: ${shoe.fg} !important; }\n`;
  v.seats.forEach((s, i) => {
    const b = s?.id ? cardBack(s.id, true) : null;
    if (b) css += `[data-back="${i}"] .card.back { background: url("${b.url}") center / 100% 100% no-repeat !important; border-color: ${b.fg} !important; }\n`;
  });
  styleTag('pmBacks', css || null);
}
