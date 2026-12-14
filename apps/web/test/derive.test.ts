import { describe, expect, test } from "bun:test";
import type { Balance, PriceUpdate } from "@tradedeck/core";
import {
	futuresUsdt,
	headerTicker,
	holdingValue,
	isStale,
	liveMark,
	marketKey,
	splitOrders,
	spotBalances,
	spotTicker,
	usdtPair,
} from "../src/state/derive.ts";
import type { AccountData } from "../src/state/store.ts";
import {
	BTC_PERP,
	BTC_SPOT,
	balance,
	ETH_PERP,
	HEDGE,
	LIVE,
	ONEWAY,
	order,
	position,
	price,
	protective,
	T0,
} from "./fixtures.ts";

describe("splitOrders", () => {
	test("one-way TP and SL attach to the long; the spot limit stays other", () => {
		const long = position();
		const sl = protective("stop_market", "75000", { createdAt: T0 });
		const tp = protective("take_profit_market", "90000", {
			createdAt: T0 + 1,
		});
		const spot = order();
		const { attached, other } = splitOrders([long], [sl, spot, tp]);
		// TP before SL whatever their creation order.
		expect(attached.get(`${BTC_PERP.id}|both`)).toEqual([tp, sl]);
		expect(other).toEqual([spot]);
	});

	test("a hedge TP attaches to the long row only", () => {
		const long = position({
			accountId: HEDGE.id,
			positionSide: "long",
			size: "0.0018",
		});
		const short = position({
			accountId: HEDGE.id,
			side: "short",
			positionSide: "short",
			size: "0.0018",
		});
		const tp = protective("take_profit_market", "80400.0", {
			accountId: HEDGE.id,
			positionSide: "long",
			qty: "0.0018",
		});
		const { attached, other } = splitOrders([long, short], [tp]);
		expect(attached.get(`${BTC_PERP.id}|long`)).toEqual([tp]);
		expect(attached.get(`${BTC_PERP.id}|short`)).toBeUndefined();
		expect(other).toEqual([]);
	});

	test("a conditional order on the opening side stays other", () => {
		const buyStop = protective("stop_market", "85000", { side: "buy" });
		const { attached, other } = splitOrders([position()], [buyStop]);
		expect(attached.size).toBe(0);
		expect(other).toEqual([buyStop]);
	});

	test("a conditional order without a matching position stays other", () => {
		const sl = protective("stop_market", "75000");
		const { attached, other } = splitOrders([], [sl]);
		expect(attached.size).toBe(0);
		expect(other).toEqual([sl]);
	});

	test("other orders sort by symbol, then creation time", () => {
		const later = order({ venueOrderId: "2", createdAt: T0 + 5 });
		const earlier = order({ venueOrderId: "3", createdAt: T0 + 1 });
		// Earliest of all, but ETHUSDT sorts after BTCUSDT.
		const eth = protective("stop_market", "1", {
			instrumentId: ETH_PERP.id,
			createdAt: T0 - 1,
		});
		const { other } = splitOrders([], [later, eth, earlier]);
		expect(other).toEqual([earlier, later, eth]);
	});
});

describe("isStale", () => {
	test("live with data on an open connection is fresh", () => {
		expect(isStale("open", ONEWAY, true)).toBe(false);
	});
	test("resyncing with data is stale", () => {
		expect(isStale("open", { ...ONEWAY, status: "resyncing" }, true)).toBe(
			true,
		);
	});
	test("down without data has nothing to mark", () => {
		expect(isStale("open", LIVE, false)).toBe(false);
	});
	test("a lost server connection marks live data stale", () => {
		expect(isStale("closed", ONEWAY, true)).toBe(true);
	});
});

