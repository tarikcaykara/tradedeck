import { describe, expect, test } from "bun:test";
import type { ServerMessage } from "@tradedeck/core";
import { marketKey } from "../src/state/derive.ts";
import { createDeckStore } from "../src/state/store.ts";
import {
	BTC_PERP,
	BTC_SPOT,
	balance,
	HEDGE,
	INSTRUMENTS,
	inEnvironment,
	LIVE,
	ONEWAY,
	order,
	position,
	price,
	snapshot,
	T0,
} from "./fixtures.ts";

function setup() {
	const store = createDeckStore();
	const apply = (m: ServerMessage) => store.getState().apply(m);
	apply({
		type: "snapshot",
		state: {
			accounts: [ONEWAY, HEDGE],
			instruments: inEnvironment("demo", INSTRUMENTS),
			snapshots: [
				snapshot(ONEWAY.id, {
					balances: [balance("BTC", "0.00011988")],
					positions: [position()],
					openOrders: [order()],
				}),
				snapshot(HEDGE.id, {
					balances: [balance("USDT", "10", { accountId: HEDGE.id })],
				}),
			],
			averageCosts: [
				{ accountId: ONEWAY.id, asset: "BTC", averageCost: "80425.63" },
				{ accountId: HEDGE.id, asset: "ETH", averageCost: "3000" },
			],
		},
	});
	return { store, apply, state: () => store.getState() };
}

