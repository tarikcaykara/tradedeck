import { useDeck, type View } from "../state/store.ts";

const TABS: readonly { view: View; label: string }[] = [
	{ view: "accounts", label: "Accounts" },
	{ view: "positions", label: "Positions" },
	{ view: "orders", label: "Orders" },
	{ view: "holdings", label: "Holdings" },
];

/** Phone sections; hidden from 768 px, where every section shows. */
export function TabBar() {
	const view = useDeck((s) => s.view);
	const setView = useDeck((s) => s.setView);
	return (
		<nav className="tabbar" aria-label="Sections">
			{TABS.map((t) => (
				<button
					key={t.view}
					type="button"
					className="tab"
					aria-current={view === t.view ? "page" : undefined}
					onClick={() => setView(t.view)}
				>
					{t.label}
				</button>
			))}
		</nav>
	);
}
