import type { Decimal } from "decimal.js";
import { parseDecimal } from "./decimal.ts";
import type { PriceRule } from "./domain.ts";

// Internal to core: takes a Decimal, so index.ts does not export it.

/** Rounds `p` onto the rule's price grid with rounding mode `rm`. */
export function toPriceGrid(
	rule: PriceRule,
	p: Decimal,
	rm: Decimal.Rounding,
): Decimal {
	switch (rule.kind) {
		case "tick": {
			const t = parseDecimal("tick", rule.tick);
			if (t.lte(0)) throw new RangeError("tick must be positive");
			// `toNearest` ignores `precision`, so the result is exact.
			return p.toNearest(t, rm);
		}
		case "sigfig": {
			const { sigFigs, maxDecimals } = rule;
			if (!Number.isInteger(sigFigs) || sigFigs < 1) {
				throw new RangeError("sigFigs must be a positive integer");
			}
			if (!Number.isInteger(maxDecimals) || maxDecimals < 0) {
				throw new RangeError("maxDecimals must be a non-negative integer");
			}
			// Hyperliquid: at most `sigFigs` significant figures and `maxDecimals`
			// decimals; integers are always valid. Within one exponent band the
			// valid grid is 10^-dp (`p.e`: 0.123 → -1, 12345.67 → 4), and crossing
			// into the next band only lowers the figures needed. Clamping at 0
			// keeps integer prices valid.
			const dp = Math.max(0, Math.min(maxDecimals, sigFigs - 1 - p.e));
			return p.toDecimalPlaces(dp, rm);
		}
	}
}
