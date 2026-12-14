import type {
	AccountSnapshot,
	AccountSummary,
	Balance,
	Environment,
	EnvironmentInstrument,
	EnvironmentPrice,
	Instrument,
	Order,
	Position,
} from "@tradedeck/core";

// Dummy values in the shapes of the Demo recordings. Times are venue times in ms.
export const T0 = 1_800_000_000_000;

export const ONEWAY: AccountSummary = {
	id: "acc-oneway",
	label: "demo-oneway",
	venue: "binance",
	environment: "demo",
	status: "live",
};
export const HEDGE: AccountSummary = {
	...ONEWAY,
	id: "acc-hedge",
	label: "demo-hedge",
};
export const LIVE: AccountSummary = {
	...ONEWAY,
	id: "acc-live",
	label: "live-readonly",
	environment: "live",
	status: "down",
};

export function instrument(kind: "spot" | "linear", base: string): Instrument {
	const symbol = `${base}USDT`;
	return {
		id: `binance:${kind}:${symbol}`,
		venue: "binance",
		kind,
		symbol,
		base,
		quote: "USDT",
		settle: kind === "linear" ? "USDT" : null,
		priceRule: { kind: "tick", tick: "0.01" },
		qtyRule: { step: "0.001", marketStep: "0.001", minQty: "0.001" },
		minNotional: "5",
		maxLeverage: kind === "linear" ? 125 : null,
	};
}

export const BTC_SPOT = instrument("spot", "BTC");
export const BTC_PERP = instrument("linear", "BTC");
export const ETH_PERP = instrument("linear", "ETH");
export const INSTRUMENTS = [BTC_SPOT, BTC_PERP, ETH_PERP];

/** Instruments as a snapshot lists them: tagged with their environment. */
export function inEnvironment(
	environment: Environment,
	list: readonly Instrument[],
): EnvironmentInstrument[] {
	return list.map((instrument) => ({ environment, instrument }));
}

export function balance(
	asset: string,
	total: string,
	extra: Partial<Balance> = {},
): Balance {
	return {
		accountId: ONEWAY.id,
		scope: "spot",
		asset,
		free: total,
		locked: "0",
		total,
		updatedAt: T0,
		...extra,
	};
}

/** The one-way BTCUSDT long. */
export function position(extra: Partial<Position> = {}): Position {
	return {
		accountId: ONEWAY.id,
		instrumentId: BTC_PERP.id,
		side: "long",
		positionSide: "both",
		size: "0.0024",
		entryPrice: "80345.2",
		markPrice: "80343.30000000",
		liquidationPrice: null,
		unrealizedPnl: "-0.00456000",
		leverage: 7,
		marginMode: "cross",
		updatedAt: T0,
		...extra,
	};
}

/** The spot limit BUY on BTCUSDT. */
export function order(extra: Partial<Order> = {}): Order {
	return {
		accountId: ONEWAY.id,
		instrumentId: BTC_SPOT.id,
		venueOrderId: "1",
		clientOrderId: "c1",
		side: "buy",
		type: "limit",
		status: "new",
		qty: "0.00010000",
		filledQty: "0.00000000",
		price: "50000.00000000",
		triggerPrice: null,
		reduceOnly: false,
		timeInForce: "gtc",
		positionSide: "both",
		createdAt: T0,
		updatedAt: T0,
		...extra,
	};
}

/** A futures conditional order closing the one-way long. */
export function protective(
	type: Order["type"],
	triggerPrice: string,
	extra: Partial<Order> = {},
): Order {
	return order({
		instrumentId: BTC_PERP.id,
		venueOrderId: `algo-${type}-${triggerPrice}`,
		side: "sell",
		type,
		qty: "0.0024",
		filledQty: "0",
		price: null,
		triggerPrice,
		reduceOnly: true,
		...extra,
	});
}

export function snapshot(
	accountId: string,
	extra: Partial<AccountSnapshot> = {},
): AccountSnapshot {
	return {
		accountId,
		balances: [],
		positions: [],
		openOrders: [],
		fetchedAt: T0,
		...extra,
	};
}

export function price(
	instrumentId: EnvironmentPrice["instrumentId"],
	value: string,
	ts = T0,
	environment: Environment = "demo",
): EnvironmentPrice {
	return {
		environment,
		instrumentId,
		price: value,
		kind: instrumentId.includes(":spot:") ? "last" : "mark",
		ts,
	};
}
