# Milestones

Each milestone ends with a **Done when** line that is checked by running the thing, not by reading
code. Issues live under the matching GitHub milestone; the owner picks the next one.

## M0 — Bootstrap

- Public repo, MIT license, secret scanning + push protection.
- Design documents: `CLAUDE.md`, `docs/architecture.md`, `docs/decisions.md`, this file,
  `docs/venues/binance.md`, `docs/venues/upcoming.md`.
- GitHub milestones M1–M4 and the M1 issue backlog.

**Done when** the M0 design PR is merged and the M1 issues exist.

## M1 — Read-only monitor (Binance)

Thirteen issues, in dependency order. "M1 issue N" elsewhere in the repo means item N of this
list; the GitHub issue number follows each item.

1. Workspace scaffold, tooling and CI (#2).
2. Core: domain types, decimal rules and UI protocol (#3).
3. DB: SQLite + Drizzle — accounts and fills (#4).
4. Adapter: `ExchangeAdapter` read interface and transport (#5).
5. Secrets: keychain-backed `SecretStore` (#6).
6. Binance: instruments, credential check and REST snapshot (#7).
7. Binance: private user-data streams with resync (#8).
8. Binance: public price streams for held instruments (#9).
9. CLI: `keys add | list | remove` (#10).
10. Server: account sessions, state store, REST + WS on loopback (#11).
11. Web: shell, accounts bar, spot holdings, futures positions, open orders (#12).
12. Binance: spot fills ledger and average cost (#13).
13. CLI: `doctor` (#14).

Work order for the open issues, unless the owner picks another unblocked one (approved
2026-11-03): **#14 → #39 → #9 → #38 → #11 → #12 → #13**. Each issue's open blockers are also set
as GitHub issue dependencies ("blocked by"); #39 and #38 are ordering choices, not blockers.

- #10 came first: the server (#11) loads accounts from the DB and the `SecretStore`, and only
  `keys add` creates them. The design rounds that run with #11 need a Demo account's real state.
- #14 next: it needs only #8 and #10, reuses the CLI pieces #10 adds (`SecretStore`,
  `verifyCredential()`, account rows), and gives a one-line-per-check report on keychain, clock
  and stream problems before server work begins.
- #39 (`bun audit` in CI) before #11: #11 and #12 bring Hono, React, Vite and Tailwind (shadcn
  from M2) with hundreds of transitive packages, and GitHub's dependency graph does not read
  `bun.lock`, so the audit gate has to exist before they land.
- #38 (core schema value constraints) before #11: the server and the web app are the first
  consumers of core's protocol schemas, so the constraints are tightened before they exist.
- #9 before #11, #11 before #12: hard dependencies.
- #13 last: a holding the ledger does not cover must show "—" in #12's holdings table.

**Done when**, with one live read-only key and one Demo key added via the CLI, the dashboard shows
for both accounts: spot balances (value in USDT, average cost where the ledger covers the holding,
"—" otherwise), futures positions (size, entry, mark, liquidation, uPnL, leverage, margin mode) and
open orders including conditional orders; a position opened in the Binance app appears within 2 s
without a refresh; cutting the network shows `down` plus stale badges and recovers through a
resync.

**Smoke run (2026-12-14):** every item above passed with `binance-live` (Reading only) and
`binance-demo`, but the USDT values are affected by #64 below. Lags are measured on the
dashboard's `/ws` against the venue timestamps; Demo's clock ran 0.28 s ahead of the local one,
so each Demo lag is about 0.28 s longer than listed.
- `doctor`: 14 of 14 checks.
- Both accounts' spot balances showed a USDT value, and an average cost where the ledger covered
  the holding (live ETH 1477.19, Demo BTC 57422.95), "—" elsewhere.
- A Demo 0.005 BTCUSDT long showed size, entry, mark, liquidation ("—", as on Binance), uPnL,
  leverage and margin mode; it arrived 1.1 s after its venue time, and its close removed it 0.4 s
  after.
- A Demo limit order (price 45000) and stop-market order (trigger 49000) arrived 0.15 s after
  their venue time and left the list when cancelled.
- With the network off, both accounts went `resyncing` and then `down` within 1.5 s of the first
  status change, and the owner saw stale badges; when it came back, each returned to `live` with a
  fresh snapshot.

The run also found that a live and a Demo account share price and instrument keys (#64); #67 fixed
it on 2026-12-14, which closed M1.

## M2 — Trading on Binance Demo

- OrderRouter + `order_intents` table (validate → persist intent → send → reconcile).
- Spot and futures market/limit orders, amend, cancel, cancel-all.
- Partial close (25 / 50 / 75 / 100 %), close-all.
- Leverage, margin mode, TP/SL place and cancel (futures via the Algo API).
- Confirmation modal with estimated notional and fee.

Twelve issues, in dependency order. "M2 issue N" elsewhere in the repo means item N of this
list; the GitHub issue number follows each item.

1. Core: order intents, client order ids and order validation (#68).
2. DB: `order_intents` table (#69).
3. Binance: place, cancel and query orders; position mode (#70).
4. Server: OrderRouter — validate, persist, send, reconcile (#71).
5. Web: order ticket, confirmation dialog and cancel (#72).
6. Fee rates in the order confirmation (#73).
7. Binance: amend, leverage, margin mode and batch place (#74).
8. Binance: futures TP/SL through the Algo API (#75).
9. Server: amend, leverage, margin mode and TP/SL actions (#76).
10. Server: partial close, close-all and cancel-all (#77).
11. Web: position actions and futures ticket fields (#78).
12. Web: amend and cancel-all (#79).

Work order: the list order (approved 2026-12-17), unless the owner picks another unblocked
issue. Each issue's blockers are also set as GitHub issue dependencies ("blocked by").

- Issues 1–4 build the order path for place and cancel; issue 5 makes it usable from the
  dashboard, and issue 6 completes its confirmation.
- A second design round covers what the handoff does not draw: the "checking with Binance" and
  "not found" outcomes, the cancel and cancel-all confirmations, amend, TP/SL add and edit,
  leverage and margin, and close-all with its per-position results. It runs alongside issues
  1–4 and ends before issue 5, whose branch commits the updated handoff.
- Every M2 issue touches `packages/core`, the order path or `order_intents`, so the owner
  merges each M2 PR (`CLAUDE.md`, Owner-review PRs).
- Scope choices (`docs/decisions.md`, 2026-12-17): futures TP/SL in the ticket only for market
  entries; cancel-all spares the TP/SL shown on position cards.
- M2 ends with a Demo smoke run on the owner's machine (`CLAUDE.md`, Test flow); as with M1's
  (#65), its record issue is opened when the run happens.

**Done when** every action works end-to-end from the UI on Demo, the server refuses every order
action on a `live` account, and a test proves that an injected unknown outcome (503) leads to
`queryOrder` reconciliation, never a second order.

## M3 — Live trading

- `accounts.trading_enabled`, toggled only by `bun run cli -- accounts enable-trading <label>` with
  a typed confirmation; never from the UI or the API.
- `docs/live-checklist.md`: the steps before the first real-money order.

**Done when** the checklist has been executed once with a minimum-notional live order.

## M4 — Bybit

- `packages/bybit` implementing the same `ExchangeAdapter`.

**Done when** `packages/bybit` passes the same adapter contract tests as Binance and both venues
appear side by side in the dashboard.

## Later

- Hyperliquid, Aster and Lighter adapters (`docs/venues/upcoming.md`).
- Deployment behind Cloudflare Access.
