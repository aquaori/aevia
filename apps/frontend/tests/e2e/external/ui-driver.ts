import type { Browser, CDPSession, Page, WebSocket as PlaywrightWebSocket } from "playwright";
import type { BrowserPage, ExternalConfig, RoomUser } from "./types";
import { CANVAS_OBSERVER_INIT_SCRIPT, installCanvasObserver } from "./canvas-observer";
import { installPerformanceObserver } from "./performance-observer";
import { captureLabSnapshot, installLabRuntime, trackLabPage } from "./lab/install";

const pageSockets = new WeakMap<Page, Set<PlaywrightWebSocket>>();
const diagnostics = new WeakMap<Page, { errors: string[]; frames: object[] }>();

export const readPageDiagnostics = (page: Page) => diagnostics.get(page);

/** Subscribe before sending; count identities, not packets or visible ink. */
export const observeOperations = async (page: Page, ids: string[], timeoutMs: number) => {
    const session = await page.context().newCDPSession(page);
    await session.send("Network.enable");
    const pending = new Set(ids);
    let cancel!: () => void;
    const complete = new Promise<void>((resolve, reject) => {
        const cleanup = () => { clearTimeout(timer); session.off("Network.webSocketFrameReceived", onFrame); void session.detach().catch(() => {}); };
        const onFrame = ({ response }: { response: { opcode: number; payloadData: string } }) => {
            if (response.opcode !== 1) return;
            try {
                const msg = JSON.parse(response.payloadData);
                if (msg.type === "push-cmd") pending.delete(String(msg.data?.cmd?.id ?? msg.data?.id));
                if (pending.size === 0) { cleanup(); resolve(); }
            } catch { /* Non-command frames do not satisfy the operation oracle. */ }
        };
        const timer = setTimeout(() => { cleanup(); reject(new Error(`observer missing ${pending.size} operations`)); }, timeoutMs);
        cancel = () => { cleanup(); reject(new Error("operation observation cancelled")); };
        session.on("Network.webSocketFrameReceived", onFrame);
    });
    void complete.catch(() => {});
    return { complete, cancel };
};

export const observeUndoDispatch = (page: Page) => {
	const sockets = pageSockets.get(page);
	let sent = false;
	const onFrame = ({ payload }: { payload: string | Buffer }) => {
		if (typeof payload !== "string") return;
		try {
			const message = JSON.parse(payload) as { type?: string; data?: { cmd?: { sceneOperation?: { kind?: string; payload?: { enabled?: boolean } } } } };
			const operation = message.data?.cmd?.sceneOperation;
			if (message.type === "push-cmd" && operation?.kind === "history.toggle" && operation.payload?.enabled === false) sent = true;
		} catch { /* Ignore frames that are not JSON commands. */ }
	};
	for (const socket of sockets ?? []) socket.on("framesent", onFrame);
	return () => {
		for (const socket of sockets ?? []) socket.off("framesent", onFrame);
		return sockets?.size ? sent : null;
	};
};

export const waitForPageChangeComplete = (page: Page, timeoutMs = 10000): Promise<void> => {
	const sockets = pageSockets.get(page);
	if (!sockets?.size) return Promise.reject(new Error("page-change observer has no WebSocket"));
	return new Promise((resolve, reject) => {
		const cleanup = () => { clearTimeout(timer); for (const socket of sockets) socket.off("framereceived", onFrame); };
		const onFrame = ({ payload }: { payload: string | Buffer }) => {
			if (typeof payload !== "string") return;
			try {
				const message = JSON.parse(payload) as { type?: string };
				if (message.type === "page-change-complete" || message.type === "page-change-done") { cleanup(); resolve(); }
			} catch { /* Non-JSON WebSocket frames are not page-change events. */ }
		};
		const timer = setTimeout(() => { cleanup(); reject(new Error("page-change completion timeout")); }, timeoutMs);
		for (const socket of sockets) socket.on("framereceived", onFrame);
	});
};

