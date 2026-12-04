import { describe, expect, test } from "bun:test";
import {
	clock,
	parseInstrumentId,
	qtyText,
	signed,
} from "../src/state/format.ts";

describe("format", () => {
	test("clock prints UTC time of day", () => {
		expect(clock(Date.UTC(2026, 0, 1, 15, 2, 35))).toBe("15:02:35Z");
	});

	test("signed marks the tone and adds + to a positive value only", () => {
		expect(signed("-0.5")).toEqual({ text: "-0.5", tone: "neg" });
		expect(signed("0.05652622")).toEqual({ text: "+0.05652622", tone: "pos" });
		expect(signed("0")).toEqual({ text: "0", tone: null });
		// A venue's "-0.00" is zero, not a loss.
		expect(signed("-0.00")).toEqual({ text: "-0.00", tone: null });
	});

	test("a zero order quantity closes the whole position", () => {
		expect(qtyText("0")).toBe("whole position");
		expect(qtyText("0.0024")).toBe("0.0024");
	});

	test("an instrument symbol may contain ':'", () => {
		expect(parseInstrumentId("binance:linear:xyz:GOLD")).toEqual({
			venue: "binance",
			kind: "linear",
			symbol: "xyz:GOLD",
		});
	});
});
