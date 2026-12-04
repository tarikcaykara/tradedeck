/** Rows shared by the orders and holdings tables. */
import type { AccountSummary } from "@tradedeck/core";
import { clock } from "../state/format.ts";
import { Env, Num, Stale, Status } from "./bits.tsx";

export interface Column {
	/** Header text. */
	name: string;
	/** Right-aligned numbers. */
	end?: boolean;
}

/** The account's heading row: its label, status when not live, and STALE. */
export function GroupRow(props: {
	account: AccountSummary;
	stale: boolean;
	span: number;
}) {
	const { account } = props;
	return (
		<tr className="dt-group" data-account={account.id}>
			<td colSpan={props.span}>
				<span className="row row--3">
					<Env environment={account.environment} />
					<span>{account.label}</span>
					{account.status !== "live" && <Status status={account.status} />}
					{props.stale && <Stale />}
				</span>
			</td>
		</tr>
	);
}

/** An account without a snapshot: the reason, then "—" in every column. */
export function PendingRow(props: {
	account: AccountSummary;
	columns: readonly Column[];
}) {
	const [, ...rest] = props.columns;
	return (
		<tr className="dt-row" data-account={props.account.id}>
			<td className="cap">
				{props.account.status === "down"
					? "No snapshot yet"
					: "Waiting for first snapshot"}
			</td>
			{rest.map((c) => (
				<td key={c.name} className={c.end ? "end" : undefined}>
					<Num value={null} />
				</td>
			))}
		</tr>
	);
}

/** A snapshot without rows for this table. */
export function EmptyRow(props: {
	account: AccountSummary;
	span: number;
	message: string;
	stale: boolean;
	fetchedAt: number;
}) {
	return (
		<tr className="dt-row" data-account={props.account.id}>
			<td colSpan={props.span}>
				<span className="row row--3">
					<span className="empty__msg">{props.message}</span>
					{props.stale && <Stale />}
					<span className="cap">
						as of <span className="num">{clock(props.fetchedAt)}</span>
					</span>
				</span>
			</td>
		</tr>
	);
}

export function Head(props: { columns: readonly Column[] }) {
	return (
		<thead>
			<tr>
				{props.columns.map((c) => (
					<th key={c.name} className={c.end ? "end" : undefined}>
						{c.name}
					</th>
				))}
			</tr>
		</thead>
	);
}
