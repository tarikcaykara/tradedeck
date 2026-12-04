import { AccountRail } from "./components/AccountRail.tsx";
import { Header } from "./components/Header.tsx";
import { Holdings } from "./components/Holdings.tsx";
import { NoAccounts } from "./components/NoAccounts.tsx";
import { Orders } from "./components/Orders.tsx";
import { Positions } from "./components/Positions.tsx";
import { TabBar } from "./components/TabBar.tsx";
import { useDeck } from "./state/store.ts";

export function App() {
	const view = useDeck((s) => s.view);
	return (
		<div className="app" data-view={view}>
			<Header />
			<div className="app__body">
				<AccountRail />
				<main className="main">
					<Main />
				</main>
			</div>
			<TabBar />
		</div>
	);
}

function Main() {
	const accounts = useDeck((s) => s.accounts);
	const connection = useDeck((s) => s.connection);
	if (accounts === null) {
		return (
			<div className="empty empty--panel">
				<p className="t-2">
					{connection === "closed" ? (
						<>
							Cannot reach the tradedeck server. Start it with{" "}
							<span className="mono">bun run server</span> or{" "}
							<span className="mono">bun run dev</span>; retrying…
						</>
					) : (
						"Connecting to the tradedeck server…"
					)}
				</p>
			</div>
		);
	}
	if (accounts.length === 0) return <NoAccounts />;
	return (
		<>
			<Positions accounts={accounts} />
			<Orders accounts={accounts} />
			<Holdings accounts={accounts} />
		</>
	);
}
