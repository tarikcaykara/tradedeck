# Architecture

Status: design (M0). Nothing here runs yet; each section names the milestone that implements it.
Venue facts (endpoints, limits, URLs) live in `docs/venues/binance.md` with their sources; this
document only fixes the shape of the system.

## 1. Overview

tradedeck is a single-user terminal that runs on the owner's machine. One process —
`apps/server` — holds the venue credentials, keeps one session per exchange account, merges REST
snapshots and private streams into an in-memory state store, and pushes that state to the browser
over one WebSocket. The browser never holds a credential and never talks to a venue. From M2 the
browser also sends order intents, which the server validates, persists and executes.

```mermaid
flowchart LR
  web["apps/web — React UI"] -- "REST + one WS (loopback)" --> server
  cli["apps/cli — keys, doctor"] --> keychain[(OS keychain)]
  server["apps/server — Bun + Hono<br/>only process holding credentials"] --> keychain
  server --> db[(SQLite)]
  server --> binance["packages/binance"]
  binance --> adapter["packages/adapter"]
  adapter --> core["packages/core (pure)"]
```

## 2. Workspace layout

Bun workspaces, npm scope `@tradedeck/*`:

```
apps/server      @tradedeck/server   credentials, venue sessions, state store, OrderRouter (M2), API
apps/web         @tradedeck/web      React UI; talks only to apps/server
apps/cli         @tradedeck/cli      keys add|list|remove, doctor
packages/core    @tradedeck/core     pure: domain types, decimal rules, PnL, avg cost, protocol schemas
packages/adapter @tradedeck/adapter  ExchangeAdapter interface, capabilities, transport
packages/binance @tradedeck/binance  Binance spot + USDⓈ-M adapter (live + demo)
packages/db      @tradedeck/db       Drizzle schema, migrations, client
packages/secrets @tradedeck/secrets  SecretStore interface + keychain implementation
```

Import direction (enforced by `test/workspace.test.ts` in M1 issue 1, from the dependencies each
`package.json` declares):

```
packages/core     → (nothing)
packages/adapter  → core
packages/binance  → adapter, core
packages/db       → core (types only)
packages/secrets  → core
apps/server       → core, adapter, binance, db, secrets
apps/cli          → core, adapter, binance, db, secrets
apps/web          → core
```

