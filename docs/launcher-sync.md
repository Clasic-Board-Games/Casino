# Paper Moon Casino and the launcher

The launcher owns every chip. The casino server holds chips on the felt in memory and sends each round's result
back. Full endpoint details are in Game-Launcher `docs/LAUNCHER_SYNC.md` ("Casino chip bank").

## Sign-in

The launcher opens `/play/paper-moon/#lt=<token>`: an ES256 JWT (`sub`, `name`, `fam`, `aud: paper-moon`). The
server checks it against `LAUNCHER_JWKS_URL`. Kid accounts without the parent switch never get a casino token, and the
wallet calls answer `{ allowed: false }` as a second lock.

## Chip bank calls

All are `POST {LAUNCHER_API_URL}/v1/casino/<name>` with `X-Game-Id: paper-moon` and
`X-Game-Signature: t=<unix>,v1=<hex hmac-sha256(LAUNCHER_RESULT_SECRET, "<t>.<body>")>`.

| Call | Body | Use |
| --- | --- | --- |
| `wallets` | `{ playerIds, checkin }` | Bank, streak, top-up and rescue state; `checkin` pays the daily streak once. |
| `claim` | `{ playerId, kind: 'topup' \| 'rescue' }` | Daily top-up to 5,000 or the 1,000 rescue grant. |
| `settle` | `{ ref, entries: [{ playerId, delta, note }] }` | One table round. Idempotent on `ref` (`<roomId>-<round>`). |
| `leaderboard` | `{ playerId, board: 'chips' \| 'win', scope: 'family' \| 'site' }` | Chip boards on the floor. |
| `history` | `{ playerId }` | Chip history sheet. |

## How a round moves chips

1. A bet is staked in memory: available = launcher bank + unsent wins − chips on the felt.
2. When the round settles, each player's `delta` = chips back + felt after − felt before.
3. The delta goes into a disk outbox (`DATA_DIR/chips`) and is sent with backoff until the launcher accepts it.
   Refused settlements move to `DATA_DIR/chips/failed` for a look by hand.

Win bonuses for other launcher games (+250 ranked, +50 vs bots) are added by the launcher itself when those games
report a win.
