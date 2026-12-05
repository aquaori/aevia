import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import type { Page } from "playwright";
import { captureLabSnapshot, installLabRuntime, trackLabPage } from "./lab/install";
import { captureCanvasSample, waitForCanvasChange } from "./canvas-observer";
import { drawLine } from "./ui-driver";
import type { SuiteContext } from "./types";

export async function runEntryViews({ browser, config, artifactRoot }: SuiteContext) {
	const owner = await browser.newContext({ viewport: { width: 1280, height: 720 } });
	const guest = await browser.newContext({ viewport: { width: 390, height: 740 }, hasTouch: true });
	const timeout = 20000;
	const roomName = "Acceptance board";
	const password = "acceptance-room";
	const pages: Page[] = [];
	const artifacts: string[] = [];
	const watch = async (page: Page) => {
		pages.push(page);
		if (config.labEnabled) {
			await installLabRuntime(page);
			trackLabPage(page);
		}
		return page;
	};
	const capture = async (page: Page, name: string) => {
		const dir = path.join(artifactRoot, "entry-views");
		mkdirSync(dir, { recursive: true });
		const file = path.join(dir, name + ".png");
		await page.screenshot({ path: file, animations: "disabled" });
		artifacts.push(file);
	};
	try {
		const a = await watch(await owner.newPage());
		await a.goto(config.frontendUrl);
		const signIn = a.getByRole("button", { name: "登录 / 注册", exact: true }).first();
		await signIn.click({ timeout });
		await a.getByRole("dialog").getByRole("button", { name: "关闭", exact: true }).click({ timeout });
		assert.ok(await signIn.evaluate(button => button === document.activeElement));
		await signIn.press("Enter");
		const dialog = a.getByRole("dialog");
		await dialog.getByRole("button", { name: "还没有账号？注册" }).click({ timeout });
		await dialog.getByLabel("用户名").fill("entry-" + randomUUID().slice(0, 12));
		await dialog.getByLabel("密码", { exact: true }).fill("external-acceptance-password");
		await dialog.getByRole("button", { name: "注册并登录" }).click({ timeout });

		await a.getByLabel("新画布名称").fill(roomName, { timeout });
		await capture(a, "home-desktop");
		await a.getByTestId("toggle-create-advanced").click({ timeout });
		await a.getByPlaceholder("留空则受邀或凭号成员可直接进入").fill(password);
		const [created] = await Promise.all([
			a.waitForRequest(request => request.url().endsWith("/v2/rooms") && request.method() === "POST", { timeout }),
			a.getByTestId("create-room-submit").click({ timeout }),
		]);
		const { roomId } = created.postDataJSON() as { roomId: string };
		assert.match(roomId, /^\d{6}$/);
		await a.getByTestId("room-canvas").waitFor({ timeout });
		await a.getByRole("status").filter({ hasText: "正在准备画布" }).waitFor({ state: "hidden", timeout });

		await a.getByRole("button", { name: "邀请协作", exact: true }).click({ timeout });
		const [invited] = await Promise.all([
			a.waitForResponse(response => response.url().includes("/generate-share-token?") && response.ok(), { timeout }),
			a.getByRole("button", { name: "创建并复制链接" }).click({ timeout }),
		]);
		const { data: { inviteToken } } = await invited.json() as { data: { inviteToken: string } };
		assert.ok(inviteToken);
		await a.getByRole("button", { name: "关闭", exact: true }).click({ timeout });

		const b = await watch(await guest.newPage());
		await b.goto(config.frontendUrl + "/invite/expired-test-invitation");
		await b.getByText(/该邀请链接可能已过期/).waitFor({ timeout });
		await b.goto(config.frontendUrl + "/invite/" + encodeURIComponent(inviteToken));
		await b.getByText(roomName, { exact: true }).waitFor({ timeout });
		await b.getByPlaceholder("输入名字").fill("Invite participant");
		const passwordInput = b.getByPlaceholder("输入房间密码");
		await passwordInput.fill("wrong-password");
		await capture(b, "invite-narrow");
		await b.getByRole("button", { name: "加入协作画布" }).click({ timeout });
		await b.getByText("密码错误", { exact: true }).waitFor({ timeout });
		await passwordInput.fill(password);
		await passwordInput.press("Enter");

		await b.getByTestId("room-canvas").waitFor({ timeout });
		await b.getByRole("status").filter({ hasText: "正在准备画布" }).waitFor({ state: "hidden", timeout });
		const orientation = b.getByRole("heading", { name: "请旋转设备" });
		await orientation.waitFor({ timeout });
		await capture(b, "room-portrait");
		await b.setViewportSize({ width: 740, height: 390 });
		await orientation.waitFor({ state: "hidden", timeout });
		await b.getByRole("button", { name: "画笔工具", exact: true }).waitFor({ timeout });
		const roi = { x: 340, y: 225, width: 475, height: 230 };
		const guestRoi = { x: 195, y: 112, width: 280, height: 135 };
		const before = await captureCanvasSample(a, roi);
		const beforeGuest = await captureCanvasSample(b, guestRoi);
		const hitsBoard = await b.evaluate(() => document.elementFromPoint(220, 140)?.getAttribute("data-testid"));
		assert.equal(hitsBoard, "room-canvas", "First drawing point is covered by another control");
		await b.keyboard.press("p");
		await drawLine(b, 220, 140, 445, 230, 18);
		await waitForCanvasChange(b, beforeGuest, { roi: guestRoi, timeoutMs: 5000 });
		const changed = await waitForCanvasChange(a, before, { roi, timeoutMs: timeout, minDiffRatio: 0.001 });
		await capture(b, "room-narrow");

		await a.getByRole("button", { name: "更多房间菜单", exact: true }).click({ timeout });
		await a.getByTestId("header-open-plugins").click({ timeout });
		const templatePlugin = a.locator('[data-apg-plugin="aevia.board-templates"]');
		await templatePlugin.getByRole("switch", { name: /^在本房间禁用/ }).waitFor({ timeout });
		await capture(a, "plugins-desktop");
		await templatePlugin.getByRole("switch", { name: /^在本房间禁用/ }).click({ timeout });
		await b.getByText(/房主在本房间禁用了.*插件/).waitFor({ timeout });
		await templatePlugin.getByRole("switch", { name: /^在本房间启用/ }).click({ timeout });
		await b.getByText(/房主在本房间启用了.*插件/).waitFor({ timeout });
		return { artifacts, status: "passed" as const, failureType: "none" as const, metrics: { firstStrokeDiff: changed.diffRatio } };
	} catch (error) {
		await Promise.all(pages.map((page, index) => capture(page, "failure-" + index).catch(() => undefined)));
		throw error;
	} finally {
		if (config.labEnabled) await Promise.all(pages.map(page => captureLabSnapshot(page).catch(() => undefined)));
		await Promise.all([owner.close(), guest.close()]);
	}
}
