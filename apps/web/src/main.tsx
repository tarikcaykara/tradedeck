import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { connectDeck, wsUrl } from "./state/connection.ts";
import { deck } from "./state/store.ts";

const root = document.getElementById("root");
if (root === null) throw new Error("tradedeck: #root is missing");

connectDeck({ url: wsUrl(window.location), store: deck });
createRoot(root).render(
	<StrictMode>
		<App />
	</StrictMode>,
);
