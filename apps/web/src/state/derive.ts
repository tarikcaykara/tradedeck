/** Views of the deck state the components render. Pure. */
import {
	type AccountSummary,
	type Balance,
	type Environment,
	type EnvironmentPrice,
	type InstrumentId,
	notional,
	type Order,
	type OrderType,
	type Position,
	type PriceUpdate,
	unrealizedPnl,
	type Venue,
} from "@tradedeck/core";
import { parseInstrumentId } from "./format.ts";
import type { AccountData, Connection } from "./store.ts";

/**
 * Whether an account's shown values may be out of date: it is not `live`, or
 * the browser lost the server. An account without data has nothing to mark.
 */
export function isStale(
	connection: Connection,
	account: AccountSummary,
	hasData: boolean,
): boolean {
	return hasData && (connection !== "open" || account.status !== "live");
}

/**
 * The position's mark and unrealized PnL, recomputed from a mark-price tick
 * newer than the position row.
 */
export function liveMark(
	p: Position,
	mark: PriceUpdate | undefined,
): { markPrice: string; unrealizedPnl: string } {
	if (mark === undefined || mark.kind !== "mark" || mark.ts < p.updatedAt) {
		return { markPrice: p.markPrice, unrealizedPnl: p.unrealizedPnl };
	}
	return {
		markPrice: mark.price,
		unrealizedPnl: unrealizedPnl({ ...p, markPrice: mark.price }),
	};
}

export const positionKey = (p: Position) =>
	`${p.instrumentId}|${p.positionSide}`;

/** Order types that wait for a trigger price. */
const CONDITIONAL: Record<OrderType, boolean> = {
	market: false,
	limit: false,
	stop_market: true,
	stop_limit: true,
	take_profit_market: true,
	take_profit_limit: true,
	trailing_stop_market: true,
};

export const protectiveLabel = (type: OrderType) =>
	type.startsWith("take_profit") ? "TP" : "SL";

const bySymbolThenCreated = (a: Order, b: Order) =>
	parseInstrumentId(a.instrumentId).symbol.localeCompare(
		parseInstrumentId(b.instrumentId).symbol,
	) || a.createdAt - b.createdAt;

/**
 * Splits open orders into the TP/SL orders shown on the position they
 * protect (keyed by `positionKey`) and every other order. An order protects
 * a position when it is a conditional derivatives order on the same
 * instrument and position side, on the closing side.
 */
export function splitOrders(
	positions: readonly Position[],
	orders: readonly Order[],
): { attached: Map<string, Order[]>; other: Order[] } {
	const closing = new Map(
		positions.map((p) => [positionKey(p), p.side === "long" ? "sell" : "buy"]),
	);
	const attached = new Map<string, Order[]>();
	const other: Order[] = [];
	for (const o of orders) {
		const key = `${o.instrumentId}|${o.positionSide}`;
		if (
			parseInstrumentId(o.instrumentId).kind !== "spot" &&
			CONDITIONAL[o.type] &&
			closing.get(key) === o.side
		) {
			attached.set(key, [...(attached.get(key) ?? []), o]);
		} else {
			other.push(o);
		}
	}
	const tpFirst = (o: Order) => (protectiveLabel(o.type) === "TP" ? 0 : 1);
	for (const list of attached.values()) {
		list.sort((a, b) => tpFirst(a) - tpFirst(b) || a.createdAt - b.createdAt);
	}
	return { attached, other: other.sort(bySymbolThenCreated) };
}

const SIDE_ORDER: Record<Position["positionSide"], number> = {
	both: 0,
	long: 1,
	short: 2,
};

/** By symbol, then one-way before the long and short legs of hedge mode. */
export function sortedPositions(data: AccountData): Position[] {
	return Object.values(data.positions).sort(
		(a, b) =>
			parseInstrumentId(a.instrumentId).symbol.localeCompare(
				parseInstrumentId(b.instrumentId).symbol,
			) || SIDE_ORDER[a.positionSide] - SIDE_ORDER[b.positionSide],
	);
}

/** Spot balances by asset; the holdings table's rows. */
export function spotBalances(data: AccountData): Balance[] {
	return Object.values(data.balances)
		.filter((b) => b.scope === "spot")
		.sort((a, b) => a.asset.localeCompare(b.asset));
}

/** The spot instrument a holding is valued against. */
export const usdtPair = (venue: Venue, asset: string): InstrumentId =>
	`${venue}:spot:${asset}USDT`;

/**
 * A spot holding in USDT: USDT at its total, any other asset at the spot
 * last price of its USDT pair; `null` without that price.
 */
export function holdingValue(
	asset: string,
	total: string,
	last: PriceUpdate | undefined,
): string | null {
	if (asset === "USDT") return total;
	return last === undefined ? null : notional(total, last.price);
}

/**
 * The futures wallet's USDT total. The store removes a zero balance, so a
 * snapshot without the row holds none: "0".
 */
export function futuresUsdt(data: AccountData): string {
	return data.balances["derivs|USDT"]?.total ?? "0";
}

/**
 * The key of `s.prices` and `s.instruments`: a live and a Demo account share
 * instrument ids, so a market is an environment plus an instrument.
 */
export const marketKey = (
	environment: Environment,
	instrumentId: InstrumentId,
): string => `${environment}|${instrumentId}`;

/** The header ticker: live spot last prices when there are any, else Demo's. */
export function headerTicker(
	prices: Readonly<Record<string, EnvironmentPrice>>,
): {
	environment: Environment;
	ticker: Array<{ symbol: string; price: string }>;
} {
	const live = spotTicker(prices, "live");
	if (live.length > 0) return { environment: "live", ticker: live };
	return { environment: "demo", ticker: spotTicker(prices, "demo") };
}

/** One environment's spot last prices, by symbol. */
export function spotTicker(
	prices: Readonly<Record<string, EnvironmentPrice>>,
	environment: Environment,
): Array<{ symbol: string; price: string }> {
	return Object.values(prices)
		.filter(
			(p) =>
				p.environment === environment &&
				p.kind === "last" &&
				p.instrumentId.includes(":spot:"),
		)
		.map((p) => ({
			symbol: parseInstrumentId(p.instrumentId).symbol,
			price: p.price,
		}))
		.sort((a, b) => a.symbol.localeCompare(b.symbol));
}
