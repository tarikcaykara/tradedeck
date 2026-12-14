# tradedeck

Local-first, open-source multi-exchange trading terminal: monitor spot balances and futures
positions and trade from one screen. Binance first; more CEXes and perp DEXes behind the same
adapter interface.

**Status:** M1 in progress — workspace, tooling, the core domain model, the venue adapter
interface with its signed REST and WebSocket transport, the Binance adapter (instruments,
credential check, account snapshot, private user-data streams with resync, public price streams),
and the CLI (`bun run cli -- keys add|list|remove`, `bun run cli -- doctor`). The server
(`bun run server`) streams every account's state on loopback, and the read-only dashboard shows
each account's positions with their TP/SL orders, its other open orders and its spot holdings
with their average cost, from a local fills ledger, where that ledger covers the holding
(`bun run build`, then `bun run server` and open <http://127.0.0.1:8790>; or `bun run dev` and
open <http://localhost:5173>). Trading is not there yet.

## Safety model

- **Keys stay local.** API keys live only in the local server and CLI processes and the OS
  keychain. They are entered through a CLI hidden prompt — never through the browser — and are
  never written to the database, logs or files.
- **Withdraw- or transfer-enabled keys are refused.** A key whose exchange reports withdrawal or
  transfer permission is rejected when it is added.
- **Demo first.** Trading ships against Binance Demo before any real-money account can place an
  order.
- **Live trading is opt-in per account.** It is enabled only from the CLI, per account, with a
  typed confirmation — never from the UI.
- **Loopback only.** The server binds `127.0.0.1` and rejects requests whose `Host` or `Origin` is
  not local.

## Documentation

- [Architecture](docs/architecture.md) — processes, packages, domain model, adapter interface.
- [Milestones](docs/milestones.md) — M1 read-only monitor → M2 Demo trading → M3 live trading → M4
  Bybit.
- [Decisions](docs/decisions.md) — why things are the way they are.
- Venue notes: [Binance](docs/venues/binance.md), [upcoming venues](docs/venues/upcoming.md).

## License

[MIT](LICENSE)
