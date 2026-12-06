/** Replace an element's HTML only when it changed (keeps animations and drags alive between updates). */
export function patch(el: HTMLElement | null, html: string) {
  if (!el) return;
  if ((el as any).__h === html) return;
  (el as any).__h = html;
  el.innerHTML = html;
}
/** Fit a fixed-size stage into its box with CSS zoom, which lays text out at the real size (sharp), unlike a
 *  scale transform. The box centres the stage (display:flex). */
export function fit(box: HTMLElement, stage: HTMLElement, w: number, h: number) {
  const s = Math.min(box.clientWidth / w, box.clientHeight / h) || 1;
  stage.style.width = `${w}px`; stage.style.height = `${h}px`;
  stage.style.zoom = String(s);
}
export const q = <T extends HTMLElement = HTMLElement>(el: ParentNode, sel: string) => el.querySelector(sel) as T | null;

/** Cards seen per container, so only newly dealt cards animate in. */
const seen = new Map<string, number>();
export function dealt(key: string, count: number) {
  const before = seen.get(key) ?? 0;
  seen.set(key, count);
  return count < before ? 0 : before;
}
export function resetDealt(prefix: string) { for (const k of seen.keys()) if (k.startsWith(prefix)) seen.delete(k); }
