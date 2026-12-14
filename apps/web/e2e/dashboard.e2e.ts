import { expect, type Page, test } from "@playwright/test";

// Against apps/server/e2e/harness.ts: `live-readonly` has no credential and
// stays down; `demo-oneway` and `demo-hedge` replay the Demo recordings.

const VENUE = "http://127.0.0.1:8792";

const chip = (page: Page, account: string) =>
	page.locator(`.acct[data-account="${account}"]`);

/** Both Demo accounts have their snapshot. */
async function waitLive(page: Page): Promise<void> {
	for (const account of ["e2e-oneway", "e2e-hedge"]) {
		await expect(chip(page, account).locator(".status")).toHaveText("live");
	}
}

async function noSideScroll(page: Page): Promise<void> {
	const [scrollWidth, innerWidth] = await page.evaluate(() => [
		document.documentElement.scrollWidth,
		window.innerWidth,
	]);
	expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
}

/** The text of every cell of the table that is cut off. */
function clippedCells(page: Page, table: string): Promise<string[]> {
	return page
		.locator(`${table} td`)
		.evaluateAll((cells) =>
			cells
				.filter((td) => td.scrollWidth > td.clientWidth)
				.map((td) => td.textContent ?? ""),
		);
}

/** Waits until the one-way BTC holding has its value from the spot price. */
async function btcValued(page: Page): Promise<void> {
	await expect(
		page
			.locator('.dt--holdings .dt-row[data-account="e2e-oneway"]')
			.first()
			.locator("td")
			.nth(2),
	).not.toContainText("—");
}

async function openDesktop(page: Page): Promise<void> {
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto("/");
	await waitLive(page);
}

test("A: every account and its data at 1440", async ({ page }) => {
	await openDesktop(page);

	const live = chip(page, "e2e-live");
	await expect(live.locator(".env")).toHaveText("LIVE");
	await expect(live.locator(".status")).toHaveText("down");
	await expect(live.locator(".stale")).toHaveCount(0);
	await expect(live).toContainText("Read-only. Order actions disabled.");

	const futures = (account: string) =>
		chip(page, account).locator(".row--between", { hasText: "Futures USDT" });
	await expect(futures("e2e-oneway")).toContainText("4999.84383765");
	await expect(chip(page, "e2e-oneway")).toContainText(
		"2 positions · 3 orders",
	);
	await expect(futures("e2e-hedge")).toContainText("4998.26245962");
	await expect(chip(page, "e2e-hedge")).toContainText("2 positions · 2 orders");

	const card = (name: string) => page.getByRole("article", { name });
	const btc = card("BTCUSDT long, demo-oneway");
	for (const text of [
		"LONG",
		"7×",
		"Cross",
		"80345.2",
		"Take-profit market",
		"trigger 90000",
		"Stop market",
		"trigger 75000",
	]) {
		await expect(btc).toContainText(text);
	}
	await expect(btc.locator(".stat", { hasText: "Liq. price" })).toContainText(
		"—",
	);
	const eth = card("ETHUSDT short, demo-oneway");
	for (const text of ["SHORT", "3×", "Isolated", "3084.08915411"]) {
		await expect(eth).toContainText(text);
	}
	const hedgeLong = card("BTCUSDT long, demo-hedge");
	await expect(hedgeLong).toContainText("long side");
	await expect(hedgeLong).toContainText("trigger 80400.0");
	const hedgeShort = card("BTCUSDT short, demo-hedge");
	await expect(hedgeShort).toContainText("short side");
	await expect(hedgeShort).toContainText("No take-profit or stop-loss");
	await expect(card("live-readonly, down")).toContainText("No snapshot yet.");

	// Mark-price ticks reprice the position.
	await expect(btc.locator(".stat", { hasText: "Mark" })).toContainText(
		/80400\.[12]/,
	);
	await expect(btc.locator(".num--lg")).toHaveText(/^\+0\.(13176|132)$/);
	await expect(page.locator(".ticker")).toContainText("BTCUSDT");
	await expect(page.locator(".ticker")).toContainText(/8000[12]\.5/);

	for (const [account, note] of [
		["e2e-oneway", "+ 2 TP/SL orders shown on the position card"],
		["e2e-hedge", "+ 1 TP/SL order shown on the position card"],
	] as const) {
		const row = page.locator(`.dt--orders .dt-row[data-account="${account}"]`);
		await expect(row.locator("td")).toHaveText([
			/^BTCUSDT\s*Spot$/,
			"BUY",
			"Limit",
			"New",
			"0.00010000",
			/^0(\.0+)?$/,
			"50000.00000000",
			/—/,
			"No",
		]);
		await expect(
			page.locator(`.dt--orders .dt-note[data-account="${account}"]`),
		).toHaveText(note);
	}

	const holding = (asset: string) =>
		page
			.locator('.dt--holdings .dt-row[data-account="e2e-oneway"]')
			.filter({ has: page.locator(".sym", { hasText: asset }) });
	await expect(holding("BTC").locator("td").nth(1)).toHaveText("0.00011988");
	await expect(holding("USDT").locator("td")).toHaveText([
		"USDT",
		"4990.3673408",
		"4990.3673408",
		/—/,
	]);
	await expect(holding("USDC").locator("td").nth(1)).toHaveText("5000");
	// Valued once the BTCUSDT spot price arrives.
	await expect(holding("BTC").locator("td").nth(2)).not.toContainText("—");

	await expect(
		page.locator('[data-account="e2e-oneway"]', { hasText: "STALE" }),
	).toHaveCount(0);
});

