import { getToken } from './auth.js';
import { GAME_ID, LAUNCHER_API } from './config.js';

/** Casino settings kept in the launcher under this game's id. */
export interface GameSettings { hints: boolean | null; handsPlayed: number; suggest: boolean; chip: number; sound: boolean }
export const settings: GameSettings = { hints: null, handsPlayed: 0, suggest: false, chip: 25, sound: true };

/** Kid accounts get blackjack hints on by default. */
export let isKid = false;

export async function loadSettings() {
  try {
    const m = await fetch(`${LAUNCHER_API}/v1/me`, { headers: { authorization: `Bearer ${getToken()}` } });
    if (m.ok) isKid = (await m.json()).role === 'kid';
  } catch { /* offline */ }
  try {
    const r = await fetch(`${LAUNCHER_API}/v1/me/settings?game=${GAME_ID}`, { headers: { authorization: `Bearer ${getToken()}` } });
    if (r.ok) { const j = await r.json(); Object.assign(settings, j.game ?? {}); return j.shared as unknown; }
  } catch { /* offline: defaults */ }
  return null;
}
let t = 0;
export function saveSetting<K extends keyof GameSettings>(k: K, v: GameSettings[K]) {
  settings[k] = v;
  clearTimeout(t);
  t = window.setTimeout(() => {
    void fetch(`${LAUNCHER_API}/v1/me/settings?game=${GAME_ID}`, { method: 'PUT', headers: { 'content-type': 'application/json', authorization: `Bearer ${getToken()}` }, body: JSON.stringify({ game: settings }) }).catch(() => {});
  }, 800);
}
/** Blackjack hints: on for kids and a player's first 50 hands unless they turned them off; opt in after that. */
export const hintsOn = () => settings.hints ?? (isKid || settings.handsPlayed < 50);