export const ROOM_RENDER_MEASUREMENT_SCRIPT = (config: {
	timeoutMs: number;
	minNonBlankRatio: number;
	sampleSize: number;
	stableFrames: number;
	quietWindowMs: number;
	waitForCollectionStop: boolean;
	maxDiffRatio: number;
}) => `
(() => {
	const measurementConfig = ${JSON.stringify(config)};
	window.__externalRenderCollectionStopped = false;
	window.__externalRoomRenderMeasurement = (async () => {
		const startedAt = performance.now();
		const timeoutAt = startedAt + measurementConfig.timeoutMs;
		const waitFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
		while (performance.now() < timeoutAt) {
			if (
				window.__externalCanvasObserver &&
				document.querySelector('[data-testid="room-canvas"]')
			) {
				break;
			}
			await waitFrame();
		}
		if (!window.__externalCanvasObserver || !document.querySelector('[data-testid="room-canvas"]')) {
			throw new Error("room render measurement timeout: canvas observer unavailable");
		}
		const observer = window.__externalCanvasObserver;
		let firstNonBlankMs = null;
		let previous = observer.sample({ sampleSize: measurementConfig.sampleSize });
		let stableCount = 0;
		let stableSince = performance.now();
		let frames = 0;
		while (performance.now() < timeoutAt) {
			await waitFrame();
			frames += 1;
			const current = observer.sample({ sampleSize: measurementConfig.sampleSize });
			if (firstNonBlankMs === null && current.nonBlankRatio >= measurementConfig.minNonBlankRatio) {
				firstNonBlankMs = performance.now() - startedAt;
				stableSince = performance.now();
			}
			if (firstNonBlankMs !== null) {
				const diff = observer.diffRatio(previous.pixels, current.pixels, 8);
				if (diff <= measurementConfig.maxDiffRatio) {
					stableCount += 1;
					if (stableCount >= measurementConfig.stableFrames && performance.now() - stableSince >= measurementConfig.quietWindowMs && (!measurementConfig.waitForCollectionStop || window.__externalRenderCollectionStopped)) {
						return {
							firstNonBlankMs,
							visuallyStableMs: stableSince - startedAt,
							stabilityConfirmedMs: performance.now() - startedAt,
							frames,
							nonBlankRatio: current.nonBlankRatio,
						};
					}
				} else {
					stableCount = 0;
					stableSince = performance.now();
				}
			}
			previous = current;
		}
		throw new Error("room render measurement timeout: stable frame not reached");
	})();
})();
`;

const createRoomPage = async (browser: Browser, config: ExternalConfig) => {
	const launchContext = await browser.newContext({
		viewport: { width: 1280, height: 720 },
		recordVideo: undefined,
	});
	const page = await launchContext.newPage();
	const evidence = { errors: [] as string[], frames: [] as object[] };
	diagnostics.set(page, evidence);
	page.on("pageerror", error => evidence.errors.push(error.message));
	const sockets = new Set<PlaywrightWebSocket>();
	pageSockets.set(page, sockets);
	page.on("websocket", socket => {
		sockets.add(socket);
		socket.on("close", () => sockets.delete(socket));
		socket.on("framereceived", ({ payload }) => {
			if (typeof payload !== "string") return;
			try {
				const msg = JSON.parse(payload);
				evidence.frames.push({ at: performance.now(), type: msg.type, id: msg.data?.cmd?.id, roomSeq: msg.data?.roomSeq });
				if (evidence.frames.length > 256) evidence.frames.shift();
			} catch { /* Keep bounded metadata only, never duplicate geometry. */ }
		});
	});
	if (config.labEnabled) {
		// Must be registered before the first navigation so the lab runtime exists
		// before any application script runs.
		await installLabRuntime(page);
		trackLabPage(page);
	}
	await installPerformanceObserver(page);

	let client: CDPSession | null = null;
	if (config.cpuThrottle > 1) {
		client = await launchContext.newCDPSession(page);
		await client.send("Emulation.setCPUThrottlingRate", { rate: config.cpuThrottle });
	}

	return {
		page,
		client,
		close: async () => {
			if (config.labEnabled) {
				await captureLabSnapshot(page).catch(() => undefined);
			}
			await client?.detach().catch(() => undefined);
			await launchContext.close();
		},
	};
};

export const openRoomPage = async (
	browser: Browser,
	config: ExternalConfig,
	user: RoomUser,
	beforeNavigation?: (page: Page) => void | Promise<void>
): Promise<BrowserPage> => {
	const roomPage = await createRoomPage(browser, config);
	const { page } = roomPage;
	const errors: string[] = [];
	page.on("pageerror", error => errors.push(error.message));
	page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
	page.on("requestfailed", request => errors.push(request.url() + ": " + request.failure()?.errorText));
	try {
	await beforeNavigation?.(page);

	await page.goto(config.frontendUrl);
	await page.evaluate(({ token, userName, userId, expiresAt }: { token: string; userName: string; userId: string; expiresAt?: number | null }) => {
		sessionStorage.setItem("user", JSON.stringify({ token, sessionExpiresAt: expiresAt ?? null, userId, username: userName }));
		localStorage.setItem("wb_username", userName);
	}, { token: user.token, userName: user.userName, userId: user.userId, expiresAt: user.expiresAt ?? null });
	await page.goto(`${config.frontendUrl}/room`);
	await page.getByTestId("room-canvas").waitFor({ timeout: 30000 });
	await page.locator('[role="status"]').filter({ hasText: "正在准备画布" }).waitFor({ state: "hidden", timeout: 30000 });
	await installCanvasObserver(page);
	} catch (error) {
		const detail = await page.locator("body").innerText({ timeout: 1500 }).catch(() => "");
		const url = page.url();
		await roomPage.close().catch(() => {});
		throw new Error(String(error) + "\nRoom URL: " + url + "\nBrowser errors: " + errors.slice(-12).join("\n") + "\nPage: " + detail.slice(0, 1200), { cause: error });
	}

	return {
		page,
		close: async () => {
			await roomPage.close();
		},
	};
};

