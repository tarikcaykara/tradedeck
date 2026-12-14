/**
 * The server the end-to-end journeys run against (apps/web/playwright.config.ts,
 * docs/architecture.md §11): the real store, sessions and app of
 * `apps/server`, serving the built web app, with Binance adapters on the
 * Demo recordings and a local fake venue in place of Binance, and a fills
 * ledger in a temporary database. Nothing here reaches a venue or the
 * keychain (hard rule 9).
 *
 * The fake venue answers the user streams' handshakes, sends a price tick per
 * subscribed market stream every second and pings every socket. Its control
 * routes cut an account's private streams (`POST /control/cut/<key>`, which
 * also refuses their reconnects and listen keys) and restore them
 * (`POST /control/restore/<key>`). Spot trade lists (`myTrades`) come from
 * `TRADES`, not from a recording.
 */
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { websocket } from "@hono/bun";
import type { Fetch, Timers, WebSocketCtor } from "@tradedeck/adapter";
import { BINANCE_STREAM_URLS, createBinanceAdapter } from "@tradedeck/binance";
import type { Credential } from "@tradedeck/core";
import { type AccountRow, insertAccount, openDb } from "@tradedeck/db";
import type { ServerWebSocket } from "bun";
import {
	loadScenario,
	replay,
} from "../../../packages/binance/test/support/replay.ts";
import { createApp } from "../src/app.ts";
import { startSessions } from "../src/sessions.ts";
import { createStore } from "../src/store.ts";

const APP_PORT = 8791;
const VENUE_PORT = 8792;
const WEB_DIST = join(import.meta.dir, "..", "..", "web", "dist");

if (!existsSync(join(WEB_DIST, "index.html"))) {
	throw new Error("e2e: build apps/web first (bun run build)");
}

const log = (line: string) => console.log(`e2e: ${line}`);

function account(
	id: string,
	label: string,
	environment: AccountRow["environment"],
	createdAt: number,
): AccountRow {
	return {
		id,
		venue: "binance",
		label,
		environment,
		credentialKind: "hmac",
		createdAt,
	};
}

/** The live account has no credential: it stays `down` and builds no adapter. */
const ACCOUNTS: AccountRow[] = [
	account("e2e-live", "live-readonly", "live", 1),
	account("e2e-oneway", "demo-oneway", "demo", 2),
	account("e2e-hedge", "demo-hedge", "demo", 3),
];

/** Each Demo account's recording scenario, also its key on the fake venue. */
const VENUE_KEY: Record<string, string> = {
	"e2e-oneway": "oneway",
	"e2e-hedge": "hedge",
};

const CREDENTIAL: Credential = { kind: "hmac", apiKey: "k", secret: "s" };

/**
 * `myTrades` rows (Binance's shape) per venue key and symbol. The BTC trade
 * covers the recorded 0.00011988 BTC (0.00012 bought, a 0.00000012 BTC fee):
 * average cost 80425.63. The USDC trade covers 999 of the 5000 USDC: "—".
 */
const TRADES: Record<
	string,
	Record<string, ReadonlyArray<{ id: number } & Record<string, unknown>>>
> = {
	oneway: {
		BTCUSDT: [
			{
				symbol: "BTCUSDT",
				id: 1,
				orderId: 1,
				orderListId: -1,
				price: "80345.20000000",
				qty: "0.00012000",
				quoteQty: "9.64142400",
				commission: "0.00000012",
				commissionAsset: "BTC",
				time: 1792865224000,
				isBuyer: true,
				isMaker: false,
				isBestMatch: true,
			},
		],
		USDCUSDT: [
			{
				symbol: "USDCUSDT",
				id: 1,
				orderId: 1,
				orderListId: -1,
				price: "1.00010000",
				qty: "1000.00000000",
				quoteQty: "1000.10000000",
				commission: "1.00000000",
				commissionAsset: "USDC",
				time: 1792865224000,
				isBuyer: true,
				isMaker: false,
				isBestMatch: true,
			},
		],
	},
};

/**
 * Backoff, the subscribe timeout, the heartbeat and the price control
 * interval run at a tenth of their time; the 30-minute keepalive and the
 * 23-hour rotation keep theirs.
 */
const FAST_TIMERS: Timers = {
	setTimeout: (fn, ms) =>
		globalThis.setTimeout(
			fn,
			ms >= 60_000 ? ms : Math.max(1, Math.ceil(ms / 10)),
		),
	clearTimeout: (handle) => globalThis.clearTimeout(handle as Timer),
};

/** Venue keys whose private streams and listen keys are refused. */
const blocked = new Set<string>();

const replays = new Map(
	await Promise.all(
		Object.values(VENUE_KEY).map(
			async (key) => [key, replay(await loadScenario(key))] as const,
		),
	),
);

function venueFetch(key: string): Fetch {
	const recorded = replays.get(key);
	if (recorded === undefined) throw new Error(`e2e: no scenario ${key}`);
	return async (url, init) => {
		const { pathname, searchParams } = new URL(url);
		if (pathname === "/api/v3/myTrades") {
			const rows = TRADES[key]?.[searchParams.get("symbol") ?? ""] ?? [];
			const fromId = Number(searchParams.get("fromId"));
			return Response.json(rows.filter((r) => r.id >= fromId));
		}
		if (pathname !== "/fapi/v1/listenKey") {
			return recorded.fetch(url, init);
		}
		if (blocked.has(key)) return new Response("e2e cut", { status: 503 });
		return init.method === "PUT"
			? Response.json({})
			: Response.json({ listenKey: `lk${key}` });
	};
}

