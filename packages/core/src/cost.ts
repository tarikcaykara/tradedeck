import { Decimal } from "decimal.js";
import { formatDecimal, parseDecimal } from "./decimal.ts";
import type { Fill, Instrument } from "./domain.ts";
import { toPriceGrid } from "./grid.ts";

/** Venue order: by time, then by trade id with a shorter id first, so numeric ids sort as numbers. */
function venueOrder(a: Fill, b: Fill): number {
	if (a.ts !== b.ts) return a.ts - b.ts;
	const byLength = a.venueTradeId.length - b.venueTradeId.length;
	if (byLength !== 0) return byLength;
	return a.venueTradeId < b.venueTradeId
		? -1
		: a.venueTradeId > b.venueTradeId
			? 1
			: 0;
}

/**
 * Weighted-average cost per unit of a spot holding from its own fills
 * (docs/architecture.md §10), rounded half-up onto the instrument's price
 * grid; `null` unless the ledger quantity differs from `total` by less than
 * one `qtyRule.step`.
 * - buy: adds its quantity minus a fee paid in the base asset; adds qty × price,
 *   plus a fee paid in the quote asset, to the cost.
 * - sell: its quantity plus a fee paid in the base asset leaves at the current
 *   average, so the average is unchanged. A sell beyond the ledger quantity
 *   empties the ledger: the excess came from outside it.
 * - a fee paid in any other asset (e.g. BNB) is left out.
 * `fills` are one spot instrument's, in any order. A negative fee is a rebate.
 */
export function averageCost(
	instrument: Pick<Instrument, "base" | "quote" | "priceRule" | "qtyRule">,
	fills: readonly Fill[],
	total: string,
): string | null {
	const step = parseDecimal("step", instrument.qtyRule.step);
	if (step.lte(0)) throw new RangeError("step must be positive");
	const zero = parseDecimal("zero", "0");
	let qty = zero;
	let cost = zero;
	for (const f of [...fills].sort(venueOrder)) {
		const q = parseDecimal("qty", f.qty);
		const fee = parseDecimal("fee", f.fee);
		const baseFee = f.feeAsset === instrument.base ? fee : zero;
		if (f.side === "buy") {
			qty = qty.plus(q).minus(baseFee);
			cost = cost.plus(q.times(parseDecimal("price", f.price)));
			if (f.feeAsset === instrument.quote) cost = cost.plus(fee);
		} else {
			const out = q.plus(baseFee);
			if (out.gte(qty)) {
				qty = zero;
				cost = zero;
			} else {
				cost = cost.times(qty.minus(out)).div(qty);
				qty = qty.minus(out);
			}
		}
	}
	if (qty.lte(0)) return null;
	if (qty.minus(parseDecimal("total", total)).abs().gte(step)) return null;
	return formatDecimal(
		toPriceGrid(instrument.priceRule, cost.div(qty), Decimal.ROUND_HALF_UP),
	);
}
