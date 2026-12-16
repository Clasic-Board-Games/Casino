import type { GameId, TableView } from '@paper-moon/rules';
import { domeroll, rollhouse } from './dice.js';
import { baccaratFelt } from './baccarat.js';
import { blackjackFelt } from './blackjack.js';
import { holdemFelt } from './holdem.js';
import { rouletteFelt } from './roulette.js';

export interface Felt {
  setup(el: HTMLElement): void;
  render(v: TableView, el: HTMLElement): void;
  /** Game buttons beside the chip rack (Hit, Stand, Play 4x, Roll...). */
  actions?(v: TableView): string;
  onAction?(act: string, btn: HTMLElement, v: TableView): void;
  /** Label of the Ready button while betting, or '' to hide it. */
  readyButton?(v: TableView): string;
  onReady?(v: TableView): void;
  /** Turn a tapped spot into the bet to send (e.g. a number box becomes place6 / buy6 / lay6). */
  spotFor?(spot: string, v: TableView): string | null;
  /** A tap on the felt that the felt handles itself (e.g. craps Press mode); return true to skip placing a bet. */
  tapBet?(target: HTMLElement, v: TableView): boolean;
  betLabel?(spot: string): string;
  rules?(v: TableView): string;
}

export const felts: Record<GameId, Felt> = { domeroll, rollhouse, 'velvet-nine': baccaratFelt, 'velvet-ace': blackjackFelt, showdown: holdemFelt, tidewheel: rouletteFelt };
