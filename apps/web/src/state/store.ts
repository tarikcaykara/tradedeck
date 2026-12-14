/**
 * The browser's copy of the server state, fed only by `/ws` messages
 * (docs/architecture.md §7). It mirrors the server store's row keys and
 * removal rules (`apps/server/src/store.ts`), including that a removed spot
 * balance drops its average cost without a message; the server already dropped
 * older events, so every delta here is applied as it arrives.
 *
 * Updates are immutable and touch only the changed account's `AccountData`,
 * so a component selecting another account keeps its reference and does not
 * re-render.
 */
import type {
	AccountSnapshot,
	AccountSummary,
	AverageCost,
	Balance,
	EnvironmentPrice,
	Instrument,
	Order,
	OrderStatus,
	Position,
	ServerMessage,
} from "@tradedeck/core";
import { useStore } from "zustand";
import { createStore, type StoreApi } from "zustand/vanilla";
import { marketKey } from "./derive.ts";
import { isZero } from "./format.ts";

export type View = "accounts" | "positions" | "orders" | "holdings";
export type Connection = "connecting" | "open" | "closed";

export interface AccountData {
	/** Key `${scope}|${asset}`. */
	balances: Record<string, Balance>;
	/** Key `${instrumentId}|${positionSide}`. */
	positions: Record<string, Position>;
	/** Key `${instrumentId}|${venueOrderId}`. */
	orders: Record<string, Order>;
	/** Key: spot asset; only holdings the fills ledger covers. */
	averageCosts: Record<string, string>;
	fetchedAt: number;
}

export interface DeckState {
	connection: Connection;
	/** `null` until the first snapshot. */
	accounts: AccountSummary[] | null;
	/** Key `marketKey(environment, instrumentId)`. */
	instruments: Record<string, Instrument>;
	/** Absent: no snapshot for that account yet. */
	data: Record<string, AccountData>;
	/** Key `marketKey(environment, instrumentId)`: a live and a Demo price never share a row. */
	prices: Record<string, EnvironmentPrice>;
	/** The phone layout's visible section. */
	view: View;
	setConnection(c: Connection): void;
	setView(v: View): void;
	apply(m: ServerMessage): void;
}

/** Statuses that take an order off the open-orders list. */
const TERMINAL: Record<OrderStatus, boolean> = {
	new: false,
	partially_filled: false,
	triggered: false,
	filled: true,
	canceled: true,
	rejected: true,
	expired: true,
};

/** The rows with `key` set to `row`, or removed; `rows` itself when nothing changes. */
function put<R extends Record<string, unknown>>(
	rows: R,
	key: string,
	row: R[string] | null,
): R {
	if (row !== null) return { ...rows, [key]: row };
	if (!(key in rows)) return rows;
	const next = { ...rows };
	delete next[key];
	return next;
}

function dataOf(
	s: AccountSnapshot,
	costs: readonly AverageCost[],
): AccountData {
	return {
		balances: Object.fromEntries(
			s.balances.map((b) => [`${b.scope}|${b.asset}`, b]),
		),
		positions: Object.fromEntries(
			s.positions.map((p) => [`${p.instrumentId}|${p.positionSide}`, p]),
		),
		orders: Object.fromEntries(
			s.openOrders.map((o) => [`${o.instrumentId}|${o.venueOrderId}`, o]),
		),
		averageCosts: Object.fromEntries(
			costs
				.filter((c) => c.accountId === s.accountId)
				.map((c) => [c.asset, c.averageCost]),
		),
		fetchedAt: s.fetchedAt,
	};
}

function reduce(
	s: DeckState,
	m: ServerMessage,
): DeckState | Partial<DeckState> {
	/** Replaces one account's rows of one kind; a no-op without its data. */
	function patch<
		K extends "balances" | "positions" | "orders" | "averageCosts",
	>(
		accountId: string,
		kind: K,
		key: string,
		row: AccountData[K][string] | null,
	): DeckState | Partial<DeckState> {
		const d = s.data[accountId];
		if (d === undefined) return s;
		const rows = put(d[kind], key, row);
		if (rows === d[kind]) return s;
		return { data: { ...s.data, [accountId]: { ...d, [kind]: rows } } };
	}

	switch (m.type) {
		case "snapshot": {
			const instruments = { ...s.instruments };
			for (const e of m.state.instruments) {
				instruments[marketKey(e.environment, e.instrument.id)] = e.instrument;
			}
			return {
				accounts: m.state.accounts,
				instruments,
				data: Object.fromEntries(
					m.state.snapshots.map((snap) => [
						snap.accountId,
						dataOf(snap, m.state.averageCosts),
					]),
				),
			};
		}
		case "balance": {
			const b = m.balance;
			const zero = isZero(b.total);
			const d = s.data[b.accountId];
			if (d === undefined) return s;
			const balances = put(
				d.balances,
				`${b.scope}|${b.asset}`,
				zero ? null : b,
			);
			const averageCosts =
				zero && b.scope === "spot"
					? put(d.averageCosts, b.asset, null)
					: d.averageCosts;
			if (balances === d.balances && averageCosts === d.averageCosts) return s;
			return {
				data: { ...s.data, [b.accountId]: { ...d, balances, averageCosts } },
			};
		}
		case "position": {
			const p = m.position;
			return patch(
				p.accountId,
				"positions",
				`${p.instrumentId}|${p.positionSide}`,
				isZero(p.size) ? null : p,
			);
		}
		case "order": {
			const o = m.order;
			return patch(
				o.accountId,
				"orders",
				`${o.instrumentId}|${o.venueOrderId}`,
				TERMINAL[o.status] ? null : o,
			);
		}
		case "average_cost":
			return patch(m.accountId, "averageCosts", m.asset, m.averageCost);
		case "price": {
			const key = marketKey(m.environment, m.instrumentId);
			const current = s.prices[key];
			if (current !== undefined && m.ts < current.ts) return s;
			const { environment, instrumentId, price, kind, ts } = m;
			return {
				prices: {
					...s.prices,
					[key]: { environment, instrumentId, price, kind, ts },
				},
			};
		}
		case "account_status": {
			if (s.accounts === null) return s;
			const i = s.accounts.findIndex((a) => a.id === m.accountId);
			const account = s.accounts[i];
			if (account === undefined || account.status === m.status) return s;
			const accounts = [...s.accounts];
			accounts[i] = { ...account, status: m.status };
			return { accounts };
		}
		case "fill":
			// No fills view in M1.
			return s;
	}
}

export function createDeckStore(): StoreApi<DeckState> {
	return createStore<DeckState>()((set) => ({
		connection: "connecting",
		accounts: null,
		instruments: {},
		data: {},
		prices: {},
		view: "positions",
		setConnection: (connection) =>
			set((s) => (s.connection === connection ? s : { connection })),
		setView: (view) => set((s) => (s.view === view ? s : { view })),
		apply: (m) => set((s) => reduce(s, m)),
	}));
}

export const deck = createDeckStore();

/**
 * Selects from the app's store. A selector returns stored references only
 * (`s.data[id]`, `s.prices[key]`); derive anything else with `useMemo`, since a
 * fresh object on every call makes React re-render forever.
 */
export function useDeck<T>(selector: (s: DeckState) => T): T {
	return useStore(deck, selector);
}
