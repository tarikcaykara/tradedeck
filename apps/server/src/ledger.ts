/**
 * The spot fills ledger (docs/architecture.md §10): keeps each held spot
 * asset's `<asset>USDT` fills in the `fills` table in step with the venue and
 * publishes the holding's weighted-average cost to the store when the ledger
 * covers the balance.
 *
 * Stream fills are never inserted directly: a stored stream fill would move
 * the resume point (`latestFill`) past history that is not backfilled yet. A
 * stream fill only triggers a sync, which pulls everything after the newest
 * stored fill from the venue. Futures fills are not stored in M1.
 */
import type { ExchangeAdapter } from "@tradedeck/adapter";
import {
	type AccountSnapshot,
	averageCost,
	type Balance,
	type Environment,
	type Fill,
	type Instrument,
	type InstrumentId,
	type Venue,
} from "@tradedeck/core";
import { type Db, insertFills, latestFill, listFills } from "@tradedeck/db";
import type { Store } from "./store.ts";

/** One venue page; also keeps an insert under SQLite's variable limit. */
const PAGE = 1000;

export interface Ledger {
	onSnapshot(snapshot: AccountSnapshot): void;
	onBalance(balance: Balance): void;
	onFill(fill: Fill): void;
	/** In-flight syncs finish without writing. */
	stop(): void;
}

export function createLedger(deps: {
	accountId: string;
	venue: Venue;
	environment: Environment;
	db: Db;
	adapter: Pick<ExchangeAdapter, "fetchFills">;
	store: Store;
	say: (line: string) => void;
}): Ledger {
	const { accountId, venue, environment, db, adapter, store, say } = deps;
	const running = new Set<InstrumentId>();
	/** Instruments that asked for another sync while one was running. */
	const again = new Set<InstrumentId>();
	let stopped = false;

	/** The USDT pair whose fills price a spot asset; USDT itself has none. */
	function pairOf(asset: string): Instrument | null {
		if (asset === "USDT") return null;
		return store.instrument(environment, `${venue}:spot:${asset}USDT`);
	}

	/** Publishes the asset's average cost from the stored ledger, or removes it. */
	function recompute(asset: string): void {
		const pair = pairOf(asset);
		const held = store.balance(accountId, "spot", asset);
		store.setAverageCost(
			accountId,
			asset,
			pair === null || held === null
				? null
				: averageCost(pair, listFills(db, accountId, pair.id), held.total),
		);
	}

	/**
	 * Pulls the pair's fills after the newest stored one. Triggers that arrive
	 * while it runs are coalesced into one more pass. A failure keeps the stored
	 * ledger and waits for the next trigger. Either way the cost is recomputed:
	 * balance changes during the sync waited for it.
	 */
	async function sync(pair: Instrument): Promise<void> {
		const id = pair.id;
		if (running.has(id)) {
			again.add(id);
			return;
		}
		running.add(id);
		try {
			do {
				again.delete(id);
				try {
					const rows = await adapter.fetchFills(
						id,
						latestFill(db, accountId, id),
					);
					if (stopped) return;
					for (let i = 0; i < rows.length; i += PAGE) {
						insertFills(db, rows.slice(i, i + PAGE));
					}
				} catch (e) {
					if (stopped) return;
					say(
						`fills ${pair.symbol}: ${e instanceof Error ? e.message : String(e)}`,
					);
				}
				recompute(pair.base);
			} while (again.has(id) && !stopped);
		} finally {
			running.delete(id);
		}
	}

	return {
		onSnapshot(snapshot) {
			for (const b of snapshot.balances) {
				if (b.scope !== "spot") continue;
				recompute(b.asset);
				const pair = pairOf(b.asset);
				if (pair !== null) void sync(pair);
			}
		},
		onBalance(balance) {
			if (balance.scope !== "spot") return;
			// A running sync recomputes when it ends, failed or not. Recomputing
			// now, against a ledger without the fill that moved the balance, would
			// flash "—".
			const pair = pairOf(balance.asset);
			if (pair !== null && running.has(pair.id)) return;
			recompute(balance.asset);
		},
		onFill(fill) {
			const pair = store.instrument(environment, fill.instrumentId);
			if (pair?.kind === "spot" && pair.quote === "USDT") void sync(pair);
		},
		stop() {
			stopped = true;
		},
	};
}
