import { z } from "zod";
import {
	AccountSnapshotSchema,
	AccountStatusSchema,
	BalanceSchema,
	EnvironmentSchema,
	FillSchema,
	InstrumentSchema,
	NonNegativeDecimalSchema,
	OrderSchema,
	PositionSchema,
	PriceUpdateSchema,
	VenueSchema,
} from "./domain.ts";

// docs/architecture.md §7. The server validates what it sends and the web app
// parses what it receives with these schemas.

export const AccountSummarySchema = z.strictObject({
	id: z.string(),
	label: z.string(),
	venue: VenueSchema,
	environment: EnvironmentSchema,
	status: AccountStatusSchema,
});
export type AccountSummary = z.infer<typeof AccountSummarySchema>;

/**
 * An instrument as one environment lists it. Live and Demo share instrument
 * ids but not always their rules (docs/architecture.md §7).
 */
export const EnvironmentInstrumentSchema = z.strictObject({
	environment: EnvironmentSchema,
	instrument: InstrumentSchema,
});
export type EnvironmentInstrument = z.infer<typeof EnvironmentInstrumentSchema>;

/** A price from one environment's market; live and Demo prices of one instrument differ. */
export const EnvironmentPriceSchema = z.strictObject({
	environment: EnvironmentSchema,
	...PriceUpdateSchema.shape,
});
export type EnvironmentPrice = z.infer<typeof EnvironmentPriceSchema>;

/** A spot holding's weighted-average cost in its USDT pair (docs/architecture.md §10); only covered holdings have one. */
export const AverageCostSchema = z.strictObject({
	accountId: z.string(),
	asset: z.string(),
	averageCost: NonNegativeDecimalSchema,
});
export type AverageCost = z.infer<typeof AverageCostSchema>;

/** `GET /api/state`. */
export const StateSnapshotSchema = z.strictObject({
	accounts: z.array(AccountSummarySchema),
	/** Only the instruments the snapshots reference, per environment. */
	instruments: z.array(EnvironmentInstrumentSchema),
	snapshots: z.array(AccountSnapshotSchema),
	averageCosts: z.array(AverageCostSchema),
});
export type StateSnapshot = z.infer<typeof StateSnapshotSchema>;

/** WebSocket `/ws`, server → client. */
export const ServerMessageSchema = z.discriminatedUnion("type", [
	// On connect and after every resync.
	z.strictObject({ type: z.literal("snapshot"), state: StateSnapshotSchema }),
	z.strictObject({ type: z.literal("balance"), balance: BalanceSchema }),
	z.strictObject({ type: z.literal("position"), position: PositionSchema }),
	z.strictObject({ type: z.literal("order"), order: OrderSchema }),
	z.strictObject({ type: z.literal("fill"), fill: FillSchema }),
	z.strictObject({ type: z.literal("price"), ...EnvironmentPriceSchema.shape }),
	z.strictObject({
		type: z.literal("account_status"),
		accountId: z.string(),
		status: AccountStatusSchema,
	}),
	// `null` removes the holding's average cost.
	z.strictObject({
		type: z.literal("average_cost"),
		accountId: z.string(),
		asset: z.string(),
		averageCost: NonNegativeDecimalSchema.nullable(),
	}),
]);
export type ServerMessage = z.infer<typeof ServerMessageSchema>;
