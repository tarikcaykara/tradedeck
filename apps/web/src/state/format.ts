/** Display text for values the server sends. Pure; the leaf of `state/`. */
import type {
	InstrumentId,
	InstrumentKind,
	OrderStatus,
	OrderType,
	Venue,
} from "@tradedeck/core";

/** A decimal string without a non-zero digit is zero ("0.000", "-0"). */
export const isZero = (value: string) => !/[1-9]/.test(value);

/** Venue time of day in UTC, e.g. "15:02:35Z". */
export function clock(ms: number): string {
	return `${new Date(ms).toISOString().slice(11, 19)}Z`;
}

export type Tone = "pos" | "neg" | null;

/** A signed amount: "+" and the long colour above zero, the short colour below. */
export function signed(value: string): { text: string; tone: Tone } {
	if (isZero(value)) return { text: value, tone: null };
	if (value.startsWith("-")) return { text: value, tone: "neg" };
	return { text: `+${value}`, tone: "pos" };
}

/** `${venue}:${kind}:${symbol}`; the symbol may itself contain ":". */
export function parseInstrumentId(id: InstrumentId): {
	venue: Venue;
	kind: InstrumentKind;
	symbol: string;
} {
	const [venue, kind, ...symbol] = id.split(":");
	return {
		venue: venue as Venue,
		kind: kind as InstrumentKind,
		symbol: symbol.join(":"),
	};
}

export const KIND_LABEL: Record<InstrumentKind, string> = {
	spot: "Spot",
	linear: "Perp",
	inverse: "Inverse",
};

export const ORDER_TYPE_LABEL: Record<OrderType, string> = {
	market: "Market",
	limit: "Limit",
	stop_market: "Stop market",
	stop_limit: "Stop limit",
	take_profit_market: "Take-profit market",
	take_profit_limit: "Take-profit limit",
	trailing_stop_market: "Trailing stop market",
};

export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
	new: "New",
	partially_filled: "Partially filled",
	triggered: "Triggered",
	filled: "Filled",
	canceled: "Canceled",
	rejected: "Rejected",
	expired: "Expired",
};

/** An order quantity of "0" is a futures order that closes the whole position. */
export function qtyText(qty: string): string {
	return isZero(qty) ? "whole position" : qty;
}
