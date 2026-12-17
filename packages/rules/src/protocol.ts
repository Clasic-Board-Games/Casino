// Messages between the casino server and the browser. One shape for every table; `game` holds the
// table-specific part.
import type { Card } from './cards.js';
import type { GameId, Tier } from './common.js';

export type Phase = 'betting' | 'dealing' | 'playing' | 'result';

export interface SeatView {
  seat: number;
  id: string | null;
  name: string;
  color: string;
  initials: string;
  /** Chips this seat can still bet (their chip bank minus chips on the felt). */
  bank: number;
  connected: boolean;
  /** Chips on each spot this round. */
  bets: Record<string, number>;
  /** Chips won or lost last round (shown on the seat card). */
  lastNet: number | null;
  /** Family id from the launcher token (Quick Seat prefers family tables). */
  fam: string | null;
  talking?: boolean;
  /** Craps Bets On/Off: null = table default, true = working, false = off. */
  working?: boolean | null;
  /** Domeroll: this person pressed Ready in the current betting window (every seat sees it). */
  ready?: boolean;
  /** Paper Moon Bank: what this person owes (public, shown as an Owes tag). */
  owes?: number;
  /** Chips of last round's win that paid the loan (10% auto-repay). */
  repaid?: number | null;
}

export interface DiceView {
  crapless: boolean; odds: string; fieldTwelve: number; buyLay: boolean;
  point: number | null; climb: number[];
  shooter: number | null;
  roll: { d1: number; d2: number; total: number; call: string; seq: number } | null;
  history: number[];
  /** Rollhouse: the 3D throw for the current roll, sent only while the dice are in the air (phase 'dealing'). */
  throw?: ThrowPath | null;
}
/**
 * One recorded dice throw down the Rollhouse tub (see THROW_TABLE). The server simulates it once and every seat plays
 * the same path. f: per frame, per die, x y z (x100) and quaternion x y z w (x10000), all integers. up: index of
 * the box face that ends up on top for each die (+x, -x, +y, -y, +z, -z); the client turns the die model so the
 * rolled number sits on that face. hits: per contact [frame, kind, die, strength x10] with kind 0 felt, 1 side
 * wall, 2 back wall (rubber diamonds), 3 die on die.
 */
export interface ThrowPath { seq: number; fps: number; frames: number; f: number[]; up: [number, number]; hits: number[] }
/** Rollhouse tub in die units (a die is 1 wide). x runs from the shooter's end (-len) to the diamond wall (+len). */
export const THROW_TABLE = { len: 18, wid: 8.45, wall: 3.2, band: 4.8 } as const;
/** Camera timing around a throw (ms): the swoop overhead before the dice fly, and the zoom onto them after. */
export const THROW_TIMING = { swoop: 1100, zoom: 850 } as const;
export interface BacView {
  P: Card[]; B: Card[]; pt: number | null; bt: number | null; w: 'P' | 'B' | 'T' | null;
  /** Cards shown so far (the squeeze reveals them one by one). */
  shown: number;
  squeezer: { P: number | null; B: number | null };
  hist: { w: 'P' | 'B' | 'T'; pp: boolean; bp: boolean; pt: number; bt: number }[];
  lastHand: boolean;
}
export interface BjHandView { cards: Card[]; bet: number; doubled: boolean; done: boolean; res?: string; total: number; soft: boolean }
export interface BjView {
  dealer: Card[]; dealerHole: boolean; dealerTotal: number | null;
  hands: Record<number, BjHandView[]>;
  side: Record<number, { twins: number; flash: number; msg: string }>;
  turn: { seat: number; hand: number } | null;
  insurance: boolean; insured: Record<number, number>;
  hint: string | null;
  rules: { decks: number; h17: boolean; bjPays: string; surrender: boolean };
  queue: string[];
  shoeLeft: number;
}
export interface HoldemSeatView { hole: Card[] | null; folded: boolean; acted: boolean; play: number; result?: { outcome: string; hand: string; net: number; lines: string[] } }
export interface HoldemView {
  street: 'bet' | 'pre' | 'flop' | 'river' | 'show';
  board: Card[]; dealer: Card[] | null; dealerHand: string | null; qualifies: boolean | null;
  seats: Record<number, HoldemSeatView>;
  suggest: string | null;
}

export interface RouletteView {
  wheel: 'euro' | 'amer';
  /** Single zero only: even-money bets get half back when the ball lands on 0. */
  partage: boolean;
  /** The current or last spin (pocket 37 = 00). seq changes each spin. */
  spin: { pocket: number; seq: number } | null;
  /** How long the ball spins, in ms (the server waits this long before paying). */
  spinMs: number;
  /** How long the result shows before the next betting window, in ms. */
  resultMs: number;
  /** Newest first. */
  history: number[];
}

export interface TableView {
  roomId: string;
  game: GameId;
  tier: Tier;
  name: string;
  phase: Phase;
  /** When betting or a decision closes (ms since epoch), or null. */
  deadline: number | null;
  /** Seconds in the betting window. */
  betSeconds: number;
  round: number;
  you: number | null;
  watching: boolean;
  seats: (SeatView | null)[];
  dealer: string;
  message: string;
  sub: string;
  dice?: DiceView; bac?: BacView; bj?: BjView; holdem?: HoldemView; rl?: RouletteView;
  /** Last round's results for you, by spot: chips won (+) or lost (-). */
  results: Record<string, number> | null;
  hostId: string;
}

/** Listing metadata for the hub (Colyseus room metadata). */
export interface TableMeta {
  game: GameId; tier: Tier; name: string; phase: Phase;
  seats: { id: string | null; name: string; fam: string | null; owes?: number }[];
  open: number; humans: number; crapless?: boolean; wheel?: 'euro' | 'amer'; createdBy: string;
}

export type BetMsg = { spot: string; amount: number };
export type RemoveMsg = { spot: string; amount?: number };
