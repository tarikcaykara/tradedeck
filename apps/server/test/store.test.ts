import { describe, expect, test } from "bun:test";
import type { ServerMessage } from "@tradedeck/core";
import { createStore, type Store } from "../src/store.ts";
import {
	BTC_PERP,
	BTC_SPOT,
	balance,
	DEMO,
	ETH_BTC,
	ETH_PERP,
	ETH_SPOT,
	INSTRUMENTS,
	LIVE,
	order,
	position,
	snapshot,
	T0,
} from "./fixtures.ts";

function setup() {
	const store = createStore();
	store.setAccounts([DEMO, LIVE]);
	store.setInstruments("demo", INSTRUMENTS);
	store.setInstruments("live", INSTRUMENTS);
	const sent: ServerMessage[] = [];
	store.subscribe((m) => sent.push(m));
	return { store, sent };
}

/** The demo account's snapshot inside the current state. */
function demo(store: Store) {
	return store.state().snapshots.find((s) => s.accountId === DEMO.id);
}

describe("createStore", () => {
	test("accounts start connecting; a status is emitted only when it changes", () => {
		const t = setup();
		expect(t.store.state().accounts.map((a) => a.status)).toEqual([
			"connecting",
			"connecting",
		]);
		t.store.setStatus(DEMO.id, "live");
		t.store.setStatus(DEMO.id, "live");
		t.store.setStatus(DEMO.id, "resyncing");
		expect(t.sent).toEqual([
			{ type: "account_status", accountId: DEMO.id, status: "live" },
			{ type: "account_status", accountId: DEMO.id, status: "resyncing" },
		]);
	});

	test("a snapshot replaces the account's state and is emitted as the whole state", () => {
		const t = setup();
		t.store.applySnapshot(snapshot());
		t.store.applySnapshot(
			snapshot({
				balances: [balance("USDT", "7")],
				positions: [],
				openOrders: [],
			}),
		);
		expect(demo(t.store)).toEqual({
			accountId: DEMO.id,
			balances: [balance("USDT", "7")],
			positions: [],
			openOrders: [],
			fetchedAt: T0,
		});
		expect(t.sent.at(-1)).toEqual({ type: "snapshot", state: t.store.state() });
	});

	test("state() lists only the instruments the snapshots reference", () => {
		const t = setup();
		t.store.applySnapshot(snapshot());
		// BTC balance → BTCUSDT; the position → BTC perp; the order → ETHBTC.
		expect(
			t.store
				.state()
				.instruments.map((i) => i.instrument.id)
				.sort(),
		).toEqual([BTC_SPOT.id, BTC_PERP.id, ETH_BTC.id].sort());
	});

	test("heldInstruments: positions, open orders and <asset>USDT for spot balances other than USDT", () => {
		const t = setup();
		t.store.applySnapshot(
			snapshot({
				balances: [
					balance("USDT", "100"),
					balance("BTC", "1"),
					balance("DOGE", "5"),
				],
			}),
		);
		// DOGEUSDT is not a known instrument, so it is left out.
		expect(t.store.heldInstruments(DEMO.id).sort()).toEqual(
			[BTC_SPOT.id, BTC_PERP.id, ETH_BTC.id].sort(),
		);
		expect(t.store.heldInstruments(LIVE.id)).toEqual([]);
	});

	describe("deltas", () => {
		test("a position older than the stored one is dropped; a newer one replaces it", () => {
			const t = setup();
			t.store.applySnapshot(
				snapshot({ positions: [position("0.01", T0 + 10)] }),
			);
			t.sent.length = 0;
			t.store.applyPosition(position("0.02", T0 + 5));
			expect(t.sent).toEqual([]);
			t.store.applyPosition(position("0.03", T0 + 20));
			expect(demo(t.store)?.positions).toEqual([position("0.03", T0 + 20)]);
			expect(t.sent).toEqual([
				{ type: "position", position: position("0.03", T0 + 20) },
			]);
		});

		test("a position of size 0 is removed and still emitted", () => {
			const t = setup();
			t.store.applySnapshot(snapshot());
			t.store.applyPosition(position("0.000", T0 + 1));
			expect(demo(t.store)?.positions).toEqual([]);
			expect(t.sent.at(-1)).toEqual({
				type: "position",
				position: position("0.000", T0 + 1),
			});
		});

		test("an order is dropped when older, removed on a terminal status, otherwise replaced", () => {
			const t = setup();
			t.store.applySnapshot(snapshot({ openOrders: [order("new", T0 + 10)] }));
			t.store.applyOrder(order("filled", T0 + 5));
			expect(demo(t.store)?.openOrders).toEqual([order("new", T0 + 10)]);
			t.store.applyOrder(order("partially_filled", T0 + 11));
			expect(demo(t.store)?.openOrders).toEqual([
				order("partially_filled", T0 + 11),
			]);
			for (const status of [
				"filled",
				"canceled",
				"rejected",
				"expired",
			] as const) {
				t.store.applyOrder(order("new", T0 + 12));
				t.store.applyOrder(order(status, T0 + 13));
				expect(demo(t.store)?.openOrders).toEqual([]);
			}
		});

		test("a balance older than the stored one is dropped; a zero balance is removed", () => {
			const t = setup();
			t.store.applySnapshot(
				snapshot({ balances: [balance("BTC", "1", T0 + 10)] }),
			);
			t.sent.length = 0;
			t.store.applyBalance(balance("BTC", "2", T0 + 5));
			expect(t.sent).toEqual([]);
			t.store.applyBalance(balance("BTC", "0", T0 + 20));
			expect(demo(t.store)?.balances).toEqual([]);
			expect(t.sent).toEqual([
				{ type: "balance", balance: balance("BTC", "0", T0 + 20) },
			]);
		});

		test("a removed row keeps its time: an older event cannot bring it back", () => {
			const t = setup();
			t.store.applySnapshot(
				snapshot({
					balances: [balance("BTC", "1", T0 + 10)],
					positions: [position("0.01", T0 + 10)],
					openOrders: [order("new", T0 + 10)],
				}),
			);
			t.store.applyBalance(balance("BTC", "0", T0 + 20));
			t.store.applyPosition(position("0", T0 + 20));
			t.store.applyOrder(order("canceled", T0 + 20));
			t.sent.length = 0;
			t.store.applyBalance(balance("BTC", "1", T0 + 15));
			t.store.applyPosition(position("0.01", T0 + 15));
			t.store.applyOrder(order("new", T0 + 15));
			expect(t.sent).toEqual([]);
			expect(demo(t.store)).toMatchObject({
				balances: [],
				positions: [],
				openOrders: [],
			});
		});

		test("a snapshot is authoritative: it resets the remembered times", () => {
			const t = setup();
			t.store.applySnapshot(
				snapshot({ positions: [position("0.01", T0 + 10)] }),
			);
			t.store.applyPosition(position("0", T0 + 20));
			t.store.applySnapshot(
				snapshot({ positions: [position("0.02", T0 + 5)] }),
			);
			t.store.applyPosition(position("0.03", T0 + 6));
			expect(demo(t.store)?.positions).toEqual([position("0.03", T0 + 6)]);
		});

		test("a delta for an account without a snapshot is dropped", () => {
			const t = setup();
			t.store.applyPosition(position("1"));
			expect(t.sent).toEqual([]);
			expect(t.store.state().snapshots).toEqual([]);
		});

		test("a new position joins the held set", () => {
			const t = setup();
			t.store.applySnapshot(snapshot({ positions: [] }));
			t.store.applyPosition({ ...position("1"), instrumentId: ETH_PERP.id });
			expect(t.store.heldInstruments(DEMO.id)).toContain(ETH_PERP.id);
		});
	});

	describe("average costs", () => {
		const cost = (asset: string, averageCost: string | null) =>
			({
				type: "average_cost",
				accountId: DEMO.id,
				asset,
				averageCost,
			}) as const;

		test("a cost is emitted only when it changes", () => {
			const t = setup();
			t.store.applySnapshot(snapshot());
			t.sent.length = 0;
			t.store.setAverageCost(DEMO.id, "BTC", "80000");
			t.store.setAverageCost(DEMO.id, "BTC", "80000");
			expect(t.sent).toEqual([cost("BTC", "80000")]);
			t.store.setAverageCost(DEMO.id, "BTC", "81000");
			expect(t.sent).toEqual([cost("BTC", "80000"), cost("BTC", "81000")]);
		});

		test("null removes the cost once; removing a missing cost emits nothing", () => {
			const t = setup();
			t.store.applySnapshot(snapshot());
			t.store.setAverageCost(DEMO.id, "BTC", "80000");
			t.sent.length = 0;
			t.store.setAverageCost(DEMO.id, "BTC", null);
			t.store.setAverageCost(DEMO.id, "BTC", null);
			expect(t.sent).toEqual([cost("BTC", null)]);
			expect(t.store.state().averageCosts).toEqual([]);
		});

		test("a cost set before the account's snapshot is dropped", () => {
			const t = setup();
			t.store.setAverageCost(DEMO.id, "BTC", "80000");
			expect(t.sent).toEqual([]);
			t.store.applySnapshot(snapshot());
			expect(t.store.state().averageCosts).toEqual([]);
		});

		test("state() lists the costs of every account with a snapshot", () => {
			const t = setup();
			t.store.applySnapshot(
				snapshot({ balances: [balance("BTC", "0.5"), balance("ETH", "2")] }),
			);
			t.store.setAverageCost(DEMO.id, "BTC", "80000");
			t.store.setAverageCost(DEMO.id, "ETH", "3000.5");
			expect(t.store.state().averageCosts).toEqual([
				{ accountId: DEMO.id, asset: "BTC", averageCost: "80000" },
				{ accountId: DEMO.id, asset: "ETH", averageCost: "3000.5" },
			]);
		});

		test("a resync keeps the cost of a holding that stays and drops one that is gone", () => {
			const t = setup();
			t.store.applySnapshot(
				snapshot({ balances: [balance("BTC", "0.5"), balance("ETH", "2")] }),
			);
			t.store.setAverageCost(DEMO.id, "BTC", "80000");
			t.store.setAverageCost(DEMO.id, "ETH", "3000");
			t.store.applySnapshot(snapshot({ balances: [balance("BTC", "0.6")] }));
			expect(t.store.state().averageCosts).toEqual([
				{ accountId: DEMO.id, asset: "BTC", averageCost: "80000" },
			]);
			expect(t.sent.at(-1)).toEqual({
				type: "snapshot",
				state: t.store.state(),
			});
		});

		test("a zero spot balance drops the cost without a message of its own; a zero derivs balance does not", () => {
			const t = setup();
			const derivs = { ...balance("BTC", "1"), scope: "derivs" } as const;
			t.store.applySnapshot(
				snapshot({ balances: [balance("BTC", "0.5"), derivs] }),
			);
			t.store.setAverageCost(DEMO.id, "BTC", "80000");
			t.sent.length = 0;
			t.store.applyBalance({ ...derivs, total: "0", updatedAt: T0 + 1 });
			expect(t.store.state().averageCosts).toHaveLength(1);
			t.store.applyBalance(balance("BTC", "0", T0 + 2));
			expect(t.store.state().averageCosts).toEqual([]);
			expect(t.sent.map((m) => m.type)).toEqual(["balance", "balance"]);
		});

		test("a stale zero spot balance keeps the cost", () => {
			const t = setup();
			t.store.applySnapshot(
				snapshot({ balances: [balance("BTC", "0.5", T0 + 10)] }),
			);
			t.store.setAverageCost(DEMO.id, "BTC", "80000");
			t.store.applyBalance(balance("BTC", "0", T0 + 5));
			expect(t.store.state().averageCosts).toHaveLength(1);
		});
	});

	test("balance() reads the current snapshot by scope and asset", () => {
		const t = setup();
		expect(t.store.balance(DEMO.id, "spot", "BTC")).toBeNull();
		t.store.applySnapshot(snapshot());
		expect(t.store.balance(DEMO.id, "spot", "BTC")).toEqual(
			balance("BTC", "0.5"),
		);
		expect(t.store.balance(DEMO.id, "derivs", "BTC")).toBeNull();
		t.store.applyBalance(balance("BTC", "0", T0 + 1));
		expect(t.store.balance(DEMO.id, "spot", "BTC")).toBeNull();
	});

	describe("prices", () => {
		test("the latest price per instrument is kept and emitted; an older one is dropped", () => {
			const t = setup();
			const tick = (price: string, ts: number) =>
				({ instrumentId: BTC_PERP.id, price, kind: "mark", ts }) as const;
			t.store.applyPrice("demo", tick("1", T0 + 2));
			t.store.applyPrice("demo", tick("2", T0 + 1));
			t.store.applyPrice("demo", tick("3", T0 + 3));
			expect(t.store.prices()).toEqual([
				{ environment: "demo", ...tick("3", T0 + 3) },
			]);
			expect(t.sent).toEqual([
				{ type: "price", environment: "demo", ...tick("1", T0 + 2) },
				{ type: "price", environment: "demo", ...tick("3", T0 + 3) },
			]);
		});

		test("a live and a Demo price of one instrument id are kept apart", () => {
			const t = setup();
			const tick = (price: string, ts: number) =>
				({ instrumentId: BTC_SPOT.id, price, kind: "last", ts }) as const;
			t.store.applyPrice("live", tick("80000", T0 + 1));
			t.store.applyPrice("demo", tick("79000", T0 + 5));
			// Older than the Demo price, newer than the live one: kept for live.
			t.store.applyPrice("live", tick("80100", T0 + 2));
			// Older than the live price of the same environment: dropped.
			t.store.applyPrice("live", tick("1", T0 + 1));
			expect(t.store.prices()).toEqual([
				{ environment: "live", ...tick("80100", T0 + 2) },
				{ environment: "demo", ...tick("79000", T0 + 5) },
			]);
			expect(t.sent).toEqual([
				{ type: "price", environment: "live", ...tick("80000", T0 + 1) },
				{ type: "price", environment: "demo", ...tick("79000", T0 + 5) },
				{ type: "price", environment: "live", ...tick("80100", T0 + 2) },
			]);
		});

		describe("environments", () => {
			const LIVE_BTC = { ...BTC_SPOT, minNotional: "10" };
			const DEMO_ONLY = ETH_SPOT;
			function envSetup() {
				const store = createStore();
				store.setAccounts([DEMO, LIVE]);
				store.setInstruments("demo", [BTC_SPOT, DEMO_ONLY]);
				store.setInstruments("live", [LIVE_BTC]);
				const snap = (accountId: string) => ({
					...snapshot({
						balances: [balance("BTC", "1"), balance("ETH", "1")].map((b) => ({
							...b,
							accountId,
						})),
						positions: [],
						openOrders: [],
					}),
					accountId,
				});
				store.applySnapshot(snap(DEMO.id));
				store.applySnapshot(snap(LIVE.id));
				return store;
			}

			test("each environment keeps its own listing of an id", () => {
				const store = envSetup();
				expect(store.instrument("live", BTC_SPOT.id)?.minNotional).toBe("10");
				expect(store.instrument("demo", BTC_SPOT.id)?.minNotional).toBe("5");
				expect(store.instrument("live", ETH_SPOT.id)).toBeNull();
			});

			test("heldInstruments follows the account's own environment", () => {
				const store = envSetup();
				expect(store.heldInstruments(DEMO.id).sort()).toEqual(
					[BTC_SPOT.id, ETH_SPOT.id].sort(),
				);
				expect(store.heldInstruments(LIVE.id)).toEqual([BTC_SPOT.id]);
			});

			test("state().instruments lists an id once per environment that references it", () => {
				const listed = envSetup()
					.state()
					.instruments.map((i) => `${i.environment}|${i.instrument.id}`)
					.sort();
				expect(listed).toEqual(
					[
						`demo|${BTC_SPOT.id}`,
						`demo|${ETH_SPOT.id}`,
						`live|${BTC_SPOT.id}`,
					].sort(),
				);
				const live = envSetup()
					.state()
					.instruments.find((i) => i.environment === "live");
				expect(live?.instrument.minNotional).toBe("10");
			});
		});
	});

	test("a fill is emitted, never stored", () => {
		const t = setup();
		const fill = {
			accountId: DEMO.id,
			instrumentId: BTC_PERP.id,
			venueTradeId: "1",
			venueOrderId: "9001",
			side: "buy",
			qty: "0.01",
			price: "80000",
			fee: "0.03",
			feeAsset: "USDT",
			realizedPnl: "0",
			ts: T0,
		} as const;
		t.store.applyFill(fill);
		expect(t.sent).toEqual([{ type: "fill", fill }]);
	});

	test("unsubscribe stops the messages", () => {
		const t = setup();
		const later: ServerMessage[] = [];
		const off = t.store.subscribe((m) => later.push(m));
		off();
		t.store.setStatus(DEMO.id, "live");
		expect(later).toEqual([]);
	});
});