export const openMeasuredRoomPage = async (
	browser: Browser,
	config: ExternalConfig,
	user: RoomUser,
	beforeNavigation?: (page: Page) => Promise<void>,
	afterNavigation?: (page: Page) => Promise<void>
): Promise<BrowserPage & { initialRender: { firstNonBlankMs: number; visuallyStableMs: number; stabilityConfirmedMs: number; frames: number; nonBlankRatio: number } }> => {
	const roomPage = await createRoomPage(browser, config);
	const { page } = roomPage;

	await page.goto(config.frontendUrl);
	await page.evaluate(({ token, userName, userId, expiresAt }: { token: string; userName: string; userId: string; expiresAt?: number | null }) => {
		sessionStorage.setItem("user", JSON.stringify({ token, sessionExpiresAt: expiresAt ?? null, userId, username: userName }));
		localStorage.setItem("wb_username", userName);
	}, { token: user.token, userName: user.userName, userId: user.userId, expiresAt: user.expiresAt ?? null });
	await page.addInitScript({ content: CANVAS_OBSERVER_INIT_SCRIPT });
	await page.addInitScript({ content: ROOM_RENDER_MEASUREMENT_SCRIPT({
		timeoutMs: 60000,
		minNonBlankRatio: 0.0015,
		sampleSize: 96,
		stableFrames: 2,
		quietWindowMs: 500,
		waitForCollectionStop: true,
		maxDiffRatio: 0.0001,
	}) });
	await beforeNavigation?.(page);
	await page.goto(`${config.frontendUrl}/room`);
	const concurrentAction = afterNavigation?.(page);
	await page.getByTestId("room-canvas").waitFor({ timeout: config.caseTimeoutMs });
	await page.locator('[role="status"]').filter({ hasText: "正在准备画布" }).waitFor({ state: "hidden", timeout: config.caseTimeoutMs });
	await page.evaluate(() => document.fonts.ready);
	if (config.labEnabled) {
		await page.waitForFunction(() => {
			const marks = (window as unknown as { __AEVIA_LAB__?: { marks: { name: string; detail?: { reason?: string } }[] } }).__AEVIA_LAB__?.marks ?? [];
			return marks.some(mark => mark.name === "aevia.frame.first-paint") && marks.some(mark => mark.name === "aevia.frame.render-complete" && mark.detail?.reason === "init-stream-final");
		}, undefined, { timeout: config.caseTimeoutMs });
	}
	await page.evaluate(() => { (window as unknown as { __externalRenderCollectionStopped: boolean }).__externalRenderCollectionStopped = true; });
	await concurrentAction;
	const initialRender = await page.evaluate(
		() => (window as Window & { __externalRoomRenderMeasurement?: {
			firstNonBlankMs: number; visuallyStableMs: number; stabilityConfirmedMs: number; frames: number; nonBlankRatio: number;
		} }).__externalRoomRenderMeasurement
	);
	if (!initialRender) throw new Error("Room measurement was not installed");
	await page.getByTestId("room-canvas").waitFor({ timeout: 30000 });
	await installCanvasObserver(page);

	return {
		page,
		initialRender,
		close: async () => {
			await roomPage.close();
		},
	};
};

export const drawLine = async (
	page: Page,
	startX: number,
	startY: number,
	endX: number,
	endY: number,
	steps = 12
) => {
	const start = performance.now();
	await page.mouse.move(startX, startY);
	await page.mouse.down();
	await page.mouse.move(endX, endY, { steps });
	await page.mouse.up();
	return performance.now() - start;
};

export const drawLineLowLatency = async (
	page: Page,
	startX: number,
	startY: number,
	endX: number,
	endY: number,
	steps = 2
) => {
	const client = await page.context().newCDPSession(page);
	const dispatch = async (
		type: "mouseMoved" | "mousePressed" | "mouseReleased",
		x: number,
		y: number,
		buttons = 0
	) =>
		client.send("Input.dispatchMouseEvent", {
			type,
			x,
			y,
			button: type === "mouseMoved" ? "none" : "left",
			buttons,
			clickCount: 1,
			pointerType: "mouse",
		});

	await dispatch("mouseMoved", startX, startY, 0);
	await dispatch("mousePressed", startX, startY, 1);
	for (let index = 1; index <= steps; index += 1) {
		const progress = index / steps;
		const x = startX + (endX - startX) * progress;
		const y = startY + (endY - startY) * progress;
		await dispatch("mouseMoved", x, y, 1);
	}
	await dispatch("mouseReleased", endX, endY, 0);
	await client.detach().catch(() => undefined);
};

export const pressUndo = async (page: Page) => {
	await page.keyboard.down(process.platform === "darwin" ? "Meta" : "Control");
	await page.keyboard.press("KeyZ");
	await page.keyboard.up(process.platform === "darwin" ? "Meta" : "Control");
};

export const pressRedo = async (page: Page) => {
	await page.keyboard.down(process.platform === "darwin" ? "Meta" : "Control");
	await page.keyboard.down("Shift");
	await page.keyboard.press("KeyZ");
	await page.keyboard.up("Shift");
	await page.keyboard.up(process.platform === "darwin" ? "Meta" : "Control");
};