/** Every Binance Demo stream URL, moved onto the fake venue under the key. */
function venueSocket(key: string): WebSocketCtor {
	const urls = BINANCE_STREAM_URLS.demo;
	const routes: ReadonlyArray<readonly [string, string]> = [
		[urls.spotWsApi, "spot-private"],
		[urls.futuresPrivate, "futures-private/"],
		[urls.spotMarket, "spot-market"],
		[urls.futuresMarket, "futures-market"],
	];
	class VenueSocket extends WebSocket {
		constructor(url: string) {
			const route = routes.find(([prefix]) => url.startsWith(prefix));
			if (route === undefined) throw new Error(`e2e: unexpected socket ${url}`);
			const [prefix, stream] = route;
			super(
				`ws://127.0.0.1:${VENUE_PORT}/${key}/${stream}${url.slice(prefix.length)}`,
			);
		}
	}
	return VenueSocket as unknown as WebSocketCtor;
}

interface SocketData {
	key: string;
	stream: string;
	/** Market streams subscribed on this socket. */
	streams: Set<string>;
}

const PRIVATE = new Set(["spot-private", "futures-private"]);
const sockets = new Set<ServerWebSocket<SocketData>>();

/** Two values per symbol, alternating per tick; any other symbol is 1. */
const SPOT_LAST: Record<string, readonly [string, string]> = {
	BTCUSDT: ["80001.5", "80002.5"],
	USDCUSDT: ["1.0001", "1.0002"],
};
const MARK: Record<string, readonly [string, string]> = {
	BTCUSDT: ["80400.1", "80400.2"],
	ETHUSDT: ["2330.5", "2330.6"],
};

const venue = Bun.serve({
	hostname: "127.0.0.1",
	port: VENUE_PORT,
	fetch(req, srv) {
		const path = new URL(req.url).pathname;
		const control = /^\/control\/(cut|restore)\/(\w+)$/.exec(path);
		if (control !== null && req.method === "POST") {
			const [, action, key = ""] = control;
			if (action === "cut") {
				blocked.add(key);
				for (const ws of sockets) {
					if (ws.data.key === key && PRIVATE.has(ws.data.stream)) {
						ws.close(1011, "e2e cut");
					}
				}
			} else {
				blocked.delete(key);
			}
			log(`${action} ${key}`);
			return new Response(null, { status: 204 });
		}
		const [, key = "", stream = ""] = path.split("/");
		if (PRIVATE.has(stream) && blocked.has(key)) {
			return new Response("e2e cut", { status: 503 });
		}
		const data: SocketData = { key, stream, streams: new Set() };
		return srv.upgrade(req, { data })
			? undefined
			: new Response("upgrade required", { status: 426 });
	},
	websocket: {
		data: {} as SocketData,
		open(ws) {
			sockets.add(ws);
		},
		close(ws) {
			sockets.delete(ws);
		},
		message(ws, raw) {
			const frame = JSON.parse(String(raw)) as {
				id?: unknown;
				method?: string;
				params?: string[];
			};
			if (ws.data.stream === "spot-private") {
				if (frame.id !== undefined) {
					ws.send(JSON.stringify({ id: frame.id, status: 200, result: {} }));
				}
				return;
			}
			for (const s of frame.params ?? []) {
				if (frame.method === "SUBSCRIBE") ws.data.streams.add(s);
				if (frame.method === "UNSUBSCRIBE") ws.data.streams.delete(s);
			}
			ws.send(JSON.stringify({ result: null, id: frame.id }));
		},
	},
});

let tick = 0;
setInterval(() => {
	const i = tick++ % 2;
	const E = Date.now();
	for (const ws of sockets) {
		for (const name of ws.data.streams) {
			// `btcusdt@miniTicker` or `btcusdt@markPrice@1s`
			const [symbol = "", kind] = name.split("@");
			const s = symbol.toUpperCase();
			if (kind === "miniTicker") {
				const c = SPOT_LAST[s]?.[i] ?? "1";
				ws.send(JSON.stringify({ e: "24hrMiniTicker", E, s, c }));
			} else if (kind === "markPrice") {
				const p = MARK[s]?.[i] ?? "1";
				ws.send(JSON.stringify({ e: "markPriceUpdate", E, s, p }));
			}
		}
	}
}, 1000);

// The adapters' heartbeat counts a ping as inbound traffic.
setInterval(() => {
	for (const ws of sockets) ws.ping();
}, 500);

const dbDir = mkdtempSync(join(tmpdir(), "tradedeck-e2e-"));
const db = openDb(join(dbDir, "tradedeck.db"));
for (const a of ACCOUNTS) insertAccount(db, a);

const store = createStore();
store.setAccounts(ACCOUNTS);
const sessions = startSessions({
	accounts: ACCOUNTS,
	secrets: {
		get: async (id) => (VENUE_KEY[id] === undefined ? null : CREDENTIAL),
	},
	adapterFor: (a, credential) => {
		const key = VENUE_KEY[a.id];
		if (key === undefined) throw new Error(`e2e: no venue for ${a.id}`);
		return createBinanceAdapter({
			accountId: a.id,
			environment: "demo",
			credential,
			fetch: venueFetch(key),
			WebSocket: venueSocket(key),
			timers: FAST_TIMERS,
		});
	},
	db,
	store,
	log,
});

const app = createApp({ store, port: APP_PORT, log, staticRoot: WEB_DIST });
const server = Bun.serve({
	hostname: "127.0.0.1",
	port: APP_PORT,
	fetch: (req, srv) => app.fetch(req, srv),
	websocket,
});
log(`app on http://127.0.0.1:${APP_PORT}, fake venue on ${VENUE_PORT}`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
	process.on(signal, () => {
		sessions.stop();
		db.$client.close();
		rmSync(dbDir, { recursive: true, force: true });
		void server.stop(true);
		void venue.stop(true);
		process.exit(0);
	});
}
