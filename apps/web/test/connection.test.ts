import { describe, expect, test } from "bun:test";
import { connectDeck, wsUrl } from "../src/state/connection.ts";
import { createDeckStore } from "../src/state/store.ts";
import { ONEWAY, snapshot } from "./fixtures.ts";

type Listener = (e: { data?: unknown }) => void;

/** A socket the test drives; `connectDeck` sees only the members it uses. */
class FakeSocket {
	static created: FakeSocket[] = [];
	readonly listeners = new Map<string, Listener[]>();
	closed = false;
	constructor(readonly url: string) {
		FakeSocket.created.push(this);
	}
	addEventListener(type: string, fn: Listener): void {
		this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
	}
	close(): void {
		this.closed = true;
	}
	emit(type: string, e: { data?: unknown } = {}): void {
		for (const fn of this.listeners.get(type) ?? []) fn(e);
	}
}

function setup() {
	FakeSocket.created = [];
	const store = createDeckStore();
	const timers: Array<{ fn: () => void; ms: number }> = [];
	const logs: string[] = [];
	const stop = connectDeck({
		url: "ws://127.0.0.1:8790/ws",
		store,
		WebSocket: FakeSocket as unknown as new (url: string) => WebSocket,
		setTimeout: (fn, ms) => timers.push({ fn, ms }),
		log: (line) => logs.push(line),
	});
	const socket = () => {
		const s = FakeSocket.created.at(-1);
		if (s === undefined) throw new Error("no socket");
		return s;
	};
	return { store, timers, logs, stop, socket };
}

describe("connectDeck", () => {
	const SNAPSHOT = JSON.stringify({
		type: "snapshot",
		state: {
			accounts: [ONEWAY],
			instruments: [],
			snapshots: [snapshot(ONEWAY.id)],
			averageCosts: [],
		},
	});

	test("the first snapshot is applied and opens the connection", () => {
		const { store, socket } = setup();
		expect(store.getState().connection).toBe("connecting");
		socket().emit("open");
		expect(store.getState().connection).toBe("connecting");
		socket().emit("message", { data: SNAPSHOT });
		expect(store.getState().connection).toBe("open");
		expect(store.getState().accounts).toEqual([ONEWAY]);
		expect(store.getState().data[ONEWAY.id]).toBeDefined();
	});

	test("after a drop, old rows stay stale until the new snapshot lands", () => {
		const { store, timers, socket } = setup();
		socket().emit("open");
		socket().emit("message", { data: SNAPSHOT });
		socket().emit("close");
		timers[0]?.fn();
		socket().emit("open");
		expect(store.getState().connection).toBe("closed");
		socket().emit("message", { data: SNAPSHOT });
		expect(store.getState().connection).toBe("open");
	});

	test("an invalid message is logged and changes nothing", () => {
		const { store, logs, socket } = setup();
		socket().emit("open");
		const before = store.getState();
		socket().emit("message", { data: "{not json" });
		socket().emit("message", {
			data: JSON.stringify({ type: "balance", balance: { asset: 1 } }),
		});
		expect(store.getState()).toBe(before);
		expect(logs).toHaveLength(2);
		expect(logs[0]).toStartWith("dropped an invalid server message:");
		expect(logs[1]).toStartWith(
			"dropped an invalid server message: balance.accountId",
		);
	});

	test("close reconnects with a doubling delay, reset by an open", () => {
		const { store, timers, socket } = setup();
		socket().emit("close");
		expect(store.getState().connection).toBe("closed");
		expect(timers.map((t) => t.ms)).toEqual([1000]);
		timers[0]?.fn();
		expect(FakeSocket.created).toHaveLength(2);
		socket().emit("close");
		expect(timers.map((t) => t.ms)).toEqual([1000, 2000]);
		timers[1]?.fn();
		socket().emit("open");
		socket().emit("close");
		expect(timers.map((t) => t.ms)).toEqual([1000, 2000, 1000]);
	});

	test("stop closes the socket and prevents any reconnect", () => {
		const { timers, stop, socket } = setup();
		const first = socket();
		first.emit("close");
		stop();
		timers[0]?.fn();
		expect(FakeSocket.created).toEqual([first]);
		expect(first.closed).toBe(true);
	});

	test("stop on an open socket schedules nothing", () => {
		const { timers, stop, socket } = setup();
		socket().emit("open");
		stop();
		socket().emit("close");
		expect(timers).toEqual([]);
	});
});

describe("wsUrl", () => {
	test("follows the page's scheme and host", () => {
		expect(wsUrl({ protocol: "http:", host: "127.0.0.1:8790" })).toBe(
			"ws://127.0.0.1:8790/ws",
		);
		expect(wsUrl({ protocol: "https:", host: "example.test" })).toBe(
			"wss://example.test/ws",
		);
	});
});
