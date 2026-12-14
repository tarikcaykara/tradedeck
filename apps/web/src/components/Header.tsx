import { Fragment, useMemo } from "react";
import { headerTicker } from "../state/derive.ts";
import { useDeck } from "../state/store.ts";
import { Env } from "./bits.tsx";

export function Header() {
	const prices = useDeck((s) => s.prices);
	const connection = useDeck((s) => s.connection);
	const hasAccounts = useDeck((s) => s.accounts !== null);
	const { ticker, environment } = useMemo(() => headerTicker(prices), [prices]);
	const [first, ...more] = ticker;
	return (
		<header className="app__header">
			<h1 className="brand">tradedeck</h1>
			<span className="cap app__host">{window.location.hostname}</span>
			{first !== undefined && (
				<div className="ticker">
					<span className="cap">Spot last</span>
					{environment === "demo" && <Env environment="demo" />}
					<span className="mono t-sm t-2">{first.symbol}</span>
					<span className="num ticker__px">{first.price}</span>
					{more.length > 0 && (
						<span className="ticker__more">
							{more.map((t) => (
								<Fragment key={t.symbol}>
									<span className="mono t-sm t-2">{t.symbol}</span>
									<span className="num ticker__px">{t.price}</span>
								</Fragment>
							))}
						</span>
					)}
				</div>
			)}
			{connection !== "open" && hasAccounts && (
				<p className="notice notice--warn w-full" role="status">
					Lost the connection to the tradedeck server. Showing last values;
					reconnecting…
				</p>
			)}
		</header>
	);
}
