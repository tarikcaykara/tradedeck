import type { AccountStatus, AccountSummary } from "@tradedeck/core";
import { futuresUsdt, isStale } from "../state/derive.ts";
import { clock } from "../state/format.ts";
import { useDeck } from "../state/store.ts";
import { Env, Lock, Num, Stale, Status } from "./bits.tsx";

export function AccountRail() {
	const accounts = useDeck((s) => s.accounts);
	return (
		<nav className="rail" aria-label="Accounts">
			<h2 className="eyebrow rail__title">
				Accounts ·{" "}
				<Num value={accounts === null ? null : String(accounts.length)} />
			</h2>
			{accounts?.length === 0 && <p className="cap">None yet.</p>}
			{accounts?.map((a) => (
				<AccountChip key={a.id} account={a} />
			))}
		</nav>
	);
}

/** Why the chip's values are missing or may be old; `null` when current. */
function chipNote(status: AccountStatus, hasData: boolean): string | null {
	if (!hasData) {
		return status === "down"
			? "No snapshot yet. Check the server log."
			: "Waiting for first snapshot";
	}
	if (status === "live") return null;
	if (status === "down") return "Connection lost. Showing last values.";
	return "Showing last values until resync completes";
}

function AccountChip({ account }: { account: AccountSummary }) {
	const data = useDeck((s) => s.data[account.id]);
	const connection = useDeck((s) => s.connection);
	const note = chipNote(account.status, data !== undefined);
	return (
		<article
			className="card card--tight acct focusable"
			aria-label={`${account.label}, ${account.environment}, ${account.status}`}
			data-account={account.id}
		>
			<div className="row row--3 row--nowrap">
				<Env environment={account.environment} />
				<span className="acct__label ellipsis">{account.label}</span>
			</div>
			<div className="row row--3">
				<Status status={account.status} />
				{isStale(connection, account, data !== undefined) && <Stale />}
			</div>
			<div className="acct__detail">
				{note !== null && <span className="cap">{note}</span>}
				<div className="row row--between">
					<span className="cap">Snapshot</span>
					<Num value={data === undefined ? null : clock(data.fetchedAt)} />
				</div>
				<div className="row row--between">
					<span className="cap">Futures USDT</span>
					<Num value={data === undefined ? null : futuresUsdt(data)} />
				</div>
				<span className="cap">
					<Num
						value={
							data === undefined
								? null
								: String(Object.keys(data.positions).length)
						}
					/>{" "}
					positions ·{" "}
					<Num
						value={
							data === undefined
								? null
								: String(Object.keys(data.orders).length)
						}
					/>{" "}
					orders
				</span>
				{account.environment === "live" && (
					<div className="notice notice--live">
						<Lock />
						<span>Read-only. Order actions disabled.</span>
					</div>
				)}
			</div>
		</article>
	);
}