describe("liveMark", () => {
	test("a newer mark recomputes the unrealized PnL", () => {
		const p = position();
		expect(liveMark(p, price(BTC_PERP.id, "80400.1", T0 + 1))).toEqual({
			markPrice: "80400.1",
			unrealizedPnl: "0.13176",
		});
	});
	test("an older mark is ignored", () => {
		const p = position();
		expect(liveMark(p, price(BTC_PERP.id, "80400.1", T0 - 1))).toEqual({
			markPrice: p.markPrice,
			unrealizedPnl: p.unrealizedPnl,
		});
	});
	test("a last price is ignored", () => {
		const p = position();
		const last: PriceUpdate = {
			...price(BTC_PERP.id, "80400.1", T0 + 1),
			kind: "last",
		};
		expect(liveMark(p, last)).toEqual({
			markPrice: p.markPrice,
			unrealizedPnl: p.unrealizedPnl,
		});
	});
});

describe("holdings", () => {
	function data(balances: Balance[]): AccountData {
		return {
			balances: Object.fromEntries(
				balances.map((b) => [`${b.scope}|${b.asset}`, b]),
			),
			positions: {},
			orders: {},
			averageCosts: {},
			fetchedAt: T0,
		};
	}

	test("spot balances only, by asset", () => {
		const d = data([
			balance("USDT", "4990.3673408"),
			balance("BTC", "0.00011988"),
			balance("USDC", "5000"),
			balance("USDT", "4999.84383765", { scope: "derivs" }),
		]);
		expect(spotBalances(d).map((b) => b.asset)).toEqual([
			"BTC",
			"USDC",
			"USDT",
		]);
		expect(futuresUsdt(d)).toBe("4999.84383765");
	});

	test("a futures wallet without a USDT row holds 0, not a missing value", () => {
		expect(futuresUsdt(data([balance("USDT", "10")]))).toBe("0");
	});

	test("spotTicker returns only the requested environment's last prices", () => {
		const prices = Object.fromEntries(
			[
				price(BTC_SPOT.id, "81000", T0, "live"),
				price(BTC_SPOT.id, "80001.5", T0, "demo"),
				price(BTC_PERP.id, "80400.1", T0, "demo"),
			].map((p) => [marketKey(p.environment, p.instrumentId), p]),
		);
		expect(spotTicker(prices, "live")).toEqual([
			{ symbol: "BTCUSDT", price: "81000" },
		]);
		expect(spotTicker(prices, "demo")).toEqual([
			{ symbol: "BTCUSDT", price: "80001.5" },
		]);
	});

	test("headerTicker shows live prices when there are any, else Demo's", () => {
		const live = price(BTC_SPOT.id, "81000", T0, "live");
		const demo = price(BTC_SPOT.id, "80001.5", T0, "demo");
		const keyed = (...ps: (typeof live)[]) =>
			Object.fromEntries(
				ps.map((p) => [marketKey(p.environment, p.instrumentId), p]),
			);
		expect(headerTicker(keyed(live, demo))).toEqual({
			environment: "live",
			ticker: [{ symbol: "BTCUSDT", price: "81000" }],
		});
		expect(headerTicker(keyed(demo))).toEqual({
			environment: "demo",
			ticker: [{ symbol: "BTCUSDT", price: "80001.5" }],
		});
		expect(headerTicker({})).toEqual({ environment: "demo", ticker: [] });
	});

	test("a live and a Demo holding of BTC resolve their own environment's price", () => {
		const prices = Object.fromEntries(
			[
				price(BTC_SPOT.id, "81000", T0, "live"),
				price(BTC_SPOT.id, "80000", T0, "demo"),
			].map((p) => [marketKey(p.environment, p.instrumentId), p]),
		);
		const value = (env: "live" | "demo") =>
			holdingValue(
				"BTC",
				"1",
				prices[marketKey(env, usdtPair("binance", "BTC"))],
			);
		expect(value("live")).toBe("81000");
		expect(value("demo")).toBe("80000");
	});

	test("values USDT at its total and other assets at their spot last", () => {
		expect(usdtPair("binance", "BTC")).toBe(BTC_SPOT.id);
		expect(holdingValue("USDT", "4990.3673408", undefined)).toBe(
			"4990.3673408",
		);
		expect(
			holdingValue("BTC", "0.00011988", price(BTC_SPOT.id, "80001.5")),
		).toBe("9.59057982");
		expect(holdingValue("USDC", "5000", undefined)).toBeNull();
	});
});
