import { describe, expect, test } from "bun:test";
import { VenueError } from "@tradedeck/adapter";
import { averageCost, type Fill, FillSchema } from "@tradedeck/core";
import { createBinanceAdapter } from "../src/adapter.ts";
import { AUTH_PARAMS } from "../src/recording.ts";
import { loadScenario, replay } from "./support/replay.ts";

const credential = { kind: "hmac", apiKey: "k", secret: "s" } as const;
const NOW = 1_800_000_000_000;
const DAY = 86_400_000;

/** A row of Binance's documented `myTrades` shape. */
function spotRow(id: number, over: Record<string, unknown> = {}) {
	return {
		symbol: "BTCUSDT",
		id,
		orderId: 5000 + id,
		orderListId: -1,
		price: "80000.10000000",
		qty: "0.00100000",
		quoteQty: "80.00010000",
		commission: "0.00000100",
		commissionAsset: "BTC",
		time: 1_700_000_000_000 + id,
		isBuyer: id % 2 === 0,
		isMaker: false,
		isBestMatch: true,
		...over,
	};
}

/** A row of Binance's documented `userTrades` shape. */
function futuresRow(id: number, time: number) {
	return {
		buyer: false,
		commission: "0.03200000",
		commissionAsset: "USDT",
		id,
		maker: false,
		orderId: 9000 + id,
		price: "80000.0",
		qty: "0.001",
		quoteQty: "80.00000",
		realizedPnl: "-1.25000000",
		side: "SELL",
		positionSide: "BOTH",
		symbol: "BTCUSDT",
		time,
	};
}

/** One trade list request: its path and its non-auth params. */
interface TradeRequest {
	path: string;
	symbol?: string;
	fromId?: string;
	startTime?: string;
	endTime?: string;
	limit?: string;
}

/** An adapter whose venue answers every trade list request with `answer`. */
function venue(answer: (params: URLSearchParams) => unknown) {
	const requests: TradeRequest[] = [];
	const adapter = createBinanceAdapter({
		accountId: "acc-1",
		environment: "demo",
		credential,
		now: () => NOW,
		fetch: async (url) => {
			const u = new URL(url);
			if (u.pathname === "/api/v3/time" || u.pathname === "/fapi/v1/time") {
				return Response.json({ serverTime: NOW });
			}
			requests.push({
				path: u.pathname,
				...Object.fromEntries(
					[...u.searchParams].filter(([k]) => !AUTH_PARAMS.has(k)),
				),
			} as TradeRequest);
			return Response.json(answer(u.searchParams));
		},
	});
	return { adapter, requests };
}

/** `myTrades` with `fromId`: rows with id ≥ fromId, ascending, at most `limit`. */
function spotVenue(rows: readonly { id: number }[]) {
	return venue((q) =>
		rows
			.filter((r) => r.id >= Number(q.get("fromId")))
			.slice(0, Number(q.get("limit"))),
	);
}

describe("fetchFills — spot", () => {
	test("pages by fromId until a short page and maps every row", async () => {
		const rows = Array.from({ length: 2500 }, (_, id) => spotRow(id));
		const { adapter, requests } = spotVenue(rows);

		const fills = await adapter.fetchFills("binance:spot:BTCUSDT", null);

		expect(requests).toEqual(
			[0, 1000, 2000].map((fromId) => ({
				path: "/api/v3/myTrades",
				symbol: "BTCUSDT",
				fromId: String(fromId),
				limit: "1000",
			})),
		);
		expect(fills.map((f) => f.venueTradeId)).toEqual(
			rows.map((r) => String(r.id)),
		);
		expect(fills.slice(0, 2)).toEqual([
			{
				accountId: "acc-1",
				instrumentId: "binance:spot:BTCUSDT",
				venueTradeId: "0",
				venueOrderId: "5000",
				side: "buy",
				qty: "0.00100000",
				price: "80000.10000000",
				fee: "0.00000100",
				feeAsset: "BTC",
				realizedPnl: null,
				ts: 1_700_000_000_000,
			},
			{
				accountId: "acc-1",
				instrumentId: "binance:spot:BTCUSDT",
				venueTradeId: "1",
				venueOrderId: "5001",
				side: "sell",
				qty: "0.00100000",
				price: "80000.10000000",
				fee: "0.00000100",
				feeAsset: "BTC",
				realizedPnl: null,
				ts: 1_700_000_000_001,
			},
		]);
		for (const f of fills) expect(FillSchema.parse(f)).toEqual(f);
	});

	test("resumes after the newest stored trade id", async () => {
		const { adapter, requests } = spotVenue([spotRow(42), spotRow(43)]);

		const fills = await adapter.fetchFills("binance:spot:BTCUSDT", {
			venueTradeId: "41",
			ts: 1_700_000_000_041,
		});

		expect(requests.map((r) => r.fromId)).toEqual(["42"]);
		expect(fills.map((f) => f.venueTradeId)).toEqual(["42", "43"]);
	});

	test.each([["abc"], ["-1"], ["9007199254740993"]])(
		"a stored trade id %s is not a cursor",
		async (venueTradeId) => {
			const { adapter, requests } = spotVenue([]);

			await expect(
				adapter.fetchFills("binance:spot:BTCUSDT", { venueTradeId, ts: 1 }),
			).rejects.toThrow(
				new RangeError(`binance: "${venueTradeId}" is not a trade id`),
			);
			expect(requests).toEqual([]);
		},
	);

	test("a row that does not decode rejects with a decode error", async () => {
		const { adapter } = spotVenue([spotRow(1, { price: "abc" })]);

		const err = await adapter
			.fetchFills("binance:spot:BTCUSDT", null)
			.catch((e: unknown) => e);

		expect(err).toBeInstanceOf(VenueError);
		expect((err as VenueError).kind).toBe("decode");
	});
});

