/**
 * Records Binance Demo responses for the adapter's recorded-response tests:
 * `bun run record:binance`. Demo only — a live account's data must never
 * enter the public repo. The credential is read from hidden prompts, lives in
 * this process only, and is gone when it exits (hard rule 1).
 */
import { intro, log, note, outro, select } from "@clack/prompts";
import type { Credential } from "@tradedeck/core";
import { answer, readCredential } from "./prompts.ts";
import { recordScenario } from "./recorder.ts";

const OUT_DIR = new URL(
	"../../../../packages/binance/__recordings__/demo/",
	import.meta.url,
);

async function record(credential: Credential, scenario: string) {
	const lines = await recordScenario({
		credential,
		scenario,
		outDir: OUT_DIR,
		onWarn: (message) => log.warn(message),
	});
	note(
		lines.join("\n"),
		`Recorded "${scenario}" → packages/binance/__recordings__/demo/${scenario}/`,
	);
}

intro("tradedeck — record Binance Demo responses");
log.warn("Demo only. Never enter a live API key here.");
const scenario = answer(
	await select({
		message:
			"Scenario to record (replaces packages/binance/__recordings__/demo/<scenario>/)",
		options: [
			{
				value: "oneway",
				hint: "Futures in One-way Mode with the positions and orders described in docs/venues/binance.md, Recordings",
			},
			{
				value: "hedge",
				hint: "First close every futures position and order, switch Demo futures to Hedge Mode, open a BTCUSDT LONG and a SHORT, and put a TP on one",
			},
			{
				value: "fills",
				hint: "First on demo.binance.com: spot MARKET buy BTC for 10 USDT, then MARKET sell BTC for a Total of 6 USDT (spot's minimum is 5 USDT); futures MARKET buy BTCUSDT 0.005 (the order form asks for a notional of at least 180 USDT), then close it with a MARKET sell",
			},
		],
	}),
);
const credential = await readCredential();
await record(credential, scenario);
outro("Done. Now delete this API key on demo.binance.com.");
process.exit(0);
