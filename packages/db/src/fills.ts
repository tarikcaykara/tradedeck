import type { Fill, InstrumentId } from "@tradedeck/core";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import type { Db } from "./open.ts";
import { fills } from "./schema.ts";

/**
 * Adds fills to the ledger. A fill already stored under the same
 * (account, instrument, venue trade id) is skipped, never overwritten:
 * venue trades are immutable, and trade ids are unique per instrument only.
 * Returns how many fills were new. Callers pass one venue page at a time.
 */
export function insertFills(db: Db, rows: Fill[]): number {
	// Drizzle's values([]) throws.
	if (rows.length === 0) return 0;
	// bun-sqlite's run() result is void, so the count comes from RETURNING.
	return db
		.insert(fills)
		.values(rows)
		.onConflictDoNothing()
		.returning({ venueTradeId: fills.venueTradeId })
		.all().length;
}

/** Every fill of one account and instrument in ledger order: by time, then by venue trade id, a shorter id first. */
export function listFills(
	db: Db,
	accountId: string,
	instrumentId: InstrumentId,
): Fill[] {
	return db
		.select()
		.from(fills)
		.where(
			and(eq(fills.accountId, accountId), eq(fills.instrumentId, instrumentId)),
		)
		.orderBy(
			asc(fills.ts),
			asc(sql`length(${fills.venueTradeId})`),
			asc(fills.venueTradeId),
		)
		.all();
}

/** The newest fill of one account and instrument in that order, or null: the venue sync resumes after it. */
export function latestFill(
	db: Db,
	accountId: string,
	instrumentId: InstrumentId,
): Fill | null {
	return (
		db
			.select()
			.from(fills)
			.where(
				and(
					eq(fills.accountId, accountId),
					eq(fills.instrumentId, instrumentId),
				),
			)
			.orderBy(
				desc(fills.ts),
				desc(sql`length(${fills.venueTradeId})`),
				desc(fills.venueTradeId),
			)
			.limit(1)
			.get() ?? null
	);
}
