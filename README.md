# Paper Moon Casino

Six play-money casino tables for the family game launcher, with one shared chip bank. Chips are for fun only:
they are never bought, sold or cashed out.

| Table | Game |
| --- | --- |
| **Domeroll** | Dice in a glass dome; every seat bets the same roll. Classic or Crapless, the Climb side bet, no timer: the dome pops once everyone presses Ready. Upright on phones. |
| **Rollhouse** | Craps with a shooter. Classic or Crapless, odds 3-4-5x (2x/10x options), Field 2 and 12 double, Buy/Lay at 5% on wins, Big 6/8, the Climb (34/34/175), no roll timer (the shooter rolls when ready). |
| **Velvet Nine** | No-commission baccarat (Banker 6 pays half), Tie 8:1, Player/Banker pair 11:1, squeeze for the biggest bettor on each side, big road plus every road. |
| **Velvet Ace** | Six-deck blackjack, S17 (H17 option), 3:2 (6:5 option), DAS, split to 4, late surrender, insurance, Twins and Flash side bets, basic-strategy hints, watch and queue when full. |
| **Showdown Hold'em** | Hold'em against the house: Ante = Blind, Trips on every table, Play 4x/3x, 2x, 1x, 40 s decisions, optional suggested play. |
| **Tidewheel** | Roulette with a layered 3D wheel. Single zero (La Partage on by default, off option) or double zero, picked at Quick Seat. Every inside bet (straight, split, street, corner, six line, trios/first four or baskets/top line) and outside bet at real payouts, 30 s betting window (15/20/45 options), 8 s spin with a big wheel, number reveal, then a winnings pop-up. |

The casino floor has the chip bank (10,000 to start, free daily top-up to 5,000, 7-day streak, 1,000 rescue grant
once a day at zero, bonus chips for launcher wins), Low/Mid/High rooms, Quick Seat on every game, friends' tables at
the top, live tables, family and site chip boards and floor chat. Every table shows other players' bets as
seat-coloured chips with initials, lets you take bets down (drag to the rack or off the table; right-click or
long-press for one chip; Undo and Clear) and has voice and video for seated players.

Cameras use the Low Tide card look (camera or initial, name bar with the mic state, seat-colour border that turns
green while talking). On Velvet Ace and Showdown each camera sits at its seat on the felt; Velvet Nine and Tidewheel have a row of
cameras along the rail; Domeroll and Rollhouse show them in the side-panel seat cards (a strip over the felt on
phones). Tap a camera to see it big and mute that player or hide their camera. Mic and Camera on/off buttons sit
in the top bar; the camera starts on when the launcher's "join with camera" setting is on. In `npm run dev`, add
`?camdemo` to the URL for stand-in cameras (drawn faces, never bundled in production builds).

## Layout

- `packages/rules`: table rules, payouts, the shared protocol and an in-memory chip bank (tested).
- `packages/server`: Colyseus server. A `hub` room (wallet, Quick Seat, listings, boards, chat) and one room type
  per table. One process holds every table, so chips can't be spent twice across tables.
- `packages/client`: Vite + TypeScript client (floor and all six felts).
- `packages/launcher-mock`: a tiny stand-in launcher for local development.

## Develop

```sh
npm ci
npm run dev        # dev launcher :4000, game server :2567, client :5173
npm test
```

Open http://localhost:5173 and sign in with any name.

## Deploy

One container serves the game server and the built client:

```sh
docker build -f deploy/Dockerfile --build-arg VITE_BASE=/play/paper-moon/ -t paper-moon .
```

Behind the launcher it is included from `games/paper-moon/compose.yml` in Game-Launcher (profile `paper-moon`).
Settings are in `packages/server/.env.example`; how chips move to and from the launcher is in
[docs/launcher-sync.md](docs/launcher-sync.md). Run exactly one copy: live tables and unsettled bets are in memory,
and settlements waiting for the launcher are queued on disk in `DATA_DIR`.
