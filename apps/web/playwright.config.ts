import { defineConfig, devices } from "@playwright/test";

const { CI } = process.env;

/**
 * End-to-end journeys (docs/architecture.md §11) in Chromium against
 * `apps/server/e2e/harness.ts`: the real server on the Demo recordings and a
 * local fake venue, serving the built web app. One worker: the journeys share
 * the harness, and the stale journey changes it.
 */
export default defineConfig({
	testDir: "e2e",
	testMatch: /.*\.e2e\.ts$/,
	workers: 1,
	fullyParallel: false,
	forbidOnly: CI !== undefined,
	retries: 0,
	timeout: 30_000,
	expect: { timeout: 10_000 },
	reporter: "list",
	use: {
		baseURL: "http://127.0.0.1:8791",
		trace: "retain-on-failure",
	},
	projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
	webServer: {
		command: "bun ../server/e2e/harness.ts",
		url: "http://127.0.0.1:8791/api/state",
		reuseExistingServer: false,
		timeout: 30_000,
	},
});
