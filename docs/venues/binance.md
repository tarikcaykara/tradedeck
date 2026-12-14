# Binance — spot + USDⓈ-M futures

Researched 2026-10-20. Every fact carries a source; `[INFERENCE]` marks a conclusion no doc states
directly. Re-check the **Watch list** and **Unverified** sections before each milestone that
touches this adapter.

Source shorthands: `[SC]` = spot changelog
https://developers.binance.com/en/docs/products/spot/CHANGELOG, `[FC]` = USDⓈ-M changelog
https://developers.binance.com/en/docs/products/derivatives-trading-usds-futures/change-log,
`[SDK]` = official connector https://github.com/binance/binance-connector-js (used as a source of
endpoint paths, weights and doc links only — tradedeck does not depend on it).

## Keys & permissions

- **Key types:** Ed25519 is recommended, HMAC is "deprecated", RSA (2048/4096, PKCS#1 v1.5 only)
  is supported and slower.
  https://developers.binance.com/en/docs/products/spot/faqs/api_key_types,
  https://developers.binance.com/en/docs/products/spot/testnet/general-info
- **Default permission is read-only** ("Enable Reading"); trading and futures are switched on in the
  UI; withdrawals only via the UI.
  https://developers.binance.com/en/docs/products/spot/rest-api,
  https://developers.binance.com/en/docs/products/derivatives-trading-usds-futures/quick-start
- The Futures permission cannot be enabled on a key created before the futures account existed, or
  after Portfolio Margin activation. https://www.binance.com/en/support/faq/detail/360002502072
- **IP restriction** (same FAQ):
  - unrestricted system-generated (HMAC) keys are read-only since 2023-01-30, so trading on HMAC
    needs an IPv4 whitelist;
  - self-generated Ed25519/RSA keys may enable other permissions without an IP restriction;
  - withdrawals always require an IP whitelist.
- **Permission check (verified 2026-10-20):** `GET /sapi/v1/account/apiRestrictions`
  ("Get API Key Permission", USER_DATA, weight 1). Response fields: `ipRestrict`, `createTime`,
  `enableReading`, `enableWithdrawals`, `enableInternalTransfer`, `enableMargin`, `enableFutures`,
  `permitsUniversalTransfer`, `enableVanillaOptions`, `enableFixApiTrade`, `enableFixReadOnly`,
  `enableSpotAndMarginTrading`, `enablePortfolioMarginTrading`.
  https://developers.binance.com/en/docs/catalog/core-trading-wallet/api/rest-api/account#get-api-key-permission
  (fields from `[SDK]` `clients/wallet/src/rest-api/types/get-api-key-permission-response.ts`).
  `CredentialReport` mapping: `docs/architecture.md` §5.
- **Demo has no `/sapi` (verified 2026-10-23):** `GET https://demo-api.binance.com/sapi/v1/account/apiRestrictions`
  answers an nginx `404` HTML page, while `/api/v3/account` on the same host answers Binance JSON
  errors. So the Demo credential check (M1 issue 6) reads `GET /api/v3/account` and
  `GET /fapi/v1/accountConfig` instead:
  - `canRead` = the signed reads succeeded;
  - `canTradeSpot` = spot `canTrade`, `canTradeDerivs` = futures `canTrade`;
  - `canWithdraw` = `false`: Demo's `canWithdraw` is an account flag, not a key permission
    (`docs/decisions.md`, 2026-10-24);
  - `ipRestricted` = `false` (not observable without `/sapi`).

  Recorded 2026-10-24: spot `account` and futures `accountConfig` both answer `canTrade: true`
  and `canWithdraw: true` for a Demo key with Reading, Spot & Margin and Futures enabled.
- **Demo keys seen so far all carry trading permissions (observed 2026-11-01):** two
  self-generated keys, each meant to be Reading-only, came out with Enable Reading, Enable Spot &
  Margin & Stock Trading and Enable Futures checked, like the 2026-10-24 recording key. Their key
  cards offer only Delete, not Edit restrictions. The Demo key form's only other boxes are Enable
  FIX API Trading and Enable FIX API Reading, with no withdrawal or transfer permission, so
  `canWithdraw` cannot describe the key. `[INFERENCE]` Demo grants trading to every key. With no
  Reading-only Demo key, whether Demo's `canTrade` is account-level stays open and does not matter
  so far: the Demo report's trade flags have been `true` every time. Demo funds are virtual, and
  nothing sends an order before M2.
- **Demo accepts self-generated Ed25519 keys (verified 2026-10-24):** demo.binance.com → API
  Management → Self-generated takes the three-line SPKI PEM (`-----BEGIN PUBLIC KEY-----` …
  `-----END PUBLIC KEY-----`) exactly as `bun run record:binance` prints it, and every signed spot
  and futures read then answers `200`. An earlier attempt answered `400 -1022` ("Signature for this
  request is not valid.") on every signed read; the adapter's signatures verify against the
  process's own public key, so `[INFERENCE]` that key was registered from another keypair.
- **A Reading-only live key is enough for M1 (verified 2026-12-14, M1 smoke run):** a
  self-generated Ed25519 key on binance.com with only Enable Reading passed `keys add` (read yes;
  spot trading, futures trading, withdrawals, transfers and IP restriction no). With it, `doctor`
  opened both user-data streams, and the server loaded live instruments (spot
  `exchangeInfo?symbolStatus=TRADING`, futures `exchangeInfo`, the signed `leverageBracket`; no
  `instruments:` error in its log), took the snapshot, read `myTrades` and stayed `live`. A Demo
  key sent to the live host answers `400 -2008` ("Invalid Api-Key ID.").
- **Transfer permissions are refused (decided 2026-11-01, #10):** `keys add` refuses a key with
  `enableInternalTransfer` (master ↔ sub-account) or `permitsUniversalTransfer` like one with
  withdrawals, and a missing flag counts as granted (`canTransfer`, `docs/architecture.md` §5;
  `docs/decisions.md`, 2026-11-01). Whether either can move funds out of the owner's control was
  not researched; the refusal does not depend on it. The Demo key form offers no transfer
  permission, so Demo reports `canTransfer: false`.
- **Key expiry:** unverified — see Unverified.

## Signing

Source: https://github.com/binance/binance-spot-api-docs/blob/master/rest-api.md, "SIGNED Endpoint
Examples for POST /api/v3/order" (verified 2026-10-23). Implemented by the adapter transport
(`docs/architecture.md` §5, Transport).

- **Payload:** the query string concatenated with the request body, with every non-ASCII character
  percent-encoded before signing. tradedeck sends every parameter in the query and no body, so the
  payload is the transmitted query up to `&signature=`. The API key goes in the `X-MBX-APIKEY`
  header.
- **Encodings:** HMAC-SHA256 → hex. Ed25519 → base64, sent percent-encoded as the `signature`
  value (`+` → `%2B`, `/` → `%2F`, `=` → `%3D`).
- **Test vectors:** both HMAC examples of the doc (the ASCII `LTCBTC` request → `c8db5682…6b71`
  and the non-ASCII `１２３４５６` request → `e1353ec6…3ef3`) reproduce byte for byte in
  `packages/adapter/test/rest.test.ts`. The doc's Ed25519 example signature decodes to 256 bytes —
  the size of an RSA-2048 signature; an Ed25519 signature is 64 bytes — and its private key is not
  published, so RFC 8032 §7.1 TEST 2 is the Ed25519 vector instead.
- **Rate-limit responses:** 429 and 418 carry a `Retry-After` header in **seconds**; error bodies
  are `{ "code": <int>, "msg": <string> }` (same doc, "LIMITS" and "Error Codes").

## Environments

| Environment | Spot REST | Spot WS API | Spot market streams | USDⓈ-M REST | USDⓈ-M streams |
|---|---|---|---|---|---|
| `live` | `https://api.binance.com` | `wss://ws-api.binance.com:443/ws-api/v3` | `wss://stream.binance.com:9443` (raw `/ws`) | `https://fapi.binance.com` | `wss://fstream.binance.com` — private `/private/ws/<listenKey>`, market `/market/ws`, high-frequency `/public` |
| `demo` | `https://demo-api.binance.com` | `wss://demo-ws-api.binance.com/ws-api/v3` | `wss://demo-stream.binance.com` (raw `/ws`; probe 2026-11-03) | `https://demo-fapi.binance.com` | `wss://demo-fstream.binance.com` — private `/private/ws/<listenKey>` (Demo session 2026-10-30), market `/market/ws` (probe 2026-11-03) |

- Spot Demo Mode: keys from the Demo Trading section
  (https://demo.binance.com/en/my/settings/api-management); prices and filters mirror live; the
  docs list only `/api` REST hosts.
  https://developers.binance.com/en/docs/products/spot/demo-mode/general-info
- USDⓈ-M: the docs' testnet is now Demo Trading (`demo-fapi` / `demo-fstream`); keys are created
  on demo.binance.com and are "only available via the API".
  https://developers.binance.com/en/docs/products/derivatives-trading-usds-futures/general-info,
  https://www.binance.com/en-TR/support/faq/detail/ab78f9a1b8824cf0a106b4229c76496d
  **Demo is authoritative for futures.**
- Spot testnet (not used by tradedeck, listed for completeness): `https://testnet.binance.vision/api`,
  `wss://ws-api.testnet.binance.vision/ws-api/v3`, `wss://stream.testnet.binance.vision`; keys via
  GitHub login; data reset about monthly; only `/api`.
  https://developers.binance.com/en/docs/products/spot/testnet/general-info
- Live USDⓈ-M private/market split:
  https://developers.binance.com/en/docs/products/derivatives-trading-usds-futures/websocket-market-streams/Important-WebSocket-Change-Notice
- Live spot WS API host:
  https://developers.binance.com/en/docs/products/margin-trading/listen-token-data-stream

## Endpoints

Weights are request weight on the IP limit unless the cell says otherwise; values from the linked
doc via `[SDK]` doc comments, read 2026-10-20. Since 2026-04-02 successful spot order
place/cancel/cancelReplace/amend calls cost weight 0 `[SC]`. Futures order endpoints cost 0 on IP
and count against the 10 s and 1 min order counters `[FC]`.

| Purpose | Method + path | Weight | Milestone | Source |
|---|---|---|---|---|
| Key permissions → `verifyCredential` | `GET /sapi/v1/account/apiRestrictions` | 1 | M1 | https://developers.binance.com/en/docs/catalog/core-trading-wallet/api/rest-api/account#get-api-key-permission |
| Spot server time (signing offset) | `GET /api/v3/time` | 1 | M1 | https://developers.binance.com/en/docs/catalog/core-trading-spot-trading/api/rest-api/general#time |
| Futures server time | `GET /fapi/v1/time` | 1 | M1 | https://developers.binance.com/en/docs/catalog/core-trading-derivatives-trading-usd-s-m-futures/api/rest-api/market-data#check-server-time |
| Spot instruments + filters | `GET /api/v3/exchangeInfo` | 20 | M1 | https://developers.binance.com/en/docs/catalog/core-trading-spot-trading/api/rest-api/general#exchange-info |
| Futures instruments + filters | `GET /fapi/v1/exchangeInfo` | 1 | M1 | https://developers.binance.com/en/docs/catalog/core-trading-derivatives-trading-usd-s-m-futures/api/rest-api/market-data#exchange-information |
| Futures max leverage (bracket 1 `initialLeverage`) | `GET /fapi/v1/leverageBracket` | 1 | M1 | https://developers.binance.com/en/docs/catalog/core-trading-derivatives-trading-usd-s-m-futures/api/rest-api/account#notional-and-leverage-brackets |
| Spot balances (`omitZeroBalances`) | `GET /api/v3/account` | 20 | M1 | https://developers.binance.com/en/docs/catalog/core-trading-spot-trading/api/rest-api/account#get-account |
| Spot open orders | `GET /api/v3/openOrders` | 6 per symbol; 80 without symbol | M1 | https://developers.binance.com/en/docs/catalog/core-trading-spot-trading/api/rest-api/account#get-open-orders |
| Spot trades → fills ledger | `GET /api/v3/myTrades` | 20; 5 with `orderId` | M1 | https://developers.binance.com/en/docs/catalog/core-trading-spot-trading/api/rest-api/account#my-trades |
| Futures account | `GET /fapi/v3/account` | 5 | M1 | https://developers.binance.com/en/docs/catalog/core-trading-derivatives-trading-usd-s-m-futures/api/rest-api/account#account-information-v3 |
| Futures balances | `GET /fapi/v3/balance` | 5 | M1 | https://developers.binance.com/en/docs/catalog/core-trading-derivatives-trading-usd-s-m-futures/api/rest-api/account#futures-account-balance-v3 |
| Futures positions | `GET /fapi/v3/positionRisk` | 5 | M1 | https://developers.binance.com/en/docs/catalog/core-trading-derivatives-trading-usd-s-m-futures/api/rest-api/trade#position-information-v3 |
| Futures per-symbol config (leverage, margin type) | `GET /fapi/v1/symbolConfig` | 5 | M1 | https://developers.binance.com/en/docs/catalog/core-trading-derivatives-trading-usd-s-m-futures/api/rest-api/account#symbol-configuration |
| Futures account config | `GET /fapi/v1/accountConfig` | 5 | M1 | https://developers.binance.com/en/docs/catalog/core-trading-derivatives-trading-usd-s-m-futures/api/rest-api/account#futures-account-configuration |
| Futures position mode (one-way / hedge) | `GET /fapi/v1/positionSide/dual` | 30 | M1 | https://developers.binance.com/en/docs/catalog/core-trading-derivatives-trading-usd-s-m-futures/api/rest-api/account#get-current-position-mode |
| Futures open orders | `GET /fapi/v1/openOrders` | 1 per symbol; 40 without symbol | M1 | https://developers.binance.com/en/docs/catalog/core-trading-derivatives-trading-usd-s-m-futures/api/rest-api/trade#current-all-open-orders |
| Futures open conditional (algo) orders | `GET /fapi/v1/openAlgoOrders` | 1 per symbol; 40 without symbol | M1 | https://developers.binance.com/en/docs/catalog/core-trading-derivatives-trading-usd-s-m-futures/api/rest-api/trade#current-all-algo-open-orders |
| Futures trades (last 3 months) | `GET /fapi/v1/userTrades` | 5 | M1 | https://developers.binance.com/en/docs/catalog/core-trading-derivatives-trading-usd-s-m-futures/api/rest-api/trade#account-trade-list |
| Futures income (last 3 months; `page` removed) | `GET /fapi/v1/income` | 30 | not planned | https://developers.binance.com/en/docs/catalog/core-trading-derivatives-trading-usd-s-m-futures/api/rest-api/account#get-income-history |
| Futures user-data listenKey: start | `POST /fapi/v1/listenKey` | 1 | M1 | https://developers.binance.com/en/docs/catalog/core-trading-derivatives-trading-usd-s-m-futures/api/rest-api/user-data-streams#start-user-data-stream |
| Futures listenKey keepalive | `PUT /fapi/v1/listenKey` | 1 | M1 | https://developers.binance.com/en/docs/catalog/core-trading-derivatives-trading-usd-s-m-futures/api/rest-api/user-data-streams#keepalive-user-data-stream |
| Futures listenKey close | `DELETE /fapi/v1/listenKey` | 1 | not used: `POST` returns the account's one active key, so a `DELETE` would also end every other connection on it; an unkept key lapses after 60 min | https://developers.binance.com/en/docs/catalog/core-trading-derivatives-trading-usd-s-m-futures/api/rest-api/user-data-streams#close-user-data-stream |
| Spot user-data subscription (WS API) | `userDataStream.subscribe.signature` | 2 | M1 | https://developers.binance.com/en/docs/catalog/core-trading-spot-trading/api/ws-api/user-data-stream#user-data-stream-subscribe-signature |
| Spot last price (`subscribePrices`) | stream `<symbol>@miniTicker` (1 s), field `c` | stream; 5 incoming messages/s per connection | M1 | https://github.com/binance/binance-spot-api-docs/blob/master/web-socket-streams.md#individual-symbol-mini-ticker-stream |
| Futures mark price (`subscribePrices`) | stream `<symbol>@markPrice@1s` on `/market`, field `p` | stream | M1 | https://developers.binance.com/en/docs/products/derivatives-trading-usds-futures/websocket-market-streams/Important-WebSocket-Change-Notice |
| Spot place order | `POST /api/v3/order` | 1 | M2 | https://developers.binance.com/en/docs/catalog/core-trading-spot-trading/api/rest-api/trade#new-order |
| Spot cancel order | `DELETE /api/v3/order` | 1 | M2 | https://developers.binance.com/en/docs/catalog/core-trading-spot-trading/api/rest-api/trade#delete-order |
| Spot cancel all on a symbol | `DELETE /api/v3/openOrders` | 1 | M2 | https://developers.binance.com/en/docs/catalog/core-trading-spot-trading/api/rest-api/trade#delete-open-orders |
| Spot query order (`queryOrder`) | `GET /api/v3/order` | 4 | M2 | https://developers.binance.com/en/docs/catalog/core-trading-spot-trading/api/rest-api/account#get-order |
| Spot amend — quantity down only | `PUT /api/v3/order/amend/keepPriority` | 4 | M2 | https://developers.binance.com/en/docs/catalog/core-trading-spot-trading/api/rest-api/trade#order-amend-keep-priority |
| Spot amend — price change | `POST /api/v3/order/cancelReplace` | 1 | M2 | https://developers.binance.com/en/docs/catalog/core-trading-spot-trading/api/rest-api/trade#order-cancel-replace |
| Spot fee rate | `GET /api/v3/account/commission` | 20 | M2 | https://developers.binance.com/en/docs/catalog/core-trading-spot-trading/api/rest-api/account#account-commission |
| Futures place order (LIMIT/MARKET only) | `POST /fapi/v1/order` | 1 on order counters | M2 | https://developers.binance.com/en/docs/catalog/core-trading-derivatives-trading-usd-s-m-futures/api/rest-api/trade#new-order |
| Futures batch place (max 5) | `POST /fapi/v1/batchOrders` | 5 on 10 s order counter | M2 | https://developers.binance.com/en/docs/catalog/core-trading-derivatives-trading-usd-s-m-futures/api/rest-api/trade#place-multiple-orders |
| Futures modify LIMIT order | `PUT /fapi/v1/order` | 1 on 10 s order counter | M2 | https://developers.binance.com/en/docs/catalog/core-trading-derivatives-trading-usd-s-m-futures/api/rest-api/trade#modify-order |
| Futures batch modify (max 5) | `PUT /fapi/v1/batchOrders` | 5 on 10 s order counter | M2 | https://developers.binance.com/en/docs/catalog/core-trading-derivatives-trading-usd-s-m-futures/api/rest-api/trade#modify-multiple-orders |
| Futures cancel order | `DELETE /fapi/v1/order` | 1 | M2 | https://developers.binance.com/en/docs/catalog/core-trading-derivatives-trading-usd-s-m-futures/api/rest-api/trade#cancel-order |
| Futures batch cancel (max 5) | `DELETE /fapi/v1/batchOrders` | 1 | M2 | https://developers.binance.com/en/docs/catalog/core-trading-derivatives-trading-usd-s-m-futures/api/rest-api/trade#cancel-multiple-orders |
| Futures cancel all on a symbol | `DELETE /fapi/v1/allOpenOrders` | 1 | M2 | https://developers.binance.com/en/docs/catalog/core-trading-derivatives-trading-usd-s-m-futures/api/rest-api/trade#cancel-all-open-orders |
| Futures query order (`queryOrder`) | `GET /fapi/v1/order` | 1 | M2 | https://developers.binance.com/en/docs/catalog/core-trading-derivatives-trading-usd-s-m-futures/api/rest-api/trade#query-order |
| Futures TP/SL place (Algo API) | `POST /fapi/v1/algoOrder` | 1 on 10 s order counter | M2 | https://developers.binance.com/en/docs/catalog/core-trading-derivatives-trading-usd-s-m-futures/api/rest-api/trade#new-algo-order |
| Futures TP/SL cancel | `DELETE /fapi/v1/algoOrder` | 1 | M2 | https://developers.binance.com/en/docs/catalog/core-trading-derivatives-trading-usd-s-m-futures/api/rest-api/trade#cancel-algo-order |
| Futures TP/SL query | `GET /fapi/v1/algoOrder` | 1 | M2 | https://developers.binance.com/en/docs/catalog/core-trading-derivatives-trading-usd-s-m-futures/api/rest-api/trade#query-algo-order |
| Futures cancel all TP/SL on a symbol | `DELETE /fapi/v1/algoOpenOrders` | 1 | M2 | https://developers.binance.com/en/docs/catalog/core-trading-derivatives-trading-usd-s-m-futures/api/rest-api/trade#cancel-all-algo-open-orders |
| Futures set leverage | `POST /fapi/v1/leverage` | 1 | M2 | https://developers.binance.com/en/docs/catalog/core-trading-derivatives-trading-usd-s-m-futures/api/rest-api/trade#change-initial-leverage |
| Futures set margin type | `POST /fapi/v1/marginType` | 1 | M2 | https://developers.binance.com/en/docs/catalog/core-trading-derivatives-trading-usd-s-m-futures/api/rest-api/trade#change-margin-type |
| Futures fee rate | `GET /fapi/v1/commissionRate` | 20 | M2 | https://developers.binance.com/en/docs/catalog/core-trading-derivatives-trading-usd-s-m-futures/api/rest-api/account#user-commission-rate |

Futures v3 `account`/`balance`/`positionRisk` return only symbols with a position or open order;
the config fields moved to `symbolConfig`/`accountConfig`. The v2 versions were announced
deprecated on 2024-07-24 with no date `[FC]`.

## Account snapshot

`fetchSnapshot()` (M1 issue 6) makes seven calls in parallel: spot `account?omitZeroBalances=true`
and `openOrders`, futures v3 `balance` and `positionRisk`, `symbolConfig`, `openOrders` and
`openAlgoOrders`. Any failing call fails the snapshot. `GET /fapi/v3/account` and
`positionSide/dual` are recorded for information only: no `AccountSnapshot` field needs them.

- **Spot balances:** `free`, `locked`, `total = free + locked`.
- **Futures balances (v3 `balance`):** `total = balance` (wallet balance, unrealized PnL excluded),
  `free = maxWithdrawAmount`, `locked = max(0, total − free)`. A row whose `balance` and
  `maxWithdrawAmount` are both zero is dropped.
- **Positions:** v3 `positionRisk` joined with `symbolConfig` on the symbol for `leverage` and
  `marginType` (`CROSSED` → `cross`, `ISOLATED` → `isolated`); a position without a
  `symbolConfig` row is a `decode` error. Rows with `positionAmt` 0 are dropped. `side` comes from
  `positionSide` in hedge mode and from the sign of `positionAmt` in one-way mode; `size` is the
  absolute value. `liquidationPrice` ≤ 0 → `null` (the recorded one-way cross long answers `"0"`).
- **Orders:** spot `openOrders`, futures `openOrders` and `openAlgoOrders`, mapped per Order rules
  below.

## Fills

`fetchFills(instrumentId, since)` (M1 issue 12, `packages/binance/src/fills.ts`) reads one
symbol's trade list, oldest first. `since` is the newest fill the caller holds, or `null`.

- **Spot `myTrades`:** pages by `fromId` (trades with id ≥ it, ascending), the list's only exactly
  documented paging; the order of a `startTime`-only query is not documented. The first request
  is `fromId = 0` (or `since`'s trade id + 1), `limit = 1000`; a full page continues from its
  largest id + 1, a shorter page ends. A `since` trade id that is not a safe non-negative integer
  is a `RangeError`.
- **Futures `userTrades`:** history is served for the last 3 months (Watch list, 2026-08-26) and
  a time range may span at most 7 days. It walks 7-day windows from `max(since.ts, now − 89 d)`
  to now (89 days is the shortest 3-month span); a full page in a window continues from its last
  row's `time`, and rows already seen are dropped by `id`. The server does not store futures
  fills in M1.
- **Mapping:** `id` → `venueTradeId`, `orderId` → `venueOrderId`, spot `isBuyer` → `buy`/`sell`,
  futures `side`, `commission` / `commissionAsset` → `fee` / `feeAsset`, `time` → `ts`, futures
  `realizedPnl` (spot `null`). Instrument id `binance:spot:<symbol>` or `binance:linear:<symbol>`;
  any other kind is a `RangeError`.

## Private streams

`subscribe()` (M1 issue 7) opens both streams, snapshots once both are up, and goes `live`
(architecture §6). Code: `packages/binance/src/user-streams.ts` (connections),
`events.ts` (decoding and mapping), `subscribe.ts` (status, buffering, resync, re-reads).

**Spot** — WS API `userDataStream.subscribe.signature` on the spot WS API host (`live`
`wss://ws-api.binance.com:443/ws-api/v3`, `demo` `wss://demo-ws-api.binance.com/ws-api/v3`).
- Works without `session.logon` and with any key type, HMAC included `[SC]`.
- SIGNED params: `apiKey`, `timestamp` (spot server clock) and `signature` over every other
  param sorted by name as `k=v` joined by `&`, **not** percent-encoded, signed over UTF-8; HMAC →
  hex, Ed25519 → base64 sent as is. `recvWindow` is optional (default 5000) and not sent. Both
  doc vectors are reproduced in `packages/binance/test/ws-api.test.ts`.
  https://github.com/binance/binance-spot-api-docs/blob/master/web-socket-api.md
- Answer `status: 200` → the stream is up. Any other answer is an error with the venue code
  (`-1021` also resyncs the spot clock), and the connection is replaced; so is a request with no
  answer within 10 s. Demo answers a malformed request `400` / `-1100` (probed 2026-10-29).
- Events: `executionReport`, `outboundAccountPosition`, `balanceUpdate`, `listStatus`,
  `externalLockUpdate`, `eventStreamTerminated`, `serverShutdown`; `outboundAccountInfo` is
  deprecated. https://developers.binance.com/en/docs/products/spot/user-data-stream, `[SC]`
- Events arrive as `{ subscriptionId, event: { e, … } }`; `serverShutdown` comes without
  `subscriptionId`. `serverShutdown` and `eventStreamTerminated` reconnect. One session may hold
  several subscriptions; `userDataStream.unsubscribe` takes a `subscriptionId` `[SC]`.
- A connection lives 24 h; the server pings every 20 s and drops a client that does not pong
  within 1 min (the Bun client pongs automatically). The adapter replaces it at 23 h.
- Alternatives not chosen: `userDataStream.subscribe` after `session.logon` (Ed25519 only) `[SC]`;
  listen token `POST /sapi/v1/userListenToken` + `userDataStream.subscribe.listenToken`, token valid
  24 h, documented under Margin
  https://developers.binance.com/en/docs/products/margin-trading/listen-token-data-stream.
- Deprecated: REST `POST/PUT/DELETE /api/v3/userDataStream` and WS `userDataStream.start/ping/stop`
  (announced 2025-04-07, no removal date); `/api/v1/userDataStream` retired 2026-03-25 `[SC]`.
  https://github.com/binance/binance-spot-api-docs/blob/master/user-data-stream.md

**USDⓈ-M futures** — REST listenKey, then `<host>/private/ws/<listenKey>`.
- `POST /fapi/v1/listenKey` before every connect: on an account with an active key it returns the
  same key and extends it 60 min. `PUT` every 30 min keeps it; `-1125` ("This listenKey does not
  exist") reconnects with a new `POST`; any other keepalive error is reported and the schedule
  kept. `listenKeyExpired` reconnects. `DELETE` is never sent (Endpoints).
- The key must be 1–256 letters and digits (`ListenKeySchema`) before it enters the URL; anything
  else is a `decode` error and a failed attempt, and no socket opens.
- A connection lives 24 h; the adapter replaces it at 23 h.
- Same-type events on one connection are strictly ordered by `T` and `E`.
  https://developers.binance.com/en/docs/products/derivatives-trading-usds-futures/user-data-streams
- Legacy `wss://fstream.binance.com/ws` and `/stream` were to be decommissioned 2026-04-23; market
  data lives under `/market` and `/public`.
  https://developers.binance.com/en/docs/products/derivatives-trading-usds-futures/websocket-market-streams/Important-WebSocket-Change-Notice
  On Demo the legacy `/ws/<listenKey>` still delivered all 17 private events of the 2026-10-30
  session alongside `/private`; the adapter uses `/private` only.
- Events: `ACCOUNT_UPDATE` (the `a` object carries `S` for funding-fee events since 2026-08-07),
  `ORDER_TRADE_UPDATE` (execution types `NEW`, `CANCELED`, `CALCULATED` for a liquidation,
  `EXPIRED`, `TRADE`, `AMENDMENT`), `TRADE_LITE`, `ACCOUNT_CONFIG_UPDATE`, `MARGIN_CALL`,
  `STRATEGY_UPDATE`, `GRID_UPDATE`, `ALGO_UPDATE`, `listenKeyExpired`.
  `CONDITIONAL_ORDER_TRIGGER_REJECT` is deprecated since 2025-12-15 `[FC]`. Field lists:
  `[SDK]` `clients/derivatives-trading-usds-futures/src/websocket-streams/types/`.

**Mapping** (decimals pass through `venueDecimal`; enums reuse the Order rules maps below):

| Event | Emits |
|---|---|
| spot `executionReport` | Order: `venueOrderId` `i`, `clientOrderId` `C` when non-empty (a cancel's own id) else `c`, `LIMIT_MAKER` → post-only, `price`/`triggerPrice` from `p`/`P` (0 → null), `createdAt` `O`, `updatedAt` `T`. With `x = TRADE` also a Fill: `t`, `l` @ `L`, fee `n` in `N` |
| spot `outboundAccountPosition` | One spot Balance per row; absolute `f`/`l`, `total = f + l`, `updatedAt` the event's `u` (last account update; `E` is only the push time) |
| futures `ORDER_TRADE_UPDATE` | Order from `o`: `reduceOnly = R ‖ cp`, a trailing stop's trigger is `AP`, `updatedAt` `o.T`. `LIQUIDATION` type → `market`. With `x ∈ {TRADE, CALCULATED}` also a Fill: `t`, `l` @ `L`, fee `n` (absent → `"0"`), realized PnL `rp` |
| futures `ALGO_UPDATE` | Order from `o`: `aid`, `caid`, status via the algo-status map, `qty` `q` (`"0"` with `cp`, like the snapshot's `quantity`), `reduceOnly = R ‖ cp`, trigger `tp` (also for a trailing stop: the event has no activation price), `filledQty` `"0"`, `updatedAt` event `T` |
| futures `ACCOUNT_UPDATE` | REST re-read of every symbol in `a.P` (`positionRisk` + `symbolConfig` with `symbol`) and of `/fapi/v3/balance` for the assets in `a.B`; each re-read Balance (a zero one for a missing asset too) has `updatedAt` = the event's `E`, since a row's `updateTime` can be 0 |
| futures `ACCOUNT_CONFIG_UPDATE` with `ac` | Re-read of `ac.s` when a position is held on it |

- **Why re-read:** `ACCOUNT_UPDATE.a.P` carries no mark price, liquidation price or leverage, and
  `a.B` no free/locked split. A re-read costs about 15 weight per burst (5 + 5 + 5) against 2400 a
  minute; reads of one symbol coalesce (one in flight, at most one more queued). A position the
  re-read no longer returns is emitted with size `"0"`, `unrealizedPnl` `"0"` and the event time;
  a named asset missing or all zero in the wallet is emitted as a zero balance.
- **Creation time:** futures events carry none. It comes from the snapshot's open orders, from
  `ORDER_TRADE_UPDATE` with `x = NEW` (`o.T`) or `ALGO_UPDATE` with `X = NEW` (event `T`), else the
  event time.
- **Fee asset:** `N`, or `""` without commission; a non-zero fee without `N` is a decode error.
- **Ignored:** spot `balanceUpdate` and `externalLockUpdate` (deltas; `outboundAccountPosition`
  follows), `listStatus` (its legs arrive as `executionReport`s); futures `TRADE_LITE` (the same
  trade as `ORDER_TRADE_UPDATE`), `MARGIN_CALL`, `STRATEGY_UPDATE`, `GRID_UPDATE`,
  `CONDITIONAL_ORDER_TRIGGER_REJECT`, `ACCOUNT_CONFIG_UPDATE` without `ac`; any type not listed.
- **Decode failures:** a listed event that does not match its schema (e.g. an unknown order
  status) is a `decode` `VenueError` with `method: "WS"` and `path: "<spot|futures> <e>"`, and the
  account re-snapshots without reconnecting.

## Price streams

`subscribePrices` (M1 issue 8), `packages/binance/src/prices.ts`. Prices are public, so no key is
used.

- **Streams:**
  - spot: last price `c` from `<symbol>@miniTicker` (1 s, `24hrMiniTicker`), `kind: "last"`;
  - futures: mark price `p` from `<symbol>@markPrice@1s` (`markPriceUpdate`) under `/market`,
    `kind: "mark"`;
  - `ts` is the event time `E`. The symbol is lowercased in the stream name; non-ASCII characters
    stay as they are.
- **Connections:** one raw `/ws` socket per market per adapter, opened on the first subscription
  and closed with the last. Every `subscribePrices` call shares it.
- **Subscriptions:**
  - On open, the whole current set goes out in one `SUBSCRIBE`.
  - Later changes go out as one `SUBSCRIBE` and one `UNSUBSCRIBE` diff at most once a second.
    Spot allows 5 incoming messages per second per connection, pings and pongs included, and drops
    a connection that sends more.
  - A connection holds at most 1024 streams (documented maximum; what Binance does past it is not
    documented), so a call that would take a market past 1024 throws and changes nothing.
  - A reconnect resubscribes the current set.
  https://github.com/binance/binance-spot-api-docs/blob/master/web-socket-streams.md#websocket-limits
- **Demo, probed 2026-11-03** (public data, no key):
  - `SUBSCRIBE`, `UNSUBSCRIBE` and `LIST_SUBSCRIPTIONS` work on both markets and answer
    `{ "result": …, "id": … }`.
  - A stream for an unknown symbol is accepted without an error and never delivers.
  - Live is not called from development; its paths come from the docs (Environments).
- **Failures:**
  - A frame that is not JSON reconnects, and so does spot `serverShutdown`.
  - A price frame that does not decode is dropped.
  - No 23 h rotation: Binance's 24 h cut is an ordinary reconnect, and prices need no resync.
- **Held set:** which instruments to subscribe is the server's choice (#11): positions, open
  orders, and `<asset>USDT` for every spot balance other than USDT.

## Order rules

- **Spot order types:** `LIMIT`, `MARKET`, `LIMIT_MAKER` (post-only), `STOP_LOSS`,
  `STOP_LOSS_LIMIT`, `TAKE_PROFIT`, `TAKE_PROFIT_LIMIT`; `trailingDelta` and pegged orders
  (`pegPriceType`) are supported (`[SDK]` `clients/spot/src/rest-api/modules/trade-api.ts`).
  OCO is `POST /api/v3/orderList/oco` (the older `/api/v3/order/oco` is deprecated); OTO, OTOCO,
  OPO, OPOCO also exist; cancel with `DELETE /api/v3/orderList` `[SC]`.
- **Spot amend:** `PUT /api/v3/order/amend/keepPriority` only reduces quantity (`0 < newQty <
  qty`). `POST /api/v3/order/cancelReplace` takes `cancelReplaceMode` `STOP_ON_FAILURE` or
  `ALLOW_FAILURE` and returns HTTP 409 on partial success.
  https://developers.binance.com/en/docs/products/spot/rest-api
- **Futures conditional orders moved to the Algo Service effective 2025-12-09** (`[FC]` 2025-11-10
  entry): `STOP`, `STOP_MARKET`, `TAKE_PROFIT`, `TAKE_PROFIT_MARKET`, `TRAILING_STOP_MARKET` go
  through `/fapi/v1/algoOrder`; `POST /fapi/v1/order` and `/batchOrders` reject them with `-4120`
  (`STOP_ORDER_SWITCH_ALGO`). No margin check before trigger; **untriggered algo orders cannot be
  modified**. Algo orders carry `clientAlgoId` and `closePosition`. At most 200 conditional orders
  across all symbols; the `MAX_NUM_ALGO_ORDERS` filter was removed from `exchangeInfo` on
  2025-12-29 `[FC]`.
- **Futures modify:** `PUT /fapi/v1/order`, `LIMIT` only; both `quantity` and `price` (or
  `priceMatch`) are required; `reduceOnly` there only feeds min-notional validation; fewer than
  10000 modifications per order; batch modify max 5 (`[SDK]`
  `clients/derivatives-trading-usds-futures/src/rest-api/modules/trade-api.ts`).
- **Futures flags:** `reduceOnly` cannot be sent in hedge mode; `positionSide` is `BOTH` in one-way
  mode and `LONG`/`SHORT` (required) in hedge mode; `closePosition=true` is valid only with
  `STOP_MARKET`/`TAKE_PROFIT_MARKET`, cannot be combined with `quantity` or `reduceOnly`, and
  closes the whole position on trigger. Batch place/cancel max 5. Leverage maximum is
  symbol-specific: bracket 1's `initialLeverage` (`[FC]` 2026-10-09).
- **No close-all endpoint.** `[INFERENCE]` close each position with a reduce-only `MARKET` order (hedge
  mode: `LONG` + `SELL` / `SHORT` + `BUY`). Orders with `closePosition=true`, one-way
  `reduceOnly=true`, or hedge `LONG`+`SELL` / `SHORT`+`BUY` are exempt from the `-1008` overload
  throttle.
  https://developers.binance.com/en/docs/products/derivatives-trading-usds-futures/general-info
- **Domain type mapping.** Rows marked "recorded" were seen in the Demo recordings of 2026-10-24;
  the rest come from the docs, `[INFERENCE]`:

  | Domain `Order.type` | Spot | USDⓈ-M |
  |---|---|---|
  | `market` | `MARKET` | `MARKET` |
  | `limit` | `LIMIT` (recorded); `LIMIT_MAKER` → `limit` + `post_only` | `LIMIT` |
  | `stop_market` | `STOP_LOSS` | `STOP_MARKET` (algo; recorded in `openOrders`) |
  | `stop_limit` | `STOP_LOSS_LIMIT` | `STOP` (algo) |
  | `take_profit_market` | `TAKE_PROFIT` | `TAKE_PROFIT_MARKET` (recorded in both) |
  | `take_profit_limit` | `TAKE_PROFIT_LIMIT` | `TAKE_PROFIT` (algo) |
  | `trailing_stop_market` | — (`trailingDelta` on stop types) | `TRAILING_STOP_MARKET` (algo) |
- **Where futures TP/SL appear (recorded on Demo 2026-10-24):** a TP/SL attached to an entry order
  in the web UI (`strategyType: "OTOCO"`) is listed by `GET /fapi/v1/openOrders` as
  `TAKE_PROFIT_MARKET` / `STOP_MARKET` with `reduceOnly: true`. A TP added to an open position is
  an algo order in `GET /fapi/v1/openAlgoOrders` (`algoType: "CONDITIONAL"`). The snapshot reads
  both.
- **Time in force:** `GTC` / `IOC` / `FOK` → `gtc` / `ioc` / `fok`; `GTX` and `RPI` →
  `post_only`; `GTD` → `gtd`; `GTE_GTC` → `gtc`. `GTE_GTC` is not in the documented futures enum,
  yet every recorded TP/SL carries it, in `openOrders` and `openAlgoOrders` alike. The order rests
  like GTC and expires when its position closes
  (https://github.com/ViewBlock/binance-api-node/pull/573); `[INFERENCE]` the expiry then arrives
  as status `EXPIRED`, which maps to `expired`.

## Filters

- **Spot** (https://developers.binance.com/en/docs/products/spot/filters): `PRICE_FILTER`
  (`minPrice`, `maxPrice`, `tickSize`); `LOT_SIZE` and `MARKET_LOT_SIZE` (`minQty`, `maxQty`,
  `stepSize`); `NOTIONAL` (`minNotional`, `maxNotional`, `applyMinToMarket`, `applyMaxToMarket`);
  `MIN_NOTIONAL` (`applyToMarket`); `PERCENT_PRICE`, `PERCENT_PRICE_BY_SIDE`; also
  `MAX_NUM_ORDERS`, `MAX_NUM_ALGO_ORDERS`, `MAX_POSITION`, `TRAILING_DELTA`. Since 2026-05-08 the
  percent-price and notional filters use the reference price when one exists `[SC]`.
- **USDⓈ-M**
  (https://developers.binance.com/en/docs/products/derivatives-trading-usds-futures/common-definition):
  `PRICE_FILTER`, `LOT_SIZE`, `MARKET_LOT_SIZE`; `MIN_NOTIONAL` has a single `notional` field and
  uses mark price for market orders; `PERCENT_PRICE` is relative to mark price; `MAX_NUM_ORDERS`.
  The futures lot-size rule is `(qty − minQty) % stepSize`, the spot rule `qty % stepSize`.
- **Mapping to `Instrument`** (implemented in M1 issue 6):
  - `priceRule = { kind: 'tick', tick: PRICE_FILTER.tickSize }`; `qtyRule.step = LOT_SIZE.stepSize`,
    `qtyRule.minQty = LOT_SIZE.minQty`; `minNotional` = spot `NOTIONAL.minNotional` (or the legacy
    `MIN_NOTIONAL.minNotional`), futures `MIN_NOTIONAL.notional`; futures `settle = marginAsset`.
  - `qtyRule.marketStep = MARKET_LOT_SIZE.stepSize` when present and non-zero, else
    `LOT_SIZE.stepSize`. Demo spot `exchangeInfo` on 2026-10-23: 3662 of 3736 symbols report
    `MARKET_LOT_SIZE.stepSize = "0.00000000"` and 74 omit the filter; no non-zero value differs
    from `LOT_SIZE`. Every futures symbol has a non-zero value; one differed (`ARKUSDT`: lot 3,
    market 1).
  - Only `TRADING` symbols: spot asks with `symbolStatus=TRADING` (5.95 MB / 1383 symbols instead
    of 17.8 MB / 3736, most of the rest `BREAK`); futures has no such parameter and is filtered
    client-side (604 of 742 on Demo). A symbol with a zero or missing tick or step, or a missing
    minimum quantity or minimum notional, is dropped (seen once: a `PENDING_TRADING` futures symbol
    with tick `0`). A zero minimum means no minimum, and the symbol is kept.
    Positions and orders on a dropped symbol still map — they need only its `InstrumentId`.
  - Futures `maxLeverage` = bracket 1 `initialLeverage` from `GET /fapi/v1/leverageBracket`
    (signed; all bracket values are JSON numbers).
  - Symbols are not ASCII-only: both markets list e.g. `币安人生USDT`.

## Rate limits & idempotency

- **Futures:** 2400 weight/min per IP; orders 1200/min and 300 per 10 s per UID; the `rateLimits`
  array in `exchangeInfo` is authoritative. WS API and REST share the order limit and the IP
  weight for order endpoints only; a WS handshake costs 5 weight.
  https://developers.binance.com/en/docs/products/derivatives-trading-usds-futures/websocket-api-general-info
- **Spot:** since 2026-04-02 successful order place/cancel/cancelReplace/order-list/amend calls
  have weight 0, and `RAW_REQUESTS` is 300,000 per 5 min `[SC]`. The per-minute `REQUEST_WEIGHT`
  value is read from `/api/v3/exchangeInfo`.
- **Bans:** limits are per IP, not per key; HTTP 418 bans escalate from 2 minutes to 3 days.
- **`recvWindow`:** default 5000 ms; spot maximum 60000; futures docs recommend ≤ 5000. Rule:
  `timestamp < serverTime + 1000 && serverTime − timestamp ≤ recvWindow`. Keep a server-time
  offset from the time endpoints. On a signed REST `-1021` the adapter resyncs the offset and
  resends a `GET` once; any other method is never resent (hard rule 5), only the next signed
  request uses the fresh offset.
- **Idempotency:** `newClientOrderId` on spot and futures; futures pattern
  `^[\.A-Z\:/a-z0-9_-]{1,36}$`, unique among open orders. On an unknown outcome (spot 5xx /
  `-1007`, futures 503 "Unknown error") **never retry blindly** — query by `clientOrderId` or wait
  for the user-data event. https://developers.binance.com/en/docs/products/spot/rest-api,
  https://developers.binance.com/en/docs/products/derivatives-trading-usds-futures/general-info

## Recordings

Adapter tests replay Binance Demo responses from `packages/binance/__recordings__/demo/<scenario>/`
and Demo user-data events from `packages/binance/__recordings__/demo/streams/`.

- **Recorder:** `bun run record:binance` (`apps/cli/src/record/`), owner-run, Demo only.
  - Ed25519 (default): it generates the keypair in memory with `generateEd25519KeyPair()`
    (`apps/cli/src/ed25519.ts`, shared with `keys add`) and prints the public-key PEM unframed,
    ready to paste into Demo "Self-generated". HMAC is the alternative.
  - The API key (and HMAC secret) come from hidden prompts; nothing is written but the recordings.
  - It first asks for one scenario — `oneway`, `hedge` (after the owner switches Demo futures to
    Hedge Mode) or `fills` (after the owner's spot and futures trades) — and replaces only that
    scenario's folder.
  - It sends exactly the adapter's endpoint table (`packages/binance/src/endpoints.ts`). The two
    trade lists cannot be sent bare; `RECORD_PARAMS` (`apps/cli/src/record/recorder.ts`) gives
    them one BTCUSDT page: `myTrades` with `fromId=0&limit=1000` (the adapter's first request
    for an empty ledger) and `userTrades` with `limit=1000` and no time range (Binance answers
    the last 7 days). Endpoints that share a path (`POST` and `PUT /fapi/v1/listenKey`) are told
    apart by method.
- **Stream recorder:** `bun run record:binance-streams` (`apps/cli/src/record/binance-streams.ts`),
  owner-run, Demo only, same credential prompts.
  - It opens the raw spot and futures user-data streams and walks the owner through scripted steps
    on demo.binance.com, one Enter per step; each step's raw events, scrubbed like a REST body, go
    to `streams/user-data.json` (`{ note, steps: [{ name, instruction, events: [{ stream, event }] }] }`).
  - Alongside, the adapter's own `subscribe()` prints every callback (the Demo smoke), and a probe
    on the legacy futures path `/ws/<listenKey>` counts its events.
  - Ctrl+C writes nothing; no listen key, URL or signature is printed or stored.
- **File format:** one `<endpoint>.json` per request:
  `{ request: { host, method, path, params }, status, contentType, body, note? }`. Non-2xx
  answers are kept, e.g. the `/sapi` 404 page as text.
- **Scrubbing:** `signature`, `timestamp` and `recvWindow` are dropped from the params, and no
  header is stored. Values under `apiKey`, `listenKey`, `uid`, `accountAlias` and `tradeGroupId`
  become placeholders of the same JSON type at any depth. `packages/binance/test/recording.test.ts`
  guards every committed file, stream recordings included. It also fails when the scan finds no
  REST or no stream recording, and on any string holding 64 letters and digits in a row (the
  shape of an API key, secret or listen key) under any field name, reporting only its path.
- **Trimming:** `exchangeInfo`, `leverageBracket` and `symbolConfig` keep a fixed set
  (`BTCUSDT`, `ETHUSDT`, `ETHBTC` on spot, `币安人生USDT`) plus:
  - every symbol held or with an order;
  - the first spot symbol without `MARKET_LOT_SIZE` (none among the 1383 spot `TRADING` symbols
    on 2026-10-24);
  - the first non-`TRADING` futures symbol;
  - the first futures symbol whose market step differs from its lot step.

  `note` records the trim.
- **Replay:** `packages/binance/test/support/replay.ts` answers by host, method, path and the
  non-auth params; anything unrecorded is a 404 listed in `misses`.
- **Current set:**
  - `oneway` (2026-10-24): a spot `LIMIT` buy; BTCUSDT cross 7× long with an entry TP/SL;
    ETHUSDT isolated 3× short.
  - `hedge` (2026-10-24): BTCUSDT `LONG` and `SHORT` 0.0018, with an algo TP on the `LONG`.
  - `fills` (2026-12-14): the Demo account's whole BTCUSDT spot history, 6 trades — buys from
    2026-10-24 and 2026-10-30, then twice a 10 USDT `MARKET` buy and a `MARKET` sell of 0.00012
    BTC (spot's 5 USDT minimum: Demo BTC traded near 46,700); base-asset fees on the buys,
    USDT fees on the sells. The ledger quantity equals the recorded balance, 0.00042933 BTC, for
    an average cost of 57422.95. Futures: a `MARKET` long of 0.005 BTCUSDT (the order form
    refused 0.002 for a notional under 180 USDT) closed by a `MARKET` sell, realized PnL
    `-0.00049999`. Replayed by `packages/binance/test/fills.test.ts`.
  - `streams/user-data.json` (2026-10-30, 28 events, Demo key with Reading, Spot & Margin and
    Futures): a spot `LIMIT` buy placed and cancelled twice (step 1 holds the first cycle and the
    second placement), a 10 USDT `MARKET` buy; futures leverage 5×, `MARKET` long 0.002, a
    reduce-only `LIMIT` sell amended and cancelled, a `closePosition` take-profit placed and
    cancelled, a `MARKET` close in two fills. Steps 6-8 regrouped by hand (bodies unchanged);
    network cut skipped. Replayed by `packages/binance/test/recorded-streams.test.ts`.

  Biome skips `__recordings__` (generated venue data).

## Watch list

Dated changes that already shape — or may break — this adapter:

| Date | Change | Source |
|---|---|---|
| 2024-07-24 | Futures v2 `account`/`balance`/`positionRisk` deprecated, no date; use v3 | `[FC]` |
| 2025-04-07 | Spot REST listenKey user-data deprecated; use the WS API | `[SC]` |
| 2025-12-09 | Futures conditional orders moved to the Algo API; `-4120` on `/fapi/v1/order` | `[FC]` |
| 2025-12-15 | `CONDITIONAL_ORDER_TRIGGER_REJECT` deprecated | `[FC]` |
| 2025-12-29 | `MAX_NUM_ALGO_ORDERS` removed from futures `exchangeInfo` | `[FC]` |
| 2026-03-25 | `/api/v1/userDataStream` retired | `[SC]` |
| 2026-04-02 | Successful spot order calls weight 0 | `[SC]` |
| 2026-04-23 | Legacy futures `wss://fstream.binance.com/ws` and `/stream` removal | https://developers.binance.com/en/docs/products/derivatives-trading-usds-futures/websocket-market-streams/Important-WebSocket-Change-Notice |
| 2026-05-08 | Spot percent-price and notional filters use the reference price | `[SC]` |
| 2026-06-30 | COIN-M ↔ UM architecture integration effective | https://developers.binance.com/legacy-docs/derivatives |
| 2026-08-07 | `ACCOUNT_UPDATE.a.S` for funding-fee events | `[FC]` |
| 2026-08-25 | `GET /fapi/v1/allOrders` `symbol` optional | `[FC]` |
| 2026-08-26 | `GET /fapi/v1/userTrades` limited to the last 3 months (was 6) | `[FC]` |
| 2026-09-10 | New income type `SPECIAL_FUNDING_FEE` | `[FC]` |
| 2026-10-09 | Max leverage = bracket 1 `initialLeverage` | `[FC]` |
| 2026-10-16 | `GET /fapi/v1/income` `page` param removed; use `startTime`/`endTime` | `[FC]` |

## Unverified

Carried from research; each item names where it gets settled.

- **Key expiry/deletion:** a Binance blog says a non-whitelisted key inactive for 30 days is
  deleted (https://www.binance.com/en/blog/security/8638066848800196896); a third-party blog says
  90 days; the 2021 validity-period announcement was marked no longer applicable on 2023-10-24
  (https://www.binance.com/en/support/announcement/detail/11e4c2f44e7a47b9b5fc0e479c0b256f).
  `doctor` (M1 issue 13) surfaces a failing credential either way.
- **Demo futures minimum notional:** on 2026-12-14 the demo.binance.com order form refused a
  0.002 BTCUSDT `MARKET` buy (about 93 USDT) with "Order notional cannot be less than 180", while
  Demo's `exchangeInfo` `MIN_NOTIONAL` for BTCUSDT says `50`; 0.005 (about 234 USDT) went through.
  Whether the API enforces 180 or only the form does is settled by M2's first Demo order.
- **`testnet.binancefuture.com`:** still referenced by the futures WS API doc and the SDK README;
  whether it accepts traffic is unknown. Not used — Demo is authoritative.
- **Spot `REQUEST_WEIGHT` per minute:** read from `/api/v3/exchangeInfo` at runtime.
- **Commission endpoint response fields** (spot and futures) — M2.
- **Removal date** of the deprecated spot REST listenKey endpoints — none announced.