/** `userTrades` with a time range: rows inside it, by time, at most `limit`. */
function futuresVenue(rows: readonly { time: number }[]) {
	return venue((q) =>
		rows
			.filter(
				(r) =>
					r.time >= Number(q.get("startTime")) &&
					r.time <= Number(q.get("endTime")),
			)
			.slice(0, Number(q.get("limit"))),
	);
}

describe("fetchFills — USDⓈ-M", () => {
	test("with no cursor, walks the last 89 days in 7-day windows", async () => {
		const { adapter, requests } = futuresVenue([]);

		await adapter.fetchFills("binance:linear:BTCUSDT", null);

		expect(requests).toHaveLength(13);
		const first = NOW - 89 * DAY;
		expect(requests[0]).toEqual({
			path: "/fapi/v1/userTrades",
			symbol: "BTCUSDT",
			startTime: String(first),
			endTime: String(first + 7 * DAY - 1),
			limit: "1000",
		});
		expect(requests.at(-1)?.endTime).toBe(String(NOW));
		for (const [i, r] of requests.slice(1).entries()) {
			expect(Number(r.startTime)).toBe(Number(requests[i]?.endTime) + 1);
		}
	});

	test("resumes at the newest stored fill's time", async () => {
		const since = NOW - 10 * DAY;
		const { adapter, requests } = futuresVenue([]);

		await adapter.fetchFills("binance:linear:BTCUSDT", {
			venueTradeId: "7",
			ts: since,
		});

		expect(requests.map((r) => [r.startTime, r.endTime])).toEqual([
			[String(since), String(since + 7 * DAY - 1)],
			[String(since + 7 * DAY), String(NOW)],
		]);
	});

	test("a full page continues from its last row's time without duplicates", async () => {
		const start = NOW - DAY;
		// Two trades per millisecond: the page boundary splits a millisecond.
		const rows = Array.from({ length: 1201 }, (_, i) =>
			futuresRow(i, start + Math.floor(i / 2)),
		);
		const { adapter, requests } = futuresVenue(rows);

		const fills = await adapter.fetchFills("binance:linear:BTCUSDT", {
			venueTradeId: "0",
			ts: start,
		});

		expect(requests.map((r) => r.startTime)).toEqual([
			String(start),
			String(rows[999]?.time),
		]);
		expect(fills.map((f) => f.venueTradeId)).toEqual(
			rows.map((r) => String(r.id)),
		);
		expect(fills[0]).toEqual({
			accountId: "acc-1",
			instrumentId: "binance:linear:BTCUSDT",
			venueTradeId: "0",
			venueOrderId: "9000",
			side: "sell",
			qty: "0.001",
			price: "80000.0",
			fee: "0.03200000",
			feeAsset: "USDT",
			realizedPnl: "-1.25000000",
			ts: start,
		} satisfies Fill);
		for (const f of fills) expect(FillSchema.parse(f)).toEqual(f);
	});
});

/** A fill of the recorded Demo account (`__recordings__/demo/fills/`). */
function demoFill(
	kind: "spot" | "linear",
	[venueTradeId, venueOrderId, side, qty, price, fee, feeAsset, ts]: [
		string,
		string,
		Fill["side"],
		string,
		string,
		string,
		string,
		number,
	],
	realizedPnl: string | null = null,
): Fill {
	return {
		accountId: "acc-1",
		instrumentId: `binance:${kind}:BTCUSDT`,
		venueTradeId,
		venueOrderId,
		side,
		qty,
		price,
		fee,
		feeAsset,
		realizedPnl,
		ts,
	};
}

