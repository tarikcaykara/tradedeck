/**
 * The server's in-memory state (docs/architecture.md §6): one snapshot per
 * account, replaced on every `onSnapshot` and changed by deltas in venue time
 * order. Every change it keeps is emitted as a protocol message; a change it
 * drops is not. Pure: no I/O, no clock.
 */
import type {
	AccountSnapshot,
	AccountStatus,
	AccountSummary,
	AverageCost,
	Balance,
	Environment,
	EnvironmentInstrument,
	EnvironmentPrice,
	Fill,
	Instrument,
	InstrumentId,
	Order,
	OrderStatus,
	Position,
	PriceUpdate,
	ServerMessage,
	StateSnapshot,
} from "@tradedeck/core";

export type StoreAccount = Omit<AccountSummary, "status">;

export interface Store {
	/** Every account starts `connecting`. */
	setAccounts(accounts: readonly StoreAccount[]): void;
	/** Adds to or updates one environment's listing. */
	setInstruments(
		environment: Environment,
		instruments: readonly Instrument[],
	): void;
	/** Emitted only when it changes. */
	setStatus(accountId: string, status: AccountStatus): void;
	/** Replaces the account's state; emits the whole state. */
	applySnapshot(snapshot: AccountSnapshot): void;
	applyBalance(balance: Balance): void;
	applyPosition(position: Position): void;
	applyOrder(order: Order): void;
	/** Emitted only; the ledger (ledger.ts) syncs the fills table from the venue. */
	applyFill(fill: Fill): void;
	/** Prices are kept per environment: a live and a Demo feed share ids. */
	applyPrice(environment: Environment, price: PriceUpdate): void;
	/**
	 * Sets or, with null, removes a spot holding's average cost. Emitted only
	 * when it changes; dropped while the account has no snapshot.
	 */
	setAverageCost(
		accountId: string,
		asset: string,
		averageCost: string | null,
	): void;
	/** One balance of the account's current snapshot. */
	balance(
		accountId: string,
		scope: Balance["scope"],
		asset: string,
	): Balance | null;
	/** The instrument as the environment lists it. */
	instrument(environment: Environment, id: InstrumentId): Instrument | null;
	state(): StateSnapshot;
	/** The latest price of every (environment, instrument) that has one. */
	prices(): EnvironmentPrice[];
	/**
	 * The instruments whose price the account needs: its positions, its open
	 * orders, and `<venue>:spot:<asset>USDT` for every spot balance other than
	 * USDT when the account's environment lists that instrument.
	 */
	heldInstruments(accountId: string): InstrumentId[];
	subscribe(listener: (message: ServerMessage) => void): () => void;
}

/** Whether an order leaves the open-orders list on reaching the status. */
const TERMINAL: Record<OrderStatus, boolean> = {
	new: false,
	partially_filled: false,
	triggered: false,
	filled: true,
	canceled: true,
	rejected: true,
	expired: true,
};

interface AccountState {
	summary: AccountSummary;
	snapshot: {
		balances: Map<string, Balance>;
		positions: Map<string, Position>;
		orders: Map<string, Order>;
		/** Spot asset → average cost; only holdings the fills ledger covers. */
		costs: Map<string, string>;
		/**
		 * The time of the last change accepted per row, kept after the row is
		 * removed, so an older event cannot bring a removed row back. A snapshot
		 * reseeds it.
		 */
		times: Map<string, number>;
		fetchedAt: number;
	} | null;
}

const balanceKey = (scope: Balance["scope"], asset: string) =>
	`balance|${scope}|${asset}`;
const positionKey = (p: Position) =>
	`position|${p.instrumentId}|${p.positionSide}`;
const orderKey = (o: Order) => `order|${o.instrumentId}|${o.venueOrderId}`;
/** A valid decimal string without a non-zero digit is zero ("0.000", "-0"). */
const isZero = (value: string) => !/[1-9]/.test(value);

