import { afterEach, describe, expect, test } from "bun:test";
import type {
	Balance,
	Fill,
	InstrumentId,
	ServerMessage,
} from "@tradedeck/core";
import { listFills } from "@tradedeck/db";
import { createLedger } from "../src/ledger.ts";
import { createStore } from "../src/store.ts";
import {
	BTC_PERP,
	BTC_SPOT,
	balance,
	DEMO,
	ETH_BTC,
	fill,
	flush,
	INSTRUMENTS,
	LIVE,
	snapshot,
	T0,
	testDb,
} from "./fixtures.ts";

/** One `fetchFills` request the test answers by hand. */
interface Request {
	instrumentId: InstrumentId;
	since: Pick<Fill, "venueTradeId" | "ts"> | null;
	resolve(rows: Fill[]): void;
	reject(error: Error): void;
}

const cleanups: Array<() => void> = [];

afterEach(() => {
	for (const cleanup of cleanups.splice(0)) cleanup();
});

/**
 * A ledger over a real database and a real store holding a snapshot (BTC 0.5,
 * USDT 100 unless `balances` says otherwise).
 */
function setup(
	balances: Balance[] = [balance("USDT", "100"), balance("BTC", "0.5")],
) {
	const database = testDb([DEMO]);
	const store = createStore();
	store.setAccounts([DEMO]);
	store.setInstruments(DEMO.environment, INSTRUMENTS);
	const snap = snapshot({ balances, positions: [], openOrders: [] });
	store.applySnapshot(snap);
	const sent: ServerMessage[] = [];
	store.subscribe((m) => sent.push(m));
	const requests: Request[] = [];
	const logs: string[] = [];
	const ledger = createLedger({
		accountId: DEMO.id,
		venue: DEMO.venue,
		environment: DEMO.environment,
		db: database.db,
		adapter: {
			fetchFills(instrumentId, since) {
				const { promise, resolve, reject } = Promise.withResolvers<Fill[]>();
				requests.push({ instrumentId, since, resolve, reject });
				return promise;
			},
		},
		store,
		say: (line) => logs.push(line),
	});
	cleanups.push(() => {
		ledger.stop();
		database.close();
	});
	return {
		db: database.db,
		store,
		snap,
		sent,
		requests,
		logs,
		ledger,
		stored: () => listFills(database.db, DEMO.id, BTC_SPOT.id),
		/** The `average_cost` messages so far. */
		costs: () =>
			sent.flatMap((m) => (m.type === "average_cost" ? [m.averageCost] : [])),
		/** The request at `index`; fails the test when there is none. */
		request(index: number): Request {
			const r = requests[index];
			if (r === undefined) throw new Error(`no fetchFills request #${index}`);
			return r;
		},
	};
}

const cost = (averageCost: string | null) =>
	({
		type: "average_cost",
		accountId: DEMO.id,
		asset: "BTC",
		averageCost,
	}) as const;

