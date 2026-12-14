import type { Fill, InstrumentId } from "@tradedeck/core";
import { z } from "zod";
import { venueDecimal } from "./decimal.ts";
import { ENDPOINTS } from "./endpoints.ts";
import type { BinanceHttp } from "./http.ts";
import { side, timestamp } from "./orders.ts";

// docs/venues/binance.md, Fills. Loose objects: only the fields the mapping
// reads are checked.

/** The most rows either trade list returns per request. */
const PAGE = 1000;
const DAY = 86_400_000;
/** userTrades: at most 7 days between `startTime` and `endTime`. */
const WINDOW = 7 * DAY;
/** userTrades serves the last 3 months; 89 days is the shortest such span. */
const HISTORY = 89 * DAY;

export const SpotTrades = z.array(
	z.object({
		symbol: z.string().min(1),
		id: z.number().int().nonnegative(),
		orderId: z.number().int().nonnegative(),
		price: venueDecimal,
		qty: venueDecimal,
		commission: venueDecimal,
		commissionAsset: z.string(),
		time: timestamp,
		isBuyer: z.boolean(),
	}),
);

export const FuturesTrades = z.array(
	z.object({
		symbol: z.string().min(1),
		id: z.number().int().nonnegative(),
		orderId: z.number().int().nonnegative(),
		side,
		price: venueDecimal,
		qty: venueDecimal,
		commission: venueDecimal,
		commissionAsset: z.string(),
		realizedPnl: venueDecimal,
		time: timestamp,
	}),
);

export function spotTradeFill(
	accountId: string,
	t: z.infer<typeof SpotTrades>[number],
): Fill {
	return {
		accountId,
		instrumentId: `binance:spot:${t.symbol}`,
		venueTradeId: String(t.id),
		venueOrderId: String(t.orderId),
		side: t.isBuyer ? "buy" : "sell",
		qty: t.qty,
		price: t.price,
		fee: t.commission,
		feeAsset: t.commissionAsset,
		realizedPnl: null,
		ts: t.time,
	};
}

export function futuresTradeFill(
	accountId: string,
	t: z.infer<typeof FuturesTrades>[number],
): Fill {
	return {
		accountId,
		instrumentId: `binance:linear:${t.symbol}`,
		venueTradeId: String(t.id),
		venueOrderId: String(t.orderId),
		side: t.side,
		qty: t.qty,
		price: t.price,
		fee: t.commission,
		feeAsset: t.commissionAsset,
		realizedPnl: t.realizedPnl,
		ts: t.time,
	};
}

/**
 * Spot pages by trade id: `fromId` returns trades with id ≥ it, ascending,
 * the only exactly documented paging of `myTrades`.
 */
async function spotFills(
	http: BinanceHttp,
	accountId: string,
	symbol: string,
	since: Pick<Fill, "venueTradeId"> | null,
): Promise<Fill[]> {
	let fromId = 0;
	if (since !== null) {
		const id = since.venueTradeId;
		const n = Number(id);
		if (!/^\d+$/.test(id) || !Number.isSafeInteger(n)) {
			throw new RangeError(`binance: "${id.slice(0, 40)}" is not a trade id`);
		}
		fromId = n + 1;
	}
	const out: Fill[] = [];
	for (;;) {
		const page = await http.request(ENDPOINTS.spotTrades, SpotTrades, {
			symbol,
			fromId,
			limit: PAGE,
		});
		let last = fromId - 1;
		for (const row of page) {
			out.push(spotTradeFill(accountId, row));
			if (row.id > last) last = row.id;
		}
		if (page.length < PAGE) return out;
		fromId = last + 1;
	}
}

/**
 * Futures pages by time in 7-day windows over the served history. A full
 * page continues from its last row's time; rows at that time come again and
 * are dropped by id.
 */
async function futuresFills(
	http: BinanceHttp,
	accountId: string,
	symbol: string,
	since: Pick<Fill, "ts"> | null,
	now: () => number,
): Promise<Fill[]> {
	const end = now();
	const seen = new Set<number>();
	const out: Fill[] = [];
	for (
		let start = Math.max(since?.ts ?? 0, end - HISTORY);
		start <= end;
		start += WINDOW
	) {
		const windowEnd = Math.min(start + WINDOW - 1, end);
		let from = start;
		while (from <= windowEnd) {
			const page = await http.request(ENDPOINTS.futuresTrades, FuturesTrades, {
				symbol,
				startTime: from,
				endTime: windowEnd,
				limit: PAGE,
			});
			let added = 0;
			for (const row of page) {
				if (seen.has(row.id)) continue;
				seen.add(row.id);
				out.push(futuresTradeFill(accountId, row));
				added++;
			}
			const lastTime = page.at(-1)?.time;
			if (page.length < PAGE || lastTime === undefined) break;
			from = added === 0 ? lastTime + 1 : lastTime;
		}
	}
	return out;
}

/** `ExchangeAdapter.fetchFills` for Binance spot and USDⓈ-M; oldest first. */
export async function fetchFills(
	http: BinanceHttp,
	accountId: string,
	instrumentId: InstrumentId,
	since: Pick<Fill, "venueTradeId" | "ts"> | null,
	now: () => number,
): Promise<Fill[]> {
	const [venue, kind, ...rest] = instrumentId.split(":");
	const symbol = rest.join(":");
	if (venue !== "binance" || symbol === "") {
		throw new RangeError(`binance: no trade list for ${instrumentId}`);
	}
	if (kind === "spot") return spotFills(http, accountId, symbol, since);
	if (kind === "linear") {
		return futuresFills(http, accountId, symbol, since, now);
	}
	throw new RangeError(`binance: no trade list for ${instrumentId}`);
}