export function createStore(): Store {
	const accounts = new Map<string, AccountState>();
	const instruments = new Map<Environment, Map<InstrumentId, Instrument>>();
	/** Key `${environment}|${instrumentId}`. */
	const prices = new Map<string, EnvironmentPrice>();
	const listeners = new Set<(message: ServerMessage) => void>();

	function emit(message: ServerMessage): void {
		for (const listener of [...listeners]) listener(message);
	}

	function snapshotOf(accountId: string): AccountState["snapshot"] {
		return accounts.get(accountId)?.snapshot ?? null;
	}

	/** Puts or removes `next` unless the row changed later; true when applied. */
	function put<T extends { updatedAt: number }>(
		times: Map<string, number>,
		map: Map<string, T>,
		key: string,
		next: T,
		remove: boolean,
	): boolean {
		const last = times.get(key);
		if (last !== undefined && next.updatedAt < last) return false;
		times.set(key, next.updatedAt);
		if (remove) map.delete(key);
		else map.set(key, next);
		return true;
	}

	function held(accountId: string): InstrumentId[] {
		const a = accounts.get(accountId);
		if (a === undefined || a.snapshot === null) return [];
		const ids = new Set<InstrumentId>();
		for (const p of a.snapshot.positions.values()) ids.add(p.instrumentId);
		for (const o of a.snapshot.orders.values()) ids.add(o.instrumentId);
		for (const b of a.snapshot.balances.values()) {
			if (b.scope !== "spot" || b.asset === "USDT") continue;
			const pair: InstrumentId = `${a.summary.venue}:spot:${b.asset}USDT`;
			if (instruments.get(a.summary.environment)?.has(pair)) ids.add(pair);
		}
		return [...ids];
	}

	function state(): StateSnapshot {
		const referenced = new Map<Environment, Set<InstrumentId>>();
		const snapshots: AccountSnapshot[] = [];
		const averageCosts: AverageCost[] = [];
		for (const [accountId, a] of accounts) {
			if (a.snapshot === null) continue;
			const env = a.summary.environment;
			let ids = referenced.get(env);
			if (ids === undefined) {
				ids = new Set();
				referenced.set(env, ids);
			}
			for (const id of held(accountId)) ids.add(id);
			for (const [asset, averageCost] of a.snapshot.costs) {
				averageCosts.push({ accountId, asset, averageCost });
			}
			snapshots.push({
				accountId,
				balances: [...a.snapshot.balances.values()],
				positions: [...a.snapshot.positions.values()],
				openOrders: [...a.snapshot.orders.values()],
				fetchedAt: a.snapshot.fetchedAt,
			});
		}
		const listed: EnvironmentInstrument[] = [];
		for (const [environment, ids] of referenced) {
			for (const id of ids) {
				const instrument = instruments.get(environment)?.get(id);
				if (instrument !== undefined) listed.push({ environment, instrument });
			}
		}
		return {
			accounts: [...accounts.values()].map((a) => a.summary),
			instruments: listed,
			snapshots,
			averageCosts,
		};
	}

	return {
		setAccounts(list) {
			accounts.clear();
			for (const a of list) {
				accounts.set(a.id, {
					summary: {
						id: a.id,
						label: a.label,
						venue: a.venue,
						environment: a.environment,
						status: "connecting",
					},
					snapshot: null,
				});
			}
		},
		setInstruments(environment, list) {
			let map = instruments.get(environment);
			if (map === undefined) {
				map = new Map();
				instruments.set(environment, map);
			}
			for (const i of list) map.set(i.id, i);
		},
		setStatus(accountId, status) {
			const a = accounts.get(accountId);
			if (a === undefined || a.summary.status === status) return;
			a.summary = { ...a.summary, status };
			emit({ type: "account_status", accountId, status });
		},
		applySnapshot(snapshot) {
			const a = accounts.get(snapshot.accountId);
			if (a === undefined) return;
			const times = new Map<string, number>();
			for (const b of snapshot.balances) {
				times.set(balanceKey(b.scope, b.asset), b.updatedAt);
			}
			for (const p of snapshot.positions) {
				times.set(positionKey(p), p.updatedAt);
			}
			for (const o of snapshot.openOrders) times.set(orderKey(o), o.updatedAt);
			// A resync keeps the costs of the holdings that remain; the ledger
			// corrects them right after.
			const costs = new Map<string, string>();
			for (const b of snapshot.balances) {
				const cost = a.snapshot?.costs.get(b.asset);
				if (b.scope === "spot" && cost !== undefined) costs.set(b.asset, cost);
			}
			a.snapshot = {
				balances: new Map(
					snapshot.balances.map((b) => [balanceKey(b.scope, b.asset), b]),
				),
				positions: new Map(snapshot.positions.map((p) => [positionKey(p), p])),
				orders: new Map(snapshot.openOrders.map((o) => [orderKey(o), o])),
				costs,
				times,
				fetchedAt: snapshot.fetchedAt,
			};
			emit({ type: "snapshot", state: state() });
		},
		applyBalance(balance) {
			const s = snapshotOf(balance.accountId);
			if (s === null) return;
			const zero = isZero(balance.total);
			if (
				put(
					s.times,
					s.balances,
					balanceKey(balance.scope, balance.asset),
					balance,
					zero,
				)
			) {
				// The holding is gone; clients drop its cost on the same rule.
				if (zero && balance.scope === "spot") s.costs.delete(balance.asset);
				emit({ type: "balance", balance });
			}
		},
		applyPosition(position) {
			const s = snapshotOf(position.accountId);
			if (s === null) return;
			if (
				put(
					s.times,
					s.positions,
					positionKey(position),
					position,
					isZero(position.size),
				)
			) {
				emit({ type: "position", position });
			}
		},
		applyOrder(order) {
			const s = snapshotOf(order.accountId);
			if (s === null) return;
			if (
				put(s.times, s.orders, orderKey(order), order, TERMINAL[order.status])
			) {
				emit({ type: "order", order });
			}
		},
		applyFill(fill) {
			emit({ type: "fill", fill });
		},
		applyPrice(environment, price) {
			const key = `${environment}|${price.instrumentId}`;
			const current = prices.get(key);
			if (current !== undefined && price.ts < current.ts) return;
			const next: EnvironmentPrice = { environment, ...price };
			prices.set(key, next);
			emit({ type: "price", ...next });
		},
		setAverageCost(accountId, asset, averageCost) {
			const s = snapshotOf(accountId);
			if (s === null) return;
			const current = s.costs.get(asset);
			if (averageCost === null) {
				if (current === undefined) return;
				s.costs.delete(asset);
			} else {
				if (current === averageCost) return;
				s.costs.set(asset, averageCost);
			}
			emit({ type: "average_cost", accountId, asset, averageCost });
		},
		balance: (accountId, scope, asset) =>
			snapshotOf(accountId)?.balances.get(balanceKey(scope, asset)) ?? null,
		instrument: (environment, id) =>
			instruments.get(environment)?.get(id) ?? null,
		state,
		prices: () => [...prices.values()],
		heldInstruments: held,
		subscribe(listener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
	};
}