describe("createLedger", () => {
	test("a snapshot syncs each spot asset's USDT pair and publishes the cost of a covered holding", async () => {
		const t = setup();
		t.ledger.onSnapshot(t.snap);
		// USDT has no pair of its own.
		expect(t.requests.map((r) => r.instrumentId)).toEqual([BTC_SPOT.id]);
		expect(t.request(0).since).toBeNull();
		t.request(0).resolve([
			fill("1", "buy", "0.3", "80000", T0),
			fill("2", "buy", "0.2", "80000", T0 + 1),
		]);
		await flush();
		expect(t.stored()).toHaveLength(2);
		expect(t.sent).toEqual([cost("80000")]);
		expect(t.store.state().averageCosts).toEqual([
			{ accountId: DEMO.id, asset: "BTC", averageCost: "80000" },
		]);
	});

	test("a holding the ledger does not cover gets no cost and no message", async () => {
		const t = setup();
		t.ledger.onSnapshot(t.snap);
		t.request(0).resolve([fill("1", "buy", "0.2", "80000")]);
		await flush();
		expect(t.stored()).toHaveLength(1);
		expect(t.sent).toEqual([]);
		expect(t.store.state().averageCosts).toEqual([]);
	});

	test("a snapshot syncs only spot balances whose USDT pair is known", () => {
		const t = setup([
			balance("USDT", "100"),
			balance("BTC", "0.5"),
			balance("DOGE", "5"),
			{ ...balance("ETH", "1"), scope: "derivs" },
		]);
		t.ledger.onSnapshot(t.snap);
		expect(t.requests.map((r) => r.instrumentId)).toEqual([BTC_SPOT.id]);
	});

	test("a live account's ledger does not sync a pair only the Demo environment lists", () => {
		const database = testDb([LIVE]);
		const store = createStore();
		store.setAccounts([LIVE]);
		store.setInstruments("demo", INSTRUMENTS);
		const snap = {
			...snapshot({
				balances: [balance("BTC", "0.5")],
				positions: [],
				openOrders: [],
			}),
			accountId: LIVE.id,
		};
		store.applySnapshot(snap);
		const requests: InstrumentId[] = [];
		const ledger = createLedger({
			accountId: LIVE.id,
			venue: LIVE.venue,
			environment: LIVE.environment,
			db: database.db,
			adapter: {
				fetchFills(instrumentId) {
					requests.push(instrumentId);
					return Promise.resolve([]);
				},
			},
			store,
			say: () => {},
		});
		cleanups.push(() => {
			ledger.stop();
			database.close();
		});
		ledger.onSnapshot(snap);
		ledger.onFill(fill("1", "buy", "0.1", "80000"));
		expect(requests).toEqual([]);
	});

	test("the next sync resumes after the newest stored fill and repeated fills are stored once", async () => {
		const t = setup();
		t.ledger.onSnapshot(t.snap);
		t.request(0).resolve([
			fill("1", "buy", "0.3", "80000", T0),
			fill("2", "buy", "0.2", "80000", T0 + 1),
		]);
		await flush();
		// The balance already holds the trade whose fill is about to arrive.
		const raised = balance("BTC", "0.6", T0 + 2);
		t.store.applyBalance(raised);
		t.ledger.onBalance(raised);
		t.ledger.onFill(fill("3", "buy", "0.1", "90000", T0 + 3));
		expect(t.request(1).since).toMatchObject({ venueTradeId: "2", ts: T0 + 1 });
		t.request(1).resolve([
			fill("2", "buy", "0.2", "80000", T0 + 1),
			fill("3", "buy", "0.1", "90000", T0 + 3),
		]);
		await flush();
		expect(t.stored().map((f) => f.venueTradeId)).toEqual(["1", "2", "3"]);
		// (0.5 × 80000 + 0.1 × 90000) / 0.6, rounded onto the 0.01 tick.
		expect(t.costs()).toEqual(["80000", null, "81666.67"]);
	});

	test("a balance change during the sync its fill started waits for that sync", async () => {
		const t = setup();
		t.ledger.onSnapshot(t.snap);
		t.request(0).resolve([fill("1", "buy", "0.5", "80000", T0)]);
		await flush();
		// Binance sends the trade before the balance it moved.
		t.ledger.onFill(fill("2", "buy", "0.1", "90000", T0 + 1));
		const raised = balance("BTC", "0.6", T0 + 1);
		t.store.applyBalance(raised);
		t.ledger.onBalance(raised);
		expect(t.costs()).toEqual(["80000"]);
		t.request(1).resolve([fill("2", "buy", "0.1", "90000", T0 + 1)]);
		await flush();
		expect(t.costs()).toEqual(["80000", "81666.67"]);
	});

	test("a balance change during a sync that fails is applied when it fails", async () => {
		const t = setup();
		t.ledger.onSnapshot(t.snap);
		t.request(0).resolve([fill("1", "buy", "0.5", "80000", T0)]);
		await flush();
		t.ledger.onFill(fill("2", "buy", "0.2", "90000", T0 + 1));
		const raised = balance("BTC", "0.7", T0 + 1);
		t.store.applyBalance(raised);
		t.ledger.onBalance(raised);
		t.request(1).reject(new Error("down"));
		await flush();
		// The stored ledger (0.5) no longer covers 0.7.
		expect(t.costs()).toEqual(["80000", null]);
	});

	test("only a spot USDT fill triggers a sync", () => {
		const t = setup();
		t.ledger.onFill(fill("1", "buy", "1", "80000", T0, BTC_PERP.id));
		t.ledger.onFill(fill("1", "buy", "1", "0.03", T0, ETH_BTC.id));
		t.ledger.onFill(fill("1", "buy", "1", "1", T0, "binance:spot:DOGEUSDT"));
		expect(t.requests).toEqual([]);
		t.ledger.onFill(fill("1", "buy", "0.5", "80000"));
		expect(t.requests.map((r) => r.instrumentId)).toEqual([BTC_SPOT.id]);
	});

	test("fills that arrive during a sync cause exactly one more sync", async () => {
		const t = setup();
		t.ledger.onFill(fill("1", "buy", "0.5", "80000"));
		t.ledger.onFill(fill("2", "buy", "0.1", "80000", T0 + 1));
		t.ledger.onFill(fill("3", "buy", "0.1", "80000", T0 + 2));
		expect(t.requests).toHaveLength(1);
		t.request(0).resolve([fill("1", "buy", "0.5", "80000")]);
		await flush();
		expect(t.requests).toHaveLength(2);
		expect(t.request(1).since).toMatchObject({ venueTradeId: "1" });
		t.request(1).resolve([]);
		await flush();
		expect(t.requests).toHaveLength(2);
	});

	test("a failed fetch is logged, keeps the stored ledger and is not retried", async () => {
		const t = setup();
		t.ledger.onSnapshot(t.snap);
		t.request(0).resolve([fill("1", "buy", "0.5", "80000")]);
		await flush();
		t.ledger.onFill(fill("2", "buy", "0.1", "80000", T0 + 1));
		t.request(1).reject(new Error("down"));
		await flush();
		expect(t.logs).toEqual(["fills BTCUSDT: down"]);
		expect(t.stored()).toHaveLength(1);
		expect(t.store.state().averageCosts).toEqual([
			{ accountId: DEMO.id, asset: "BTC", averageCost: "80000" },
		]);
		expect(t.requests).toHaveLength(2);
		// The next trigger syncs again.
		t.ledger.onFill(fill("2", "buy", "0.1", "80000", T0 + 1));
		expect(t.requests).toHaveLength(3);
	});

	test("a balance change that breaks coverage removes the cost", async () => {
		const t = setup();
		t.ledger.onSnapshot(t.snap);
		t.request(0).resolve([fill("1", "buy", "0.5", "80000")]);
		await flush();
		const more = balance("BTC", "0.7", T0 + 1);
		t.store.applyBalance(more);
		t.ledger.onBalance(more);
		expect(t.costs()).toEqual(["80000", null]);
		expect(t.sent.at(-1)).toEqual(cost(null));
	});

	test("stop() lets an in-flight sync finish without writing or logging", async () => {
		const t = setup();
		t.ledger.onSnapshot(t.snap);
		t.ledger.onFill(fill("2", "buy", "0.1", "80000"));
		t.ledger.stop();
		t.request(0).resolve([fill("1", "buy", "0.5", "80000")]);
		await flush();
		expect(t.stored()).toEqual([]);
		expect(t.sent).toEqual([]);
		// The coalesced pass does not start either.
		expect(t.requests).toHaveLength(1);
	});

	test("stop() silences a sync that fails afterwards", async () => {
		const t = setup();
		t.ledger.onSnapshot(t.snap);
		t.ledger.stop();
		t.request(0).reject(new Error("down"));
		await flush();
		expect(t.logs).toEqual([]);
	});
});
