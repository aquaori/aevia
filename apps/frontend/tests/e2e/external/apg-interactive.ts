import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { PNG } from "pngjs";
import type { Page } from "playwright";
import { captureCanvasSample, measureInk, waitForCanvasChange } from "./canvas-observer";
import { createRoomWithUsers, joinRoom } from "./protocol-driver";
import { drawLine, openRoomPage, pressUndo, readPageDiagnostics } from "./ui-driver";
import type { SuiteContext } from "./types";

const timeout = 15000;
const roomMenu = (page: Page) => page.getByRole("button", { name: "更多房间菜单", exact: true });
const command = (page: Page, id: string) => page.locator('[data-apg-command="aevia.' + id + '"]');

async function runTool(page: Page, id: string, item?: string) {
	const target = command(page, id);
	const more = page.getByTitle("形状与内容", { exact: true });
	if (await more.getAttribute("aria-expanded") !== "true") await more.click({ timeout });
	if (item && !await target.isVisible()) await page.locator('[data-apg-toolbar-item="aevia.' + item + '"]').click({ timeout });
	await target.click({ timeout });
}

async function withPeers(context: SuiteContext, caseId: string, test: (a: Page, b: Page, joinLate: () => Promise<Page>) => Promise<void>) {
	const { roomId, users } = await createRoomWithUsers(context.config, ["ApgAuthor", "ApgPeer"]);
	const clients: Awaited<ReturnType<typeof openRoomPage>>[] = [];
	const open = async (user: typeof users[number]) => {
		const client = await openRoomPage(context.browser, context.config, user);
		clients.push(client);
		return client.page;
	};
	try {
		await test(await open(users[0]!), await open(users[1]!), async () =>
			open(await joinRoom(context.config, roomId, "ApgLate")));
		return { status: "passed" as const, failureType: "none" as const, metrics: {} };
	} catch (error) {
		const dir = path.join(context.artifactRoot, caseId);
		mkdirSync(dir, { recursive: true });
		await Promise.all(clients.map(async ({ page }, index) => {
			await page.screenshot({ path: path.join(dir, "failure-" + index + ".png"), timeout: 2000 }).catch(() => undefined);
			writeFileSync(path.join(dir, "browser-" + index + ".json"), JSON.stringify(readPageDiagnostics(page), null, 2));
		}));
		throw error;
	} finally {
		await Promise.all(clients.map(client => client.close()));
	}
}

export const runApgOverlays = (context: SuiteContext) => withPeers(context, "apg-overlays", async (a, b) => {
	await runTool(a, "cursor-chat:chat");
	await a.getByText("点击画布任意位置放置评论气泡", { exact: true }).waitFor({ timeout });
	await a.mouse.click(440, 320);
	const input = a.getByPlaceholder("输入评论内容… (Enter 发布)");
	await input.fill("Review the first draft", { timeout });
	await input.press("Enter");
	await b.getByText("Review the first draft", { exact: true }).waitFor({ timeout });

	const roi = { x: 320, y: 360, width: 450, height: 145 };
	const overlay = { roi, includeOverlay: true, timeoutMs: 5000, minDiffRatio: 0.002 };
	for (const [id, item] of [
		["laser-pointer:toggle-laser", undefined],
		["cursor-reactions:burst-celebrate", "cursor-reactions:reactions-tray"],
		["spotlight:toggle-spotlight", undefined],
	] as const) {
		const before = await captureCanvasSample(b, roi, { includeOverlay: true });
		await runTool(a, id, item);
		await Promise.all([
			waitForCanvasChange(b, before, overlay),
			drawLine(a, 360, 405, 690, 430, 16),
		]);
		await a.keyboard.press("Escape");
	}
	const inkRoi = { x: 345, y: 391, width: 370, height: 57 };
	const beforeInk = await captureCanvasSample(b, inkRoi);
	await a.keyboard.press("p");
	await drawLine(a, 360, 440, 690, 420, 16);
	await waitForCanvasChange(b, beforeInk, { roi: inkRoi, timeoutMs: timeout });
});

