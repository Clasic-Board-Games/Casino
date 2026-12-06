import { SUIT_SYMBOL, isRed, rankLabel, type Card } from '@paper-moon/rules';

/** A playing card. Rank 0 = face down. */
export function card(c: Card, size = 64, extra = '', i = 0) {
  const w = size; const h = Math.round(size * 1.4);
  const style = `width:${w}px;height:${h}px;--i:${i}`;
  if (!c || !c.r) return `<div class="card back ${extra}" style="${style}"></div>`;
  const r = rankLabel(c.r); const s = SUIT_SYMBOL[c.s];
  return `<div class="card ${isRed(c) ? 'red' : ''} ${extra}" style="${style};font-size:${Math.round(size * 0.3)}px"><b>${r}<i>${s}</i></b><span class="pip">${s}</span><b class="br">${r}<i>${s}</i></b></div>`;
}
export const hand = (cs: Card[], size = 64, extra = '') => `<div class="hand">${cs.map((c, i) => card(c, size, extra, i)).join('')}</div>`;