test("B: a cut stream marks the account stale until it recovers", async ({
	page,
	request,
}) => {
	await openDesktop(page);
	const hedge = chip(page, "e2e-hedge");
	try {
		expect((await request.post(`${VENUE}/control/cut/hedge`)).status()).toBe(
			204,
		);
		await expect(hedge.locator(".status")).toHaveText(/^(resyncing|down)$/);
		await expect(hedge.locator(".stale")).toHaveText("STALE");
		const shown = page.locator(
			'[data-account="e2e-hedge"]:is(.acct, .card, .dt-row, .empty)',
		);
		expect(await shown.count()).toBeGreaterThan(0);
		for (const element of await shown.all()) {
			await expect(element).toContainText("STALE");
		}
		await expect(
			page.locator('[data-account="e2e-oneway"]', { hasText: "STALE" }),
		).toHaveCount(0);
	} finally {
		await request.post(`${VENUE}/control/restore/hedge`);
	}
	await expect(hedge.locator(".status")).toHaveText("live");
	await expect(
		page.locator('[data-account="e2e-hedge"]', { hasText: "STALE" }),
	).toHaveCount(0);
});

for (const [width, height] of [
	[390, 844],
	[360, 740],
] as const) {
	test(`C: phone sections at ${width} without sideways scroll`, async ({
		page,
	}) => {
		await page.setViewportSize({ width, height });
		await page.goto("/");
		await waitLive(page);
		const tabs = page.getByRole("navigation", { name: "Sections" });
		const tab = (name: string) => tabs.getByRole("button", { name });
		await expect(tabs).toBeVisible();
		await expect(tabs.getByRole("button")).toHaveCount(4);
		await expect(tab("Positions")).toHaveAttribute("aria-current", "page");
		await expect(page.locator(".sec--orders")).toBeHidden();
		await noSideScroll(page);

		await tab("Orders").click();
		await expect(page.locator(".sec--orders")).toBeVisible();
		await expect(page.locator(".sec--positions")).toBeHidden();
		await noSideScroll(page);
		expect(await clippedCells(page, ".dt--orders")).toEqual([]);

		await tab("Holdings").click();
		await expect(page.locator(".sec--holdings")).toBeVisible();
		await expect(page.locator(".sec--orders")).toBeHidden();
		await btcValued(page);
		await noSideScroll(page);
		expect(await clippedCells(page, ".dt--holdings")).toEqual([]);

		await tab("Accounts").click();
		await expect(page.locator("main")).toBeHidden();
		await expect(
			chip(page, "e2e-oneway").getByText("Snapshot", { exact: true }),
		).toBeVisible();
		await noSideScroll(page);
	});
}

test("D: open orders and holdings show in full at 1440", async ({ page }) => {
	await openDesktop(page);
	const scroller = page.locator(".sec--orders .scroll-x");
	await expect(
		page.locator('.dt--orders .dt-row[data-account="e2e-oneway"]'),
	).toHaveCount(1);
	expect(
		await scroller.evaluate((el) => el.scrollWidth <= el.clientWidth),
	).toBe(true);
	expect(await clippedCells(page, ".dt--orders")).toEqual([]);
	await btcValued(page);
	expect(await clippedCells(page, ".dt--holdings")).toEqual([]);
	const trigger = await page
		.locator(".dt--orders th", { hasText: "Trigger" })
		.boundingBox();
	const box = await scroller.boundingBox();
	expect(trigger).not.toBeNull();
	expect(box).not.toBeNull();
	if (trigger !== null && box !== null) {
		expect(trigger.x + trigger.width).toBeLessThanOrEqual(box.x + box.width);
	}
});

test("E: average cost shows only where the fills ledger covers the holding", async ({
	page,
}) => {
	await openDesktop(page);
	const avgCost = (asset: string) =>
		page
			.locator('.dt--holdings .dt-row[data-account="e2e-oneway"]')
			.filter({ has: page.locator(".sym", { hasText: asset }) })
			.locator("td")
			.nth(3);
	// The harness's BTCUSDT trade covers the holding; its USDCUSDT trade
	// covers 999 of 5000 USDC; USDT has no pair.
	await expect(avgCost("BTC")).toHaveText("80425.63");
	await expect(avgCost("USDC")).toContainText("—");
	await expect(avgCost("USDT")).toContainText("—");
});
