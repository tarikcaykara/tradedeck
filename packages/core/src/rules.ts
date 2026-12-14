import { Decimal } from "decimal.js";
import { formatDecimal, parseDecimal } from "./decimal.ts";
import type { OrderSide, PriceRule, QtyRule } from "./domain.ts";
import { toPriceGrid } from "./grid.ts";

/**
 * Rounds a positive price onto the instrument's price grid: buy rounds down,
 * sell rounds up, so the user never pays more or receives less than typed.
 * Throws if a buy price below the first grid step would round to zero.
 */
export function roundPrice(
	rule: PriceRule,
	price: string,
	side: OrderSide,
): string {
	const p = parseDecimal("price", price);
	if (p.lte(0)) throw new RangeError("price must be positive");
	const rm = side === "buy" ? Decimal.ROUND_FLOOR : Decimal.ROUND_CEIL;
	const rounded = toPriceGrid(rule, p, rm);
	if (rounded.isZero()) throw new RangeError("price rounds to zero");
	return formatDecimal(rounded);
}

/** Rounds a quantity DOWN to the rule's `step`; never up. */
export function roundQty(rule: QtyRule, qty: string): string {
	const q = parseDecimal("qty", qty);
	if (q.lt(0)) throw new RangeError("qty must not be negative");
	const s = parseDecimal("step", rule.step);
	if (s.lte(0)) throw new RangeError("step must be positive");
	return formatDecimal(q.toNearest(s, Decimal.ROUND_DOWN));
}

/** `qty × price`, unrounded and exact (decimal.ts bounds the inputs). */
export function notional(qty: string, price: string): string {
	return formatDecimal(
		parseDecimal("qty", qty).times(parseDecimal("price", price)),
	);
}
