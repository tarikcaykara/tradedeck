import { describe, expect, test } from "bun:test";
import { averageCost } from "../src/cost.ts";
import type { Fill, Instrument, OrderSide } from "../src/domain.ts";

// Expected values computed independently with Python `decimal` at 82 digits.

type CostInstrument = Pick<
	Instrument,
	"base" | "quote" | "priceRule" | "qtyRule"
>;

const BTCUSDT: CostInstrument = {
	base: "BTC",
	quote: "USDT",
	priceRule: { kind: "tick", tick: "0.01" },
	qtyRule: { step: "0.00001", marketStep: "0.00001", minQty: "0.00001" },
};

const withStep = (step: string): CostInstrument => ({
	...BTCUSDT,
	qtyRule: { step, marketStep: step, minQty: step },
});

function fill(
	side: OrderSide,
	qty: string,
	price: string,
	fee = "0",
	feeAsset = "USDT",
	ts = 1,
	venueTradeId = String(ts),
): Fill {
	return {
		accountId: "acc-1",
		instrumentId: "binance:spot:BTCUSDT",
		venueTradeId,
		venueOrderId: "1",
		side,
		qty,
		price,
		fee,
		feeAsset,
		realizedPnl: null,
		ts,
	};
}

const FEE_IN_BASE = [
	fill("buy", "0.00012000", "80345.20000000", "0.00000012", "BTC"),
];

const FEES_IN_QUOTE = [
	fill("buy", "0.001", "80000", "0.08", "USDT", 1),
	fill("buy", "0.002", "83000", "0.166", "USDT", 2),
];

const PARTIAL_SELL = [
	...FEES_IN_QUOTE,
	fill("sell", "0.001", "90000", "0.09", "USDT", 3),
];

describe("averageCost", () => {
	test("a fee in the base asset reduces the quantity", () => {
		expect(averageCost(BTCUSDT, FEE_IN_BASE, "0.00011988")).toBe("80425.63");
	});

	test("fees in the quote asset add to the cost", () => {
		expect(averageCost(BTCUSDT, FEES_IN_QUOTE, "0.003")).toBe("82082");
	});

	test("a partial sell keeps the average", () => {
		expect(averageCost(BTCUSDT, PARTIAL_SELL, "0.002")).toBe("82082");
	});

	test("selling out resets the average; the rebuy starts a new one", () => {
		const fills = [
			fill("buy", "0.001", "80000", "0", "USDT", 1),
			fill("sell", "0.001", "85000", "0.085", "USDT", 2),
			fill("buy", "0.001", "90000", "0.000001", "BTC", 3),
		];
		expect(averageCost(BTCUSDT, fills, "0.000999")).toBe("90090.09");
	});

	test("a sell beyond the ledger quantity empties the ledger", () => {
		const fills = [
			fill("sell", "0.5", "70000", "35", "USDT", 1),
			fill("buy", "0.001", "80000", "0", "USDT", 2),
		];
		expect(averageCost(BTCUSDT, fills, "0.001")).toBe("80000");
	});

	test("a fee in a third asset is left out", () => {
		const fills = [fill("buy", "0.001", "80000", "0.0001", "BNB")];
		expect(averageCost(BTCUSDT, fills, "0.001")).toBe("80000");
	});

	test("a negative fee is a rebate", () => {
		const fills = [fill("buy", "0.001", "80000", "-0.008", "USDT")];
		expect(averageCost(BTCUSDT, fills, "0.001")).toBe("79992");
	});

	test("a base fee on a sell leaves at the average too", () => {
		const fills = [
			fill("buy", "0.002", "80000", "0", "USDT", 1),
			fill("sell", "0.001", "90000", "0.000001", "BTC", 2),
		];
		expect(averageCost(BTCUSDT, fills, "0.000999")).toBe("80000");
	});

	test("rounds half-up onto the grid, not half-even", () => {
		const fills = [
			fill("buy", "1", "100.00", "0", "USDT", 1),
			fill("buy", "1", "100.01", "0", "USDT", 2),
		];
		expect(averageCost(withStep("0.001"), fills, "2")).toBe("100.01");
	});

	test("on a time tie, the shorter trade id comes first", () => {
		// Lexicographic order would sell "10" before buying "9": the ledger
		// would then hold 0.002 against 0.001 and return null.
		const fills = [
			fill("sell", "0.001", "90000", "0", "USDT", 5, "10"),
			fill("buy", "0.002", "80000", "0", "USDT", 5, "9"),
		];
		expect(averageCost(BTCUSDT, fills, "0.001")).toBe("80000");
	});

	test("fills in any order are replayed in venue order", () => {
		expect(averageCost(BTCUSDT, [...PARTIAL_SELL].reverse(), "0.002")).toBe(
			"82082",
		);
	});

	test.each([["0.00012987"], ["0.00010989"]])(
		"ledger 0.00011988 vs total %s: under one step is covered",
		(total) => {
			expect(averageCost(BTCUSDT, FEE_IN_BASE, total)).toBe("80425.63");
		},
	);

	test.each([["0.00012988"], ["0.00010988"]])(
		"ledger 0.00011988 vs total %s: exactly one step is not covered",
		(total) => {
			expect(averageCost(BTCUSDT, FEE_IN_BASE, total)).toBeNull();
		},
	);

	test("an empty ledger covers nothing", () => {
		expect(averageCost(BTCUSDT, [], "0.5")).toBeNull();
	});

	test("rounds onto a sigfig grid", () => {
		const instrument: CostInstrument = {
			...withStep("1"),
			priceRule: { kind: "sigfig", sigFigs: 5, maxDecimals: 6 },
		};
		const fills = [fill("buy", "3", "1.23456")];
		expect(averageCost(instrument, fills, "3")).toBe("1.2346");
	});

	test("rejects a non-positive step", () => {
		expect(() => averageCost(withStep("0"), FEE_IN_BASE, "1")).toThrow(
			new RangeError("step must be positive"),
		);
	});
});