describe("deck store", () => {
	test("a snapshot sets accounts, data and instruments and keeps prices", () => {
		const store = createDeckStore();
		const p = price(BTC_PERP.id, "80400.1");
		store.getState().apply({ type: "price", ...p });
		store.getState().apply({
			type: "snapshot",
			state: {
				accounts: [ONEWAY],
				instruments: inEnvironment("demo", [BTC_SPOT]),
				snapshots: [
					snapshot(ONEWAY.id, { balances: [balance("BTC", "0.00011988")] }),
				],
				averageCosts: [],
			},
		});
		const s = store.getState();
		expect(s.accounts).toEqual([ONEWAY]);
		expect(s.instruments).toEqual({
			[marketKey("demo", BTC_SPOT.id)]: BTC_SPOT,
		});
		expect(s.data[ONEWAY.id]?.balances).toEqual({
			"spot|BTC": balance("BTC", "0.00011988"),
		});
		expect(s.data[ONEWAY.id]?.fetchedAt).toBe(T0);
		expect(s.prices).toEqual({ [marketKey("demo", BTC_PERP.id)]: p });
	});

	test("a second snapshot drops an account absent from it", () => {
		const { apply, state } = setup();
		apply({
			type: "snapshot",
			state: {
				accounts: [ONEWAY, HEDGE],
				instruments: [],
				snapshots: [snapshot(ONEWAY.id)],
				averageCosts: [],
			},
		});
		expect(Object.keys(state().data)).toEqual([ONEWAY.id]);
		// Instruments accumulate: a later snapshot lists only what it references.
		expect(Object.keys(state().instruments)).toHaveLength(INSTRUMENTS.length);
	});

	test("a zero total, a zero size and a canceled order remove their rows", () => {
		const { apply, state } = setup();
		apply({ type: "balance", balance: balance("BTC", "0.00000000") });
		apply({ type: "position", position: position({ size: "0" }) });
		apply({ type: "order", order: order({ status: "canceled" }) });
		const d = state().data[ONEWAY.id];
		expect(d?.balances).toEqual({});
		expect(d?.positions).toEqual({});
		expect(d?.orders).toEqual({});
	});

	test("deltas upsert by row key", () => {
		const { apply, state } = setup();
		apply({ type: "balance", balance: balance("BTC", "1") });
		apply({ type: "order", order: order({ venueOrderId: "2" }) });
		const d = state().data[ONEWAY.id];
		expect(d?.balances["spot|BTC"]?.total).toBe("1");
		expect(Object.keys(d?.orders ?? {})).toEqual([
			`${BTC_SPOT.id}|1`,
			`${BTC_SPOT.id}|2`,
		]);
	});

	test("a snapshot's average costs land in their own account's data", () => {
		const { state } = setup();
		expect(state().data[ONEWAY.id]?.averageCosts).toEqual({ BTC: "80425.63" });
		expect(state().data[HEDGE.id]?.averageCosts).toEqual({ ETH: "3000" });
	});

	test("average_cost upserts and null removes", () => {
		const { apply, state } = setup();
		apply({
			type: "average_cost",
			accountId: ONEWAY.id,
			asset: "BTC",
			averageCost: "81000",
		});
		expect(state().data[ONEWAY.id]?.averageCosts).toEqual({ BTC: "81000" });
		apply({
			type: "average_cost",
			accountId: ONEWAY.id,
			asset: "BTC",
			averageCost: null,
		});
		expect(state().data[ONEWAY.id]?.averageCosts).toEqual({});
	});

	test("a zero spot balance removes its average cost, a zero derivs balance does not", () => {
		const { apply, state } = setup();
		apply({
			type: "balance",
			balance: balance("BTC", "0", { scope: "derivs" }),
		});
		expect(state().data[ONEWAY.id]?.averageCosts).toEqual({ BTC: "80425.63" });
		apply({ type: "balance", balance: balance("BTC", "0") });
		expect(state().data[ONEWAY.id]?.averageCosts).toEqual({});
		expect(state().data[ONEWAY.id]?.balances).toEqual({});
	});

	test("average_cost for an account without data is ignored", () => {
		const { apply, state } = setup();
		const before = state();
		apply({
			type: "average_cost",
			accountId: "acc-other",
			asset: "BTC",
			averageCost: "1",
		});
		expect(state()).toBe(before);
	});

	test("a delta for an account without data is ignored", () => {
		const { apply, state } = setup();
		const before = state();
		apply({
			type: "balance",
			balance: balance("BTC", "1", { accountId: "acc-other" }),
		});
		expect(state()).toBe(before);
	});

	test("a price older than the stored one is ignored", () => {
		const { apply, state } = setup();
		apply({ type: "price", ...price(BTC_PERP.id, "2", T0 + 10) });
		apply({ type: "price", ...price(BTC_PERP.id, "1", T0 + 5) });
		expect(state().prices[marketKey("demo", BTC_PERP.id)]).toEqual(
			price(BTC_PERP.id, "2", T0 + 10),
		);
	});

	test("a live and a Demo price of one instrument id sit side by side", () => {
		const { apply, state } = setup();
		const live = price(BTC_SPOT.id, "81000", T0, "live");
		const demo = price(BTC_SPOT.id, "80001.5", T0 + 10, "demo");
		apply({ type: "price", ...live });
		apply({ type: "price", ...demo });
		expect(state().prices[marketKey("live", BTC_SPOT.id)]).toEqual(live);
		expect(state().prices[marketKey("demo", BTC_SPOT.id)]).toEqual(demo);
		// A newer Demo tick does not replace the live one.
		apply({ type: "price", ...price(BTC_SPOT.id, "80002", T0 + 20, "demo") });
		expect(state().prices[marketKey("live", BTC_SPOT.id)]).toEqual(live);
	});

	test("a live and a Demo instrument list do not overwrite each other", () => {
		const { apply, state } = setup();
		const liveBtc = { ...BTC_SPOT, symbol: "LIVEBTC" };
		apply({
			type: "snapshot",
			state: {
				accounts: [ONEWAY, LIVE],
				instruments: [
					...inEnvironment("demo", [BTC_SPOT]),
					...inEnvironment("live", [liveBtc]),
				],
				snapshots: [snapshot(ONEWAY.id), snapshot(LIVE.id)],
				averageCosts: [],
			},
		});
		expect(state().instruments[marketKey("demo", BTC_SPOT.id)]).toEqual(
			BTC_SPOT,
		);
		expect(state().instruments[marketKey("live", BTC_SPOT.id)]).toEqual(
			liveBtc,
		);
	});

	test("account_status changes only that account", () => {
		const { apply, state } = setup();
		const hedge = state().accounts?.[1];
		apply({ type: "account_status", accountId: ONEWAY.id, status: "down" });
		expect(state().accounts?.[0]?.status).toBe("down");
		expect(state().accounts?.[1]).toBe(hedge);
	});

	test("account_status before the first snapshot is a no-op", () => {
		const store = createDeckStore();
		const before = store.getState();
		before.apply({
			type: "account_status",
			accountId: ONEWAY.id,
			status: "live",
		});
		expect(store.getState()).toBe(before);
	});

	test("a fill leaves the state object identical", () => {
		const { apply, state } = setup();
		const before = state();
		apply({
			type: "fill",
			fill: {
				accountId: ONEWAY.id,
				instrumentId: BTC_SPOT.id,
				venueTradeId: "t1",
				venueOrderId: "1",
				side: "buy",
				qty: "0.0001",
				price: "50000",
				fee: "0",
				feeAsset: "BTC",
				realizedPnl: null,
				ts: T0,
			},
		});
		expect(state()).toBe(before);
	});

	test("updating one account keeps the other account's data reference", () => {
		const { apply, state } = setup();
		const hedge = state().data[HEDGE.id];
		apply({ type: "balance", balance: balance("BTC", "1") });
		expect(state().data[HEDGE.id]).toBe(hedge);
	});
});