describe("fetchFills — recorded Demo trades", () => {
	test("spot: maps every myTrades row, and the ledger covers the recorded BTC balance", async () => {
		const { fetch, misses } = replay(await loadScenario("fills"));
		const adapter = createBinanceAdapter({
			accountId: "acc-1",
			environment: "demo",
			credential,
			fetch,
		});

		const fills = await adapter.fetchFills("binance:spot:BTCUSDT", null);

		// Hand-derived from spotTrades.json.
		expect(fills).toEqual(
			(
				[
					[
						"329042923",
						"76568296033",
						"buy",
						"0.00012000",
						"80272.16000000",
						"0.00000012",
						"BTC",
						1792865114018,
					],
					[
						"334119476",
						"78593857332",
						"buy",
						"0.00013000",
						"76680.01000000",
						"0.00000013",
						"BTC",
						1793389522157,
					],
					[
						"380772871",
						"91366278068",
						"buy",
						"0.00021000",
						"46730.89000000",
						"0.00000021",
						"BTC",
						1797274074209,
					],
					[
						"380773720",
						"91366695515",
						"sell",
						"0.00012000",
						"46735.12000000",
						"0.00560821",
						"USDT",
						1797274206367,
					],
					[
						"380777359",
						"91368412585",
						"buy",
						"0.00021000",
						"46717.34000000",
						"0.00000021",
						"BTC",
						1797274748787,
					],
					[
						"380777410",
						"91368428472",
						"sell",
						"0.00012000",
						"46725.05000000",
						"0.00560701",
						"USDT",
						1797274753866,
					],
				] as const
			).map((row) => demoFill("spot", [...row])),
		);
		for (const f of fills) expect(FillSchema.parse(f)).toEqual(f);

		// The recorded account holds exactly the ledger's 0.00042933 BTC; the
		// average (57422.947…) was computed independently with Python `decimal`.
		const [btcusdt] = (await adapter.loadInstruments(["spot"])).filter(
			(i) => i.symbol === "BTCUSDT",
		);
		const btc = (await adapter.fetchSnapshot()).balances.find(
			(b) => b.scope === "spot" && b.asset === "BTC",
		);
		expect(btc?.total).toBe("0.00042933");
		if (btcusdt === undefined || btc === undefined) throw new Error("missing");
		expect(averageCost(btcusdt, fills, btc.total)).toBe("57422.95");
		expect(misses).toEqual([]);
	});

	test("USDⓈ-M: maps every userTrades row, realized PnL included", async () => {
		const scenario = await loadScenario("fills");
		const rows = (scenario.futuresTrades?.body ?? []) as { time: number }[];
		const { fetch: replayed, misses } = replay(scenario);
		const now = Math.max(...rows.map((r) => r.time)) + 1;
		// The recording is one page without a time range; each window gets the
		// recorded rows inside it.
		const fetch: typeof replayed = async (url, init) => {
			const { pathname, searchParams: q } = new URL(url);
			if (pathname !== "/fapi/v1/userTrades") return replayed(url, init);
			const [from, to] = [Number(q.get("startTime")), Number(q.get("endTime"))];
			return Response.json(rows.filter((r) => r.time >= from && r.time <= to));
		};
		const adapter = createBinanceAdapter({
			accountId: "acc-1",
			environment: "demo",
			credential,
			fetch,
			now: () => now,
		});

		const fills = await adapter.fetchFills("binance:linear:BTCUSDT", null);

		// Hand-derived from futuresTrades.json: a 0.005 long opened and closed.
		expect(fills).toEqual([
			demoFill(
				"linear",
				[
					"569443238",
					"28730273783",
					"buy",
					"0.0050",
					"46709.40",
					"0.09341880",
					"USDT",
					1797274770532,
				],
				"0",
			),
			demoFill(
				"linear",
				[
					"569443290",
					"28730274053",
					"sell",
					"0.0050",
					"46709.30",
					"0.09341860",
					"USDT",
					1797274792167,
				],
				"-0.00049999",
			),
		]);
		for (const f of fills) expect(FillSchema.parse(f)).toEqual(f);
		expect(misses).toEqual([]);
	});
});

test("an instrument kind without a trade list rejects", async () => {
	const { adapter, requests } = venue(() => []);

	await expect(
		adapter.fetchFills("binance:inverse:BTCUSD_PERP", null),
	).rejects.toThrow(
		new RangeError("binance: no trade list for binance:inverse:BTCUSD_PERP"),
	);
	expect(requests).toEqual([]);
});
