import { useEffect, useState } from "react";
import { Status } from "./bits.tsx";

const COMMAND =
	"bun run cli -- keys add --venue binance --env demo --label <label>";

/** Accounts are added only in the terminal (hard rule 1); this says how. */
export function NoAccounts() {
	const [copied, setCopied] = useState(false);
	useEffect(() => {
		if (!copied) return;
		const timer = setTimeout(() => setCopied(false), 2000);
		return () => clearTimeout(timer);
	}, [copied]);
	return (
		<div className="empty empty--panel">
			<h2 className="title">No accounts yet</h2>
			<p className="t-2">
				tradedeck adds accounts only from the terminal, never from this screen.
				Run this in the project folder:
			</p>
			<div className="code row row--between">
				<span className="ellipsis">{COMMAND}</span>
				<button
					type="button"
					className="btn"
					onClick={() => {
						// On a rejection the command stays visible and selectable.
						navigator.clipboard.writeText(COMMAND).then(
							() => setCopied(true),
							() => undefined,
						);
					}}
				>
					{copied ? "Copied" : "Copy"}
				</button>
			</div>
			<p className="cap">
				Use --env live with a read-only key for a live account. The command
				prints a public key to register on Binance, then asks for the API key.
				Restart the server afterwards; the account appears here as{" "}
				<Status status="connecting" />.
			</p>
		</div>
	);
}
