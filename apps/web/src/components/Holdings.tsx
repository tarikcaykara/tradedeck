import type { AccountSummary, Balance } from "@tradedeck/core";
import { useMemo } from "react";
import {
	holdingValue,
	isStale,
	marketKey,
	spotBalances,
	usdtPair,
} from "../state/derive.ts";
import { useDeck } from "../state/store.ts";
import { Num, Stale } from "./bits.tsx";
import { type Column, EmptyRow, GroupRow, Head, PendingRow } from "./table.tsx";

const COLUMNS: readonly Column[] = [
	{ name: "Asset" },
	{ name: "Total", end: true },
	{ name: "Value · USDT", end: true },
	{ name: "Avg. cost", end: true },
];

export function Holdings(props: { accounts: readonly AccountSummary[] }) {
	return (
		<section className="sec sec--holdings">
			<div className="row">
				<h2 className="eyebrow" id="holdings-title">
					Spot holdings
				</h2>
				<span className="cap">Value = total × spot last</span>
			</div>
			<div className="scroll-x">
				<table className="dt dt--holdings" aria-labelledby="holdings-title">
					<Head columns={COLUMNS} />
					<tbody>
						{props.accounts.map((a) => (
							<AccountHoldings key={a.id} account={a} />
						))}
					</tbody>
				</table>
			</div>
		</section>
	);
}

function AccountHoldings({ account }: { account: AccountSummary }) {
	const data = useDeck((s) => s.data[account.id]);
	const connection = useDeck((s) => s.connection);
	const rows = useMemo(
		() => (data === undefined ? [] : spotBalances(data)),
		[data],
	);
	const stale = isStale(connection, account, data !== undefined);
	return (
		<>
			<GroupRow account={account} stale={stale} span={COLUMNS.length} />
			{data === undefined ? (
				<PendingRow account={account} columns={COLUMNS} />
			) : rows.length === 0 ? (
				<EmptyRow
					account={account}
					span={COLUMNS.length}
					message="No spot holdings"
					stale={stale}
					fetchedAt={data.fetchedAt}
				/>
			) : (
				rows.map((b) => (
					<HoldingRow
						key={b.asset}
						account={account}
						balance={b}
						stale={stale}
					/>
				))
			)}
		</>
	);
}

/** Selects its own pair's price, so a tick re-renders only this row. */
function HoldingRow(props: {
	account: AccountSummary;
	balance: Balance;
	stale: boolean;
}) {
	const { account, balance } = props;
	const last = useDeck(
		(s) =>
			s.prices[
				marketKey(account.environment, usdtPair(account.venue, balance.asset))
			],
	);
	const cost = useDeck((s) => s.data[account.id]?.averageCosts[balance.asset]);
	return (
		<tr className="dt-row" data-account={account.id}>
			<td>
				<span className="row row--3 row--nowrap">
					<span className="sym sym--sm">{balance.asset}</span>
					{props.stale && <Stale />}
				</span>
			</td>
			<td className="end">
				<Num value={balance.total} />
			</td>
			<td className="end">
				<Num value={holdingValue(balance.asset, balance.total, last)} />
			</td>
			<td className="end">
				<Num value={cost ?? null} />
			</td>
		</tr>
	);
}