export const runApgActivities = (context: SuiteContext) => withPeers(context, "apg-activities", async (a, b, joinLate) => {
	await runTool(a, "studio-timer:timer-setup");
	await a.getByPlaceholder("例如：首页方案头脑风暴").fill("Design review", { timeout });
	await a.getByRole("button", { name: "悬挂倒计时吊钟" }).click({ timeout });
	await b.getByTestId("studio-timer-plaque").getByText("Design review").waitFor({ timeout });

	await runTool(a, "dot-voting:vote-setup");
	await a.getByPlaceholder("例如：选出最赞的三个方案").fill("Pick a sketch", { timeout });
	await a.getByRole("button", { name: "发起投票并在工具栏启用投票工具" }).click({ timeout });
	const dots = b.getByTestId("dot-vote-plaque");
	await dots.getByText("Pick a sketch").waitFor({ timeout });
	assert.equal(await dots.getByRole("button", { name: "结束", exact: true }).count(), 0);
	await dots.getByRole("button", { name: "开始贴点" }).click({ timeout });
	await b.mouse.click(600, 400);
	await a.getByTestId("dot-vote-plaque").getByText(/共 1 枚贴点/).waitFor({ timeout });

	await runTool(a, "poll-voting:poll-setup");
	await a.getByPlaceholder("例如：下周分享会选哪个主题？").fill("Choose a direction", { timeout });
	await a.getByPlaceholder("选项 A", { exact: true }).fill("Keep", { timeout });
	await a.getByPlaceholder("选项 B", { exact: true }).fill("Revise", { timeout });
	await a.getByRole("button", { name: "悬挂顶部投票（投后锁定并揭晓比例）" }).click({ timeout });
	const poll = (page: Page) => page.getByTestId("option-poll-card");
	await Promise.all([
		poll(a).getByRole("button", { name: "Keep" }).click({ timeout }),
		poll(b).getByRole("button", { name: "Revise" }).click({ timeout }),
	]);
	for (const page of [a, b]) await poll(page).getByText("已投 · 共 2 人参与").waitFor({ timeout });

	const late = await joinLate();
	await late.getByTestId("studio-timer-plaque").getByText("Design review").waitFor({ timeout });
	await late.getByTestId("dot-vote-plaque").getByText(/共 1 枚贴点/).waitFor({ timeout });
	await poll(late).getByText("Choose a direction").waitFor({ timeout });
	assert.equal(await poll(b).getByRole("button", { name: "结束选项投票" }).count(), 0);
	await poll(a).getByRole("button", { name: "结束选项投票" }).click({ timeout });
	await a.getByTestId("dot-vote-plaque").getByRole("button", { name: "结束", exact: true }).click({ timeout });
	await a.getByRole("button", { name: "停止倒计时" }).click({ timeout });
	for (const id of ["studio-timer-plaque", "dot-vote-plaque", "option-poll-card"]) {
		await late.getByTestId(id).waitFor({ state: "hidden", timeout });
	}
});

export const runApgStudio = (context: SuiteContext) => withPeers(context, "apg-studio", async (a, b) => {
	const ink = { x: 40, y: 490, width: 120, height: 105 };
	const template = { x: 185, y: 125, width: 900, height: 450 };
	const baseline = await captureCanvasSample(b, ink);
	await a.getByRole("button", { name: "画笔工具", exact: true }).waitFor({ timeout });
	await a.keyboard.press("p");
	await drawLine(a, 55, 515, 140, 562, 14);
	const { sample: preexisting } = await waitForCanvasChange(b, baseline, { roi: ink, timeoutMs: timeout }).catch(error => { throw new Error("Initial pen stroke missing from peer canvas", { cause: error }); });
	const empty = await captureCanvasSample(b, template);
	const authorEmpty = await captureCanvasSample(a, template);
	await runTool(a, "board-templates:swot", "board-templates:board-templates-menu");
	await waitForCanvasChange(a, authorEmpty, { roi: template, timeoutMs: timeout }).catch(error => { throw new Error("SWOT template missing from author canvas", { cause: error }); });
	const { sample: inserted } = await waitForCanvasChange(b, empty, { roi: template, timeoutMs: timeout }).catch(error => { throw new Error("SWOT template missing from peer canvas", { cause: error }); });
	await pressUndo(a);
	await waitForCanvasChange(b, inserted, { roi: template, timeoutMs: timeout });
	assert.equal(measureInk(empty, await captureCanvasSample(b, template)).coverage, 0, "SWOT undo must remove the whole batch");
	assert.equal(measureInk(preexisting, await captureCanvasSample(b, ink)).coverage, 0, "SWOT undo must preserve the earlier stroke");

	await runTool(a, "blueprint-guides:toggle-thirds", "blueprint-guides:blueprint-guides-menu");
	const grid = (page: Page) => page.getByTestId("design-guides-overlay").locator("svg:has(line[x1='33.333%'])");
	await grid(a).waitFor({ timeout });
	assert.equal(await grid(b).count(), 0);
	await runTool(a, "blueprint-guides:clear-guides", "blueprint-guides:blueprint-guides-menu");
	await grid(a).waitFor({ state: "detached", timeout });

	await runTool(a, "snapshot-compare:capture", "snapshot-compare:snapshot-compare-menu");
	await a.getByTestId("snapshot-compare-bar").waitFor({ timeout });
	await runTool(a, "snapshot-compare:toggle-compare", "snapshot-compare:snapshot-compare-menu");
	await a.getByTestId("snapshot-compare-curtain").waitFor({ timeout });
	assert.equal(await b.getByTestId("snapshot-compare-curtain").count(), 0);
	await a.getByTestId("snapshot-compare-bar").getByRole("button", { name: "清除快照", exact: true }).click({ timeout });

	await roomMenu(a).click({ timeout });
	await command(a, "studio-export:open-export-studio").click({ timeout });
	const modal = a.getByTestId("export-studio-modal");
	await modal.getByRole("button", { name: "1x", exact: true }).click({ timeout });
	const [download] = await Promise.all([
		a.waitForEvent("download", { timeout }),
		modal.getByRole("button", { name: /^导出.*\(PNG\)$/ }).click({ timeout }),
	]);
	const output = await download.path();
	assert.ok(output);
	const image = PNG.sync.read(readFileSync(output));
	assert.deepEqual([image.width, image.height], [1280, 720]);
	let inkPixels = 0;
	for (let y = ink.y; y < ink.y + ink.height; y++) {
		for (let x = ink.x; x < ink.x + ink.width; x++) {
			const offset = (image.width * y + x) * 4;
			if (image.data[offset + 3]! > 200 && image.data[offset]! < 100) inkPixels++;
		}
	}
	assert.ok(inkPixels > 50, "Export dropped the preexisting stroke");
});
