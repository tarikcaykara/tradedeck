import type { AccountSummary } from "@tradedeck/core";
import { useMemo } from "react";
import { isStale, splitOrders } from "../state/derive.ts";
import {
	KIND_LABEL,
	ORDER_STATUS_LABEL,
	ORDER_TYPE_LABEL,
	parseInstrumentId,
} from "../state/format.ts";
import { useDeck } from "../state/store.ts";
import { Num, Qty, Side, Stale } from "./bits.tsx";
import { type Column, EmptyRow, GroupRow, Head, PendingRow } from "./table.tsx";

const COLUMNS: readonly (Column & { col: string })[] = [
	{ name: "Instrument", col: "c-ins" },
	{ name: "Side", col: "c-side" },
	{ name: "Type", col: "c-type" },
	{ name: "Status", col: "c-st" },
	{ name: "Qty", col: "c-q", end: true },
	{ name: "Filled", col: "c-f", end: true },
	{ name: "Price", col: "c-p", end: true },
	{ name: "Trigger", col: "c-t", end: true },
	{ name: "Reduce-only", col: "c-ro" },
];

export function Orders(props: { accounts: readonly AccountSummary[] }) {
	return (
		<section className="sec sec--orders">
			<h2 className="eyebrow" id="orders-title">
				Other open orders
			</h2>
			<div className="scroll-x">
				<table className="dt dt--orders" aria-labelledby="orders-title">
					<colgroup>
						{COLUMNS.map((c) => (
							<col key={c.col} className={c.col} />
						))}
					</colgroup>
					<Head columns={COLUMNS} />
					<tbody>
						{props.accounts.map((a) => (
							<AccountOrders key={a.id} account={a} />
						))}
					</tbody>
				</table>
			</div>
		</section>
	);
}

/** The account's orders that protect no position, and a count of those that do. */
function AccountOrders({ account }: { account: AccountSummary }) {
	const data = useDeck((s) => s.data[account.id]);
	const connection = useDeck((s) => s.connection);
	const split = useMemo(() => {
		if (data === undefined) return null;
		const { attached, other } = splitOrders(
			Object.values(data.positions),
			Object.values(data.orders),
		);
		let shown = 0;
		for (const list of attached.values()) shown += list.length;
		return { other, shown };
	}, [data]);
	const stale = isStale(connection, account, data !== undefined);
	const span = COLUMNS.length;
	return (
		<>
			<GroupRow account={account} stale={stale} span={span} />
			{data === undefined || split === null ? (
				<PendingRow account={account} columns={COLUMNS} />
			) : (
				<>
					{split.other.map((o) => {
						const { symbol, kind } = parseInstrumentId(o.instrumentId);
						return (
							<tr
								key={`${o.instrumentId}|${o.venueOrderId}`}
								className="dt-row"
								data-account={account.id}
							>
								<td>
									<span className="row row--3 row--nowrap">
										<span className="sym sym--sm">{symbol}</span>
										<span className="cap">{KIND_LABEL[kind]}</span>
										{stale && <Stale />}
									</span>
								</td>
								<td>
									<Side side={o.side} />
								</td>
								<td>{ORDER_TYPE_LABEL[o.type]}</td>
								<td>{ORDER_STATUS_LABEL[o.status]}</td>
								<td className="end">
									<Qty qty={o.qty} />
								</td>
								<td className="end">
									<Num value={o.filledQty} />
								</td>
								<td className="end">
									<Num value={o.price} />
								</td>
								<td className="end">
									<Num value={o.triggerPrice} />
								</td>
								<td>{o.reduceOnly ? "Yes" : "No"}</td>
							</tr>
						);
					})}
					{split.shown > 0 && (
						<tr className="dt-note" data-account={account.id}>
							<td colSpan={span} className="cap">
								+ <span className="num">{split.shown}</span> TP/SL order
								{split.shown === 1 ? "" : "s"} shown on the position card
							</td>
						</tr>
					)}
					{split.other.length === 0 && split.shown === 0 && (
						<EmptyRow
							account={account}
							span={span}
							message="No open orders"
							stale={stale}
							fetchedAt={data.fetchedAt}
						/>
					)}
				</>
			)}
		</>
	);
}
