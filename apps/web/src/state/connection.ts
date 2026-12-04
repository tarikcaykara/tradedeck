/**
 * The `/ws` connection (docs/architecture.md §7): every message is parsed
 * with the core protocol schema before it reaches the store; one that fails
 * is logged and dropped. The connection counts as open once the snapshot
 * the server sends on connect has replaced the state, so old rows never
 * pass as current. A closed socket reconnects with a doubling delay up to
 * 10 s.
 */
import { ServerMessageSchema } from "@tradedeck/core";
import type { StoreApi } from "zustand/vanilla";
import type { DeckState } from "./store.ts";

const MAX_RETRY_MS = 10_000;

/** The server's WebSocket URL on the page's own host. */
export function wsUrl(loc: { protocol: string; host: string }): string {
	return `${loc.protocol === "https:" ? "wss:" : "ws:"}//${loc.host}/ws`;
}

/** Connects until the returned stop function is called. */
export function connectDeck(opts: {
	url: string;
	store: StoreApi<DeckState>;
	WebSocket?: new (url: string) => WebSocket;
	setTimeout?: (fn: () => void, ms: number) => unknown;
	log?: (line: string) => void;
}): () => void {
	const Socket = opts.WebSocket ?? globalThis.WebSocket;
	const schedule =
		opts.setTimeout ??
		((fn: () => void, ms: number) => globalThis.setTimeout(fn, ms));
	const log = opts.log ?? ((line: string) => console.warn(line));
	const { setConnection, apply } = opts.store.getState();
	let attempt = 0;
	let stopped = false;
	let socket: WebSocket | null = null;

	function onMessage(e: MessageEvent): void {
		let json: unknown;
		try {
			json = JSON.parse(String(e.data));
		} catch (err) {
			log(
				`dropped an invalid server message: ${err instanceof Error ? err.message : String(err)}`,
			);
			return;
		}
		const parsed = ServerMessageSchema.safeParse(json);
		if (parsed.success) {
			apply(parsed.data);
			if (parsed.data.type === "snapshot") setConnection("open");
			return;
		}
		const issue = parsed.error.issues[0];
		log(
			`dropped an invalid server message: ${issue?.path.join(".") ?? ""} ${issue?.message ?? ""}`,
		);
	}

	function connect(): void {
		// A reconnect timer may still fire after stop().
		if (stopped) return;
		const ws = new Socket(opts.url);
		socket = ws;
		ws.addEventListener("open", () => {
			attempt = 0;
		});
		ws.addEventListener("message", onMessage);
		ws.addEventListener("close", () => {
			if (stopped || socket !== ws) return;
			setConnection("closed");
			schedule(connect, Math.min(MAX_RETRY_MS, 1000 * 2 ** attempt));
			attempt++;
		});
	}

	connect();
	return () => {
		stopped = true;
		socket?.close();
	};
}