`apps/web` reaching `adapter`, `binance`, `db` or `secrets` is forbidden. Each later venue is its
own package (`packages/bybit`, `packages/hyperliquid`, …) with the same edges as
`packages/binance`, so venue-specific dependencies (EIP-712 signing, Lighter's Go→WASM signer) stay
isolated in the package that needs them.

`packages/core/src` imports nothing from `bun`, `bun:*` or `node:*`, performs no I/O and receives
the clock as a parameter; that is what lets `apps/web` import it.

## 3. Process model

- `apps/server` listens on `127.0.0.1:8790` — never `0.0.0.0`, never a LAN address. `bun run
  server` starts it (`apps/server/src/index.ts`); SIGINT/SIGTERM end every stream before it exits.
- Development: `bun run dev` starts the server and the Vite dev server on `localhost:5173`, which
  proxies `/api` and `/ws` to the server. Both proxy entries set `changeOrigin: true` (so the
  forwarded `Host` is `127.0.0.1:8790`) and `/ws` sets `ws: true`. The browser's `Origin` stays
  `http://localhost:5173`, which the guard allows; `strictPort` keeps Vite off any other port.
- Production: `apps/web` is built once (`bun run build`) and served by `apps/server` from the same
  origin, from `apps/web/dist` whenever that build exists.
- **Loopback guard** — middleware in front of every route, the WebSocket upgrade included, built
  from the port the server listens on (8790; the tests use a random one):
  - `403` when `Host` ∉ {`127.0.0.1:8790`, `localhost:8790`};
  - `403` when `Origin` is present and ∉ {`http://127.0.0.1:8790`, `http://localhost:8790`,
    `http://localhost:5173`, `http://127.0.0.1:5173`}.

  This is the DNS-rebinding and CSRF defence for a local API that will place orders: a hostile web
  page can make the browser reach `127.0.0.1`, but it cannot forge the `Host` it was loaded under or
  the `Origin` the browser attaches. The server emits no CORS headers.
- Threat model: the machine and its logged-in user are trusted (the keychain makes the same
  assumption). There is no in-app login; deployment beyond loopback is deferred and will add an
  edge gate before it happens (`docs/milestones.md`, Later).

## 4. Domain model

Implemented in `packages/core` (M1 issue 2). Every price, quantity and money amount is a decimal
**string**: an optional minus, at most 20 integer digits and an optional fraction of at most 20
digits, leading and trailing zeros aside (`DECIMAL_STRING`; no exponent, `+` or bare dot).
Arithmetic happens in `decimal.js`, never on JS numbers, at a precision at which a difference of
two inputs times a third is exact. Prices and quantities are never negative; ticks and steps, and
the prices whose absence is `null` (`liquidationPrice`, an order's `price` and `triggerPrice`), are
positive. Balances, PnL and fees stay signed. An `Instrument`'s `id` is always
`${venue}:${kind}:${symbol}`. Absent values are `null` end to end and render as "—" — never a
zero placeholder. Each type below is inferred from a strict Zod schema of the same name plus
`Schema` (`Position` ← `PositionSchema`); an unknown key fails validation.

```ts
type Venue = 'binance';                       // grows per venue package
type Environment = 'live' | 'demo';
type InstrumentKind = 'spot' | 'linear' | 'inverse';
// Binance USDⓈ-M = 'linear'. M1–M3 implement 'spot' and 'linear' only.

type InstrumentId = `${Venue}:${InstrumentKind}:${string}`; // e.g. "binance:linear:BTCUSDT"

type PriceRule =
  | { kind: 'tick'; tick: string }                                  // Binance, Bybit, Aster
  | { kind: 'sigfig'; sigFigs: number; maxDecimals: number };       // Hyperliquid

type QtyRule = { step: string; marketStep: string; minQty: string };

// Rules are plain data so they serialize to the UI. Core exports:
//   roundPrice(rule, price, side)  buy → round down, sell → round up:
//                                  the user never pays worse than typed;
//                                  throws if a buy would round to zero
//   roundQty(rule, qty)            always round down
//   notional(qty, price)

interface Instrument {
  id: InstrumentId;
  venue: Venue;
  kind: InstrumentKind;
  symbol: string;              // venue symbol, e.g. "BTCUSDT"
  base: string;
  quote: string;
  settle: string | null;       // null for spot
  priceRule: PriceRule;
  qtyRule: QtyRule;
  minNotional: string;
  maxLeverage: number | null;  // null for spot
}

interface Balance {
  accountId: string;
  scope: 'spot' | 'derivs' | 'unified';
  asset: string;
  free: string;
  locked: string;
  total: string;
  updatedAt: number;  // venue event time
}

interface Position {
  accountId: string;
  instrumentId: InstrumentId;
  side: 'long' | 'short';
  positionSide: 'both' | 'long' | 'short';  // 'both' = one-way mode
  size: string;                             // never negative; direction is `side`
  entryPrice: string;
  markPrice: string;
  liquidationPrice: string | null;
  unrealizedPnl: string;
  leverage: number;
  marginMode: 'cross' | 'isolated';
  updatedAt: number;                        // venue event time, ms
}

interface Order {
  accountId: string;
  instrumentId: InstrumentId;
  venueOrderId: string;                     // opaque; algo orders use the algo id
  clientOrderId: string;
  side: 'buy' | 'sell';
  type: 'market' | 'limit' | 'stop_market' | 'stop_limit' | 'take_profit_market'
      | 'take_profit_limit' | 'trailing_stop_market';
  status: 'new' | 'partially_filled' | 'filled' | 'canceled' | 'rejected' | 'expired'
        | 'triggered';
  qty: string;
  filledQty: string;
  price: string | null;
  triggerPrice: string | null;
  reduceOnly: boolean;
  timeInForce: 'gtc' | 'ioc' | 'fok' | 'post_only' | 'gtd';  // gtd: futures Good-Till-Date
  positionSide: 'both' | 'long' | 'short';
  createdAt: number;
  updatedAt: number;
}

interface Fill {
  accountId: string;
  instrumentId: InstrumentId;
  venueTradeId: string;
  venueOrderId: string;
  side: 'buy' | 'sell';
  qty: string;
  price: string;
  fee: string;
  feeAsset: string;
  realizedPnl: string | null;               // null for spot
  ts: number;
}

interface AccountSnapshot {
  accountId: string;
  balances: Balance[];
  positions: Position[];
  openOrders: Order[];                      // conditional (algo) orders included
  fetchedAt: number;
}

interface PriceUpdate {                     // subscribePrices callback; the `price` message adds `environment`
  instrumentId: InstrumentId;
  price: string;
  kind: 'mark' | 'last';                    // futures mark, spot last
  ts: number;
}

type AccountStatus = 'connecting' | 'live' | 'resyncing' | 'down';
```

## 5. ExchangeAdapter interface

Defined in `packages/adapter`, except `Credential` and `CredentialReport`, which live in
`packages/core` because `packages/secrets` may import only core. Members carry the milestone that
implements them; M1 code implements only the M1 members — no stubs for later ones.

```ts
interface ExchangeAdapter {
  // ── M1: read ──────────────────────────────────────────────────────────
  readonly venue: Venue;
  readonly capabilities: Partial<Record<InstrumentKind, KindCapabilities>>;
  verifyCredential(): Promise<CredentialReport>;
  loadInstruments(kinds: InstrumentKind[]): Promise<Instrument[]>;
  fetchSnapshot(): Promise<AccountSnapshot>;
  subscribe(handlers: {
    onSnapshot(s: AccountSnapshot): void;   // after connect and every resync; replaces, never merges
    onBalance(b: Balance): void;
    onPosition(p: Position): void;
    onOrder(o: Order): void;
    onFill(f: Fill): void;
    onStatus(s: AccountStatus): void;
    onError(err: Error): void;              // recovered or retried failures; for logs, no credentials
  }): () => void;                                         // returns unsubscribe
  subscribePrices(instrumentIds: InstrumentId[], onPrice: (p: PriceUpdate) => void): () => void;
  // Every fill of one instrument newer than `since` (the newest fill the caller holds), oldest
  // first; `since` null: every fill the venue still serves. May repeat fills at `since.ts`.
  fetchFills(instrumentId: InstrumentId, since: Pick<Fill, 'venueTradeId' | 'ts'> | null): Promise<Fill[]>;

  // ── M2: trade ─────────────────────────────────────────────────────────
  placeOrder(req: OrderRequest): Promise<OrderAck>;
  amendOrder(req: { instrumentId: InstrumentId; clientOrderId: string; qty: string; price: string }): Promise<OrderAck>;
  cancelOrder(req: { instrumentId: InstrumentId; clientOrderId: string }): Promise<OrderAck>;
  cancelAll(scope: { instrumentId: InstrumentId }): Promise<OrderAck[]>;
  queryOrder(req: { instrumentId: InstrumentId; clientOrderId: string }): Promise<Order | null>;
  setLeverage(instrumentId: InstrumentId, leverage: number): Promise<void>;
  setMarginMode(instrumentId: InstrumentId, mode: 'cross' | 'isolated'): Promise<void>;
}

interface CredentialReport {
  canRead: boolean;
  canTradeSpot: boolean;
  canTradeDerivs: boolean;
  canWithdraw: boolean;
  canTransfer: boolean;
  ipRestricted: boolean;
}

// M2
interface OrderRequest {
  instrumentId: InstrumentId;
  clientOrderId: string;
  side: 'buy' | 'sell';
  type: Order['type'];
  qty: string;                 // already rounded by core
  price: string | null;
  triggerPrice: string | null;
  timeInForce: Order['timeInForce'];
  reduceOnly: boolean;
  positionSide: Order['positionSide'];
}

// An ack is never treated as a fill; fills arrive through subscribe().
type OrderAck =
  | { status: 'accepted'; order: Order }
  | { status: 'rejected'; code: string; message: string }
  | { status: 'unknown'; clientOrderId: string };

type Credential =
  | { kind: 'ed25519'; apiKey: string; privateKeyPem: string }  // Binance default
  | { kind: 'hmac'; apiKey: string; secret: string };
// Future kinds, added with their venue: 'rsa' (Bybit), 'evm_agent' (Hyperliquid, Aster V3),
// 'zk_api_key' (Lighter). See docs/venues/upcoming.md.

interface KindCapabilities {
  amend: 'native' | 'limit_only' | 'qty_down_or_cancel_replace' | 'none';
  cancelAll: 'native' | 'per_symbol' | 'emulated';
  closePosition: 'native' | 'emulated';
  hedgeMode: boolean;
  batchMax: number;
  conditionalOrders: 'inline' | 'separate_api' | 'none';
}

declare function createBinanceAdapter(opts: {
  accountId: string;              // stamped on every balance, position and order
  environment: Environment;
  credential: Credential;
  fetch?: Fetch;                  // injected in tests; (url, init) => Promise<Response>
  WebSocket?: WebSocketCtor;      // injected in tests
  now?: () => number;             // injected clock
  timers?: Timers;                // injected with the clock; default systemTimers
}): ExchangeAdapter;
```

Binance values:

| Kind | amend | cancelAll | closePosition | hedgeMode | batchMax | conditionalOrders |
|---|---|---|---|---|---|---|
| `spot` | `qty_down_or_cancel_replace` | `per_symbol` | `emulated` | `false` | 1 | `inline` |
| `linear` | `limit_only` | `per_symbol` | `emulated` | `true` | 5 | `separate_api` |

Binance `verifyCredential()` on `live` reads `GET /sapi/v1/account/apiRestrictions` and maps
`enableReading` → `canRead`, `enableSpotAndMarginTrading` → `canTradeSpot`, `enableFutures` →
`canTradeDerivs`, `enableWithdrawals` → `canWithdraw`, `enableInternalTransfer ||
permitsUniversalTransfer` → `canTransfer`, `ipRestrict` → `ipRestricted`. Every field is optional
in Binance's own types: a missing `enableWithdrawals`, `enableInternalTransfer` or
`permitsUniversalTransfer` counts as `true`, so `keys add` refuses the key, and any other missing
flag counts as `false`. Demo serves no `/sapi` (404), so on `demo` the report comes from
`GET /api/v3/account` and `GET /fapi/v1/accountConfig`, with `canWithdraw: false` and
`canTransfer: false`: their `canWithdraw` is an account flag, and Demo keys have no withdrawal or
transfer permission (`docs/venues/binance.md`, Keys & permissions; `docs/decisions.md`,
2026-10-24 and 2026-11-01).

The terminal composes what a venue lacks from the capability flags — e.g. close-all as one
reduce-only order per position, cancel-all as one call per symbol — instead of each adapter
pretending to support it.

### Transport

`packages/adapter` also holds the venue-neutral transport the venue packages build on. It names no
venue: base URLs, the API-key header and the server-time endpoint come from the venue package.

- **Signer** (`createSigner(credential)`): HMAC-SHA256 → lowercase hex; Ed25519 → base64 over the
  UTF-8 payload. The PEM is parsed once; an unparseable or non-Ed25519 PEM throws a fixed message
  that echoes no key material. The secret lives only in a closure, so no property of a signer
  carries it.
- **REST client** (`createRestClient`): query-signed scheme — every parameter in the query string,
  no body. A `signed` request appends `recvWindow` (default 5000) and `timestamp` from the server
  clock, signs that exact query and appends the percent-encoded `signature`; an `apiKey` request
  sends only the key header. `fetch` is injectable. Each request times out after 10 s by default,
  response body included. Redirects are refused (`redirect: "error"`, a `network` error): a
  redirect would carry the API-key header to another origin. The parsed JSON is returned as
  `unknown`; Zod validation belongs to the venue package.
- **`VenueError`**: `kind` (`http` | `network` | `timeout` | `decode`), `method`, the bare `path`,
  `status`, the venue `code` as a string and `retryAfterMs` (from `Retry-After` on 429/418). Neither
  the message nor any field carries the query, headers, API key or signature: a `network` error
  keeps only the system error code (e.g. `ECONNREFUSED`), never the fetch error's message or the
  error itself. A `timeout` leaves the outcome unknown.
- **No automatic retries** anywhere in the transport; the caller decides (hard rule 5, and Binance
  requires backing off after a 429).
- **Server clock** (`createServerClock`): offset = server time − midpoint of the local request
  window. It resyncs after `maxAgeMs` (default 30 min) or `invalidate()` (e.g. on Binance `-1021`);
  concurrent callers share one sync, a sync already in flight when `invalidate()` runs does not
  count, and a failed sync leaves the clock unsynced.
- **Reconnecting socket** (`createReconnectingSocket`): injectable `WebSocket`, clock, timers
  (`Timers`: `setTimeout`/`clearTimeout`, default `systemTimers`) and random; the URL is resolved
  again before every connect (a fresh listen key); statuses `connecting` / `open` / `closed` with
  `retryInMs`. The delay uses equal jitter: `cap = min(maxDelay, initialDelay × 2^attempt)`, delay
  uniform in `[cap/2, cap]` (defaults 1 s and 30 s). The backoff resets only after a connection
  stayed open `stableAfterMs` (default 30 s): a private stream may be silent for long. A rejected
  `url()` or a throwing constructor is a failed attempt (`code` null); a throwing constructor's
  reason is the fixed `WebSocket constructor failed`, since its message can quote the URL and the
  listen key in it.
  - **Heartbeat:** every `heartbeatMs` (default 15 s) while open, the socket is terminated if
    nothing arrived since the previous tick (a message, ping or pong), else it sends a ping. A
    silently dead connection is dropped within two intervals and then reconnects like any other
    close; the `closed` reason is `heartbeat timeout`.
  - **`reconnect()`** terminates the open connection (reason `reconnect`); the usual backoff
    connects again. The venue package uses it for a refused subscription, an expired listen key,
    a server shutdown notice and the daily rotation.
  - `close()` is final, also when called from `onStatus`: no URL is resolved and no retry is armed
    after it.

## 6. Streaming & state

- Session start (per account): `subscribe()` alone. It emits `connecting` at once, opens the
  private streams, takes a REST snapshot once they are all up, emits it with `onSnapshot`, then
  `live`. `fetchSnapshot()` stays on the interface for one-off reads.
- Events that arrive before a snapshot lands are buffered, then applied in `E` order after
  `onSnapshot` and before `live`; a drop or resync discards the buffer, because the next snapshot
  postdates it.
- On any private-stream drop a `live` account goes `resyncing`; once every stream is back, a fresh
  REST snapshot **replaces** the account's state and the status returns to `live`. A resync never
  merges into old state. An event the adapter cannot decode also resyncs (without reconnecting).
  Three consecutive failures — a stream dropping or failing to connect while not `live`, or a
  failed snapshot — make the status `down` until the next `live`. A failed snapshot is retried
  after `min(30 s, 1 s × 2^(failures − 1))`. Statuses are emitted on change only.
- Streams are rotated before a venue's 24 h connection limit (Binance: at 23 h), which costs one
  resync a day.
- When a venue's position or balance events lack fields the domain needs (Binance futures: mark
  price, liquidation price, leverage, free/locked), the adapter re-reads that symbol's position
  or the wallet over REST when an event names it, mapped exactly like the snapshot. A position the
  re-read no longer returns is emitted with size `"0"`.
- Events are applied in venue event-time order (Binance `E`); an event older than the state it
  would overwrite is dropped.
- A position with size `"0"` is removed; an order reaching a terminal status (`filled`,
  `canceled`, `rejected`, `expired`) leaves the open-orders list.
- Prices: `subscribePrices` covers every instrument the account holds or has an order on —
  futures mark price, spot last price against USDT. The server picks that set; the adapter
  multiplexes every `subscribePrices` call onto one socket per market and sends only the changes,
  and a reconnect resubscribes the current set (`docs/venues/binance.md`, Price streams). uPnL is
  recomputed in core from the mark stream: long `(mark − entry) × size`, short
  `(entry − mark) × size`. Spot holding value is `total × last`.
- Instruments and prices are kept per environment. An instrument id names no environment, and a
  live and a Demo account hold the same ids (`binance:spot:BTCUSDT`) with their own prices and
  instrument rules (`docs/decisions.md`, 2026-12-14).
- Server sessions (`apps/server/src/sessions.ts`), one per account:
  - the credential comes from the keychain; a missing or unreadable entry leaves the account
    `down` and is logged, and no adapter is built;
  - instruments load once per environment and are stored under it;
  - `subscribe()` feeds the store;
  - price subscriptions follow the account's held set: its positions, its open orders, and
    `<asset>USDT` for each spot balance other than USDT whose instrument its environment lists;
    each price is stored under the account's environment;
  - the fills ledger (`apps/server/src/ledger.ts`, §10) follows the snapshot, balance and fill
    callbacks.
- The store (`apps/server/src/store.ts`) applies the rules above to balances, positions and orders
  alike (each carries `updatedAt`). A balance whose total is zero is removed. Fills are only
  forwarded; the ledger syncs the `fills` table from the venue. The store also keeps each covered
  spot holding's average cost: a snapshot keeps the costs of the spot holdings it still has, and a
  removed spot balance drops its cost without a message of its own.
- The UI shows per-account status and a "stale" badge on every row of an account that has data and
  is not `live`, and on every row of every account with data while the browser has lost the
  server.

## 7. Server ↔ UI protocol

Zod schemas in `packages/core/src/protocol.ts`; the server validates what it sends and the web app
parses what it receives with the same schemas.

- `GET /api/state` → `StateSnapshot`:

  ```ts
  interface StateSnapshot {
    accounts: { id: string; label: string; venue: Venue; environment: Environment; status: AccountStatus }[];
    instruments: { environment: Environment; instrument: Instrument }[];  // only those the snapshots reference, per environment
    snapshots: AccountSnapshot[];
    averageCosts: { accountId: string; asset: string; averageCost: string }[];  // covered spot holdings only
  }
  ```

- WebSocket `/ws`, server → client, discriminated on `type`:

  ```ts
  type ServerMessage =
    | { type: 'snapshot'; state: StateSnapshot }      // on connect and after every resync
    | { type: 'balance'; balance: Balance }
    | { type: 'position'; position: Position }
    | { type: 'order'; order: Order }
    | { type: 'fill'; fill: Fill }
    | ({ type: 'price'; environment: Environment } & PriceUpdate)
    | { type: 'account_status'; accountId: string; status: AccountStatus }
    | { type: 'average_cost'; accountId: string; asset: string; averageCost: string | null };  // null removes
  ```

- On connect, `/ws` sends the snapshot, then the latest price of every instrument that has one
  in each environment, then deltas. Every message is checked against `ServerMessageSchema`
  first; one that fails is logged and never sent.
- The web app (`apps/web/src/state/`) keeps this state in a Zustand store with per-field
  selectors; it has no other data source in M1. It parses every message with
  `ServerMessageSchema` and logs and drops one that fails; a closed socket reconnects after
  1 s, 2 s, 4 s … up to 10 s, and the snapshot sent on connect replaces the state. It mirrors the
  server store's removal rules, including that a zero spot balance drops that asset's average
  cost, and keys instruments and prices by environment and instrument id; each row reads its
  account's environment. The header's spot ticker shows live prices when there are any, else
  Demo's, tagged DEMO. Order intents (M2) are REST `POST`s whose results arrive back over `/ws`.
- The positions view shows a TP/SL order on the position it protects: a conditional derivatives
  order on the same instrument and position side, on the closing side. Every other open order is
  in the orders table, which counts the ones shown on position cards.

## 8. Order lifecycle (M2)

```mermaid
sequenceDiagram
  participant UI as apps/web
  participant R as OrderRouter (apps/server)
  participant DB as order_intents
  participant A as adapter
  participant V as venue
  UI->>R: order action (after confirmation modal)
  R->>R: validate with core rules (rounding, minNotional, environment)
  R->>DB: insert intent — pending, clientOrderId
  R->>A: placeOrder(req)
  A->>V: signed request
  alt accepted
    A-->>R: status accepted
    R->>DB: intent acked
  else rejected
    A-->>R: status rejected, code, message
    R->>DB: intent rejected
  else timeout, 5xx or unknown error
    A-->>R: status unknown, clientOrderId
    loop until resolved
      R->>A: queryOrder(clientOrderId)
      A->>V: query by clientOrderId
    end
    R->>DB: intent acked or not_found — never re-sent
  end
  V-->>A: user-data event
  A-->>R: onOrder / onFill
  R->>DB: intent done
  R-->>UI: order and fill deltas over /ws
```

Fixed choices:

- `clientOrderId = "td-" + Date.now().toString(36) + "-" + 4 random base36 chars` — at most 36
  characters and matches Binance's `^[\.A-Z\:/a-z0-9_-]{1,36}$`. The server generates it with the
  injected clock.
- `queryOrder` retries with backoff for a bounded window. An order still unknown after it is
  marked `not_found` and shown to the user; nothing re-sends automatically.
- In M2 the server refuses every order action on a `live` account (hard rule 7).
- Partial close = percent of size rounded DOWN to `qtyRule.marketStep`, sent as a reduce-only
  MARKET order (hedge mode: the position's `positionSide` with the opposite side).
- Close-all = one reduce-only MARKET per open position, sent via `/fapi/v1/batchOrders` in chunks
  of 5; the result is reported per position. Binance has no close-all endpoint.
- Amend:
  - futures LIMIT → `PUT /fapi/v1/order`, sending both quantity and price;
  - spot quantity down → `PUT /api/v3/order/amend/keepPriority`;
  - spot price change → `POST /api/v3/order/cancelReplace` with `STOP_ON_FAILURE`.
- Futures TP/SL live in the Algo API (`/fapi/v1/algoOrder`); `/fapi/v1/order` rejects conditional
  types with `-4120`. An untriggered algo order cannot be modified, so editing one is cancel +
  place.
- Every order shows a confirmation modal: side, quantity, estimated notional, estimated fee. Fee
  rate source is settled in M2 — candidates are spot `GET /api/v3/account/commission` and futures
  `GET /fapi/v1/commissionRate` (both present in Binance's official connector; response mapping
  to be verified).

## 9. Secrets & key onboarding

```ts
interface SecretStore {
  get(accountId: string): Promise<Credential | null>;
  set(accountId: string, credential: Credential): Promise<void>;
  delete(accountId: string): Promise<boolean>;
}
```

- `createKeychainSecretStore()` (`packages/secrets/src/keychain.ts`) is the only file that touches
  `Bun.secrets` (experimental since Bun 1.2.21): service `tradedeck`, name = accountId, value =
  `JSON.stringify(credential)`. A headless server deployment later adds another implementation;
  `Bun.secrets` documents no headless fallback. `get` parses the entry with core's
  `CredentialSchema` and throws `secrets: keychain entry for account <id> is not a valid
  credential` on a corrupt entry; the backend is injectable (`opts.backend`), and tests use an
  in-memory fake.
- Only `apps/server` and `apps/cli` construct a `SecretStore`. Credentials are never logged,
  persisted elsewhere, or sent to the browser.

Onboarding (M1 issue 9, `apps/cli/src/keys.ts`):

```
bun run cli -- keys add --venue binance --env live|demo --label <label> [--kind hmac]
```

`--label` is 1–64 letters, digits, `.`, `_` or `-`; `keys remove` takes any stored label, so one
saved before this rule stays removable. `keys add` and `keys remove` prompt, so they need a
terminal: with a non-TTY stdin they exit 1 before the database or the keychain is opened, since a
prompt at EOF would never settle. `keys list` runs anywhere.

1. A label already in use is refused before anything else, so no venue key is created in vain.
2. Default `ed25519`: the CLI generates the keypair in memory and prints only the **public** key
   PEM, to paste into Binance's "Self-generated" API-key form. It then reads the API key from a
   hidden prompt. The private key never touches disk or the clipboard.
3. `--kind hmac`: reads API key and secret from hidden prompts.
4. Runs `verifyCredential()` and prints the report.
5. Refuses when `canWithdraw` or `canTransfer` is true — nothing is stored. The other flags are
   informational.
6. Writes the `accounts` row first and the keychain entry second; if the keychain write fails, the
   row is deleted again (`docs/decisions.md`, 2026-11-01).

A failed check or keychain write prints the error's message with the credential's values (and each
PEM body line) cut out, since a venue or the keychain may echo what it was given.

`keys list` prints label, venue, environment, credential kind and creation time — never key
material. `keys remove <label>` asks for the label to be typed, then deletes the keychain entry
first and the account second (its `fills` cascade). A missing keychain entry is not an error; a
failed keychain delete keeps the account, so the command can be retried.

`bun run cli -- doctor` places no order, writes no key and never prompts, so it runs without a
terminal. It has two side effects: opening the database applies pending migrations, as every
command does, and the futures stream check's `POST /fapi/v1/listenKey` extends the account's active
listen key by 60 min. It prints one line per check (`ok`, `FAIL` or `skip`), then a summary, and
exits 1 when any check fails:

- **database**: opens the file, which applies pending migrations, and fails when the file holds a
  migration from a newer build (`migrationStatus()`); drizzle's migrator accepts such a file
  without a word. A failure skips the accounts.
- **keychain**: reads an entry no account has; a rejection means the keychain is unreachable, and
  the accounts are skipped.
- **Per account**, oldest first:
  - **credential**: the keychain entry exists. Without it, the account's other checks are skipped.
  - **clock** per host: server time minus the local midpoint of a public time request. It fails
    outside Binance's window (`−1000 ms < offset ≤ recvWindow`). The adapter stamps signed requests
    with its server clock, so a clock outside the window does not break signing by itself, but
    every signed request then depends on that clock's resync.
  - **permissions**: `verifyCredential()`. It fails when the key cannot read or allows withdrawals
    or transfers (hard rule 2); the stream checks are then skipped.
  - **stream** spot and futures: opens the private stream, waits up to 15 s for it to come up and
    closes it. The futures listen key is neither kept alive nor deleted.

Error messages from the keychain or the venue are printed with the credential's values cut out, as
in `keys add`.

Permissions per milestone: live keys have "Enable Reading" only until M3, which adds "Enable Spot &
Margin Trading" / "Enable Futures". Every Demo key created so far carried Reading, Spot & Margin &
Stock Trading and Futures (`docs/venues/binance.md`, Keys & permissions). An IP whitelist is
recommended whenever the user has a static IP.

## 10. Persistence

- Database file `~/.local/share/tradedeck/tradedeck.db`, override with `TRADEDECK_DB_PATH` (empty
  counts as unset); `openDb()` creates the directory, sets WAL mode and `foreign_keys = ON` (SQLite
  leaves it off per connection, which would make the cascade below inert) and applies pending
  migrations on open.
- The schema is `packages/db/src/schema.ts`; `bun run db:generate` writes its migrations to
  `packages/db/drizzle/`. They are committed and never hand-edited.
- Decimal columns are `TEXT`.
- M1 tables:
  - `accounts (id TEXT PK, venue, label UNIQUE, environment, credential_kind, created_at)`
  - `fills (account_id → accounts.id ON DELETE CASCADE, instrument_id, venue_trade_id,
    venue_order_id, side, qty, price, fee, fee_asset, realized_pnl NULL, ts,
    PK(account_id, instrument_id, venue_trade_id))`
- M2 adds `order_intents`; M3 adds `accounts.trading_enabled`.
- `insertFills()` is the only write path for `fills`: a fill whose key is already stored is
  skipped, never overwritten (venue trades are immutable). `listFills()` reads one account and
  instrument in ledger order (time, then venue trade id, a shorter id first, so numeric ids sort
  as numbers); `latestFill()` is the last of them, where a sync resumes.
- The own fills ledger exists because Binance keeps futures trade and income history for only 3
  months and has no spot average-cost endpoint. In M1 it holds spot fills only: each spot asset's
  `<asset>USDT` pair (`apps/server/src/ledger.ts`).
  - **Sync:** `fetchFills(pair, latestFill(…))`, inserted in pages of 1000. A snapshot syncs every
    spot holding's pair; a stream fill on a spot USDT pair syncs that pair. Triggers during a
    running sync of the same pair coalesce into one more pass. A failed fetch is logged, keeps the
    stored ledger and waits for the next trigger. A stream fill is never stored directly: it
    would move the resume point past history not yet fetched.
  - **Average cost** (`averageCost()` in core): fills in ledger order; a buy adds its quantity
    minus a fee paid in the base asset, and qty × price plus a fee paid in the quote asset to the
    cost; a sell (plus a base-asset fee) leaves at the current average; a sell beyond the ledger
    quantity empties it; a fee in a third asset (BNB) is left out. The result is rounded half-up
    onto the pair's price grid, and it is `null` ("—") unless the ledger quantity differs from
    the balance total by less than one `qtyRule.step`. It is recomputed after every sync and
    every spot balance change, except while a sync of that pair runs: the sync recomputes when
    it ends, failed or not.
- No credential, listenKey or signature is ever written to the database.

## 11. Testing

Workflow for every issue (`CLAUDE.md`, Workflow):

1. The acceptance criteria are written first as failing tests, at the lowest level that can prove
   them: unit tests for core rules, integration tests with recordings and fake sockets for adapters
   and the server. The code follows.
2. From #12 on, an issue that changes a user-visible flow also adds an end-to-end journey: a
   browser drives the web app and the server against a fake venue, never a live or Demo venue
   (hard rule 9), and the journeys run in CI. Playwright drives Chromium
   (`apps/web/e2e/*.e2e.ts`, `bun run e2e`) against `apps/server/e2e/harness.ts`: the real store,
   sessions and app, Binance adapters replaying the Demo recordings, a local `Bun.serve` venue
   that answers the stream handshakes, ticks prices and can cut and restore an account's private
   streams, and timers scaled to a tenth (`docs/decisions.md`, 2026-12-04). The harness answers
   spot `myTrades` from fixed rows and keeps the fills ledger in a temporary database.
3. Each implementation milestone (M1–M4) ends with a manual smoke run against Binance Demo on the
   owner's machine and Demo account: the owner does the interactive steps (adding the key, acting
   in the Binance UI), and Claude runs the non-interactive checks.

Per package:

- `packages/core`: a test for every exported function; known-value fixtures for rounding (tick,
  step, sigfig, side direction), uPnL and average cost.
- `packages/db`: tests open a fresh database file under the OS temp directory, never the default
  path, and run the real migrations.
- Adapters: injected `fetch` replaying Demo recordings from `packages/<venue>/__recordings__/`:
  no headers (so no `X-MBX-APIKEY`), no `signature` / `timestamp` / `recvWindow`, and
  identifying values such as `apiKey`, `listenKey` and `uid` scrubbed (`docs/venues/binance.md`,
  Recordings). Streams run on an in-memory fake `WebSocket` and a manual clock (injected `now`
  and `timers`), so keepalive, rotation and reconnect timing are tested without waiting; the fake
  answers pings at once, so the clock can jump hours without a heartbeat timeout. One test per
  venue runs the subscription against a local `Bun.serve({ websocket })` server. Recorded Demo
  user-data events (`__recordings__/demo/streams/`) replay through the same fake sockets. The
  recordings guard fails when the scan finds no REST or no stream recording, and on any string
  value holding 64 letters and digits in a row — the shape of a Binance API key, secret or listen
  key — under any field name; it reports only the path, never the value.
- Live smoke runs only against Binance Demo, manually. Development and CI never call live venue
  endpoints.
- `test/workspace.test.ts` enforces the import graph of §2.

## 12. Venue environments

Copied from `docs/venues/binance.md` (sources there). Demo is authoritative for futures testing.

| Environment | Spot REST | Spot WS API | Spot market streams | USDⓈ-M REST | USDⓈ-M streams |
|---|---|---|---|---|---|
| `live` | `https://api.binance.com` | `wss://ws-api.binance.com:443/ws-api/v3` | `wss://stream.binance.com:9443` (raw `/ws`) | `https://fapi.binance.com` | `wss://fstream.binance.com` — private `/private/ws/<listenKey>`, market `/market/ws`, high-frequency `/public` |
| `demo` | `https://demo-api.binance.com` | `wss://demo-ws-api.binance.com/ws-api/v3` | `wss://demo-stream.binance.com` (raw `/ws`; probe 2026-11-03) | `https://demo-fapi.binance.com` | `wss://demo-fstream.binance.com` — private `/private/ws/<listenKey>` (Demo session 2026-10-30), market `/market/ws` (probe 2026-11-03) |
