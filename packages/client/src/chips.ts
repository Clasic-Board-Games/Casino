// Real-looking casino chips: edge spots, a cream ring, an inlay with the value, a stack edge underneath.
// Casino-wide palette: 5 red, 25 green, 100 black, 500 purple, 1K yellow, 5K brown.
import { CHIPS, chipStack, shortAmt } from '@paper-moon/rules';

export function shade(hex: string, k: number) {
  const n = parseInt(hex.slice(1), 16);
  const f = (v: number) => Math.max(0, Math.min(255, Math.round(v * k)));
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
}
const chipOf = (v: number) => CHIPS.find(c => c.v === v) ?? CHIPS[0];

/** One chip face. `ring` draws a seat-colour ring and puts initials on it (other players' bets). */
export function chipFace(v: number, size: number, opts: { text?: string; ring?: string; layers?: number; grey?: boolean; look?: { main: string; edge: string } | null } = {}) {
  const c = chipOf(v);
  const n = Math.max(1, Math.min(10, opts.layers ?? 1));
  const color = opts.grey ? '#8b8f98' : c.color;
  const sh: string[] = [];
  for (let i = 1; i < n; i++) sh.push(`0 ${i * 2}px 0 ${i % 2 ? shade(color, 0.62) : color}`);
  sh.push(`0 ${n * 2}px 0 rgba(0,0,0,.35)`, `0 ${n * 2 + 3}px 6px rgba(0,0,0,.45)`);
  if (opts.ring) sh.unshift(`0 0 0 ${Math.max(2, Math.round(size * 0.08))}px ${opts.ring}`);
  const text = opts.text ?? shortAmt(v);
  const fs = Math.max(7, Math.round(size * (text.length > 3 ? 0.22 : text.length > 2 ? 0.25 : 0.31)));
  const style = `width:${size}px;height:${size}px;border:${Math.max(1, Math.round(size * 0.04))}px solid ${shade(color, 0.7)};`
    + `background:radial-gradient(circle,#fbf8f1 0 38%,transparent 39%),radial-gradient(circle,transparent 0 44%,rgba(251,248,241,.9) 45% 48%,transparent 49%),radial-gradient(circle,${color} 0 68%,transparent 69%),repeating-conic-gradient(from 9deg,${opts.look && !opts.grey ? opts.look.edge : '#fbf8f1'} 0 16deg,${color} 16deg 60deg);`
    + `color:${opts.ring ? '#14100c' : opts.grey ? '#555' : c.ink};font-size:${fs}px;box-shadow:${sh.join(',')};transform:translateY(-${(n - 1) * 2}px)`;
  return `<span class="chip" style="${style}">${text}</span>`;
}

/** A bet stack on a spot: chips sized to the amount, top chip shows the amount (or initials for others). look: the owner's Locker chip style. */
export function stack(amount: number, size: number, opts: { initials?: string; color?: string; grey?: boolean; look?: { main: string; edge: string } | null } = {}) {
  const chips = chipStack(amount, 8);
  const top = chips[chips.length - 1] ?? 5;
  const big = chips[0] ?? top;
  return chipFace(opts.initials ? big : top, size, { text: opts.initials ?? shortAmt(amount), ring: opts.color, layers: Math.min(chips.length, 8), grey: opts.grey, look: opts.look });
}

/** Chip rack buttons. */
export function rackChip(v: number, size: number, on: boolean, look: { main: string; edge: string } | null = null) {
  return `<button class="rk${on ? ' on' : ''}" data-chip="${v}" aria-label="${v} chip" aria-pressed="${on}">${chipFace(v, size, { layers: 3, look })}</button>`;
}
