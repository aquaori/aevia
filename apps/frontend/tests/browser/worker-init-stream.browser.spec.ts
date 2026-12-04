import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";
import { computed, ref } from "vue";
import type { EditorTool } from "@collaborative-whiteboard/shared";
import type { SelectionState } from "../../src/utils/editorTypes";
import type { RemoteCursor } from "../../src/utils/type";
import { ctx } from "../../src/service/canvas";
import { createWhiteboardSession } from "../../src/service/whiteboardSession";
import { createRenderWorkerBridge } from "../../src/service/renderWorkerBridge";
import { decodeRenderIR } from "../../src/scene/renderIRCodec";
import { SceneBatchRing } from "../../src/workers/sceneBatchRing";

const WIDTH = 320;
const HEIGHT = 240;
const INIT_RENDER_CHUNK_MAGIC = 0x49524348;
const INIT_RENDER_CHUNK_VERSION = 1;
const INIT_RENDER_CHUNK_RECORD_SIZE = 22;
const INIT_RENDER_CHUNK_HEADER_SIZE = 20;

interface BinaryPoint {
	x: number;
	y: number;
	p: number;
	lamport: number;
	cmdIndex: number;
}

const commandDictionary = [
	{
		cmdIndex: 0,
		cmdId: "cmd-1",
		sourceStart: 0,
		userId: "u2",
		tool: "pen",
		color: "#111827",
		size: 24,
		isDeleted: false,
	},
];

const buildChunk = (points: BinaryPoint[], options: { magic?: number; snapshotVersion?: number; chunkIndex?: number } = {}) => {
	const buffer = new ArrayBuffer(INIT_RENDER_CHUNK_HEADER_SIZE + points.length * INIT_RENDER_CHUNK_RECORD_SIZE);
	const view = new DataView(buffer);
	view.setUint32(0, options.magic ?? INIT_RENDER_CHUNK_MAGIC, false);
	view.setUint16(4, INIT_RENDER_CHUNK_VERSION, false);
	view.setUint16(6, INIT_RENDER_CHUNK_RECORD_SIZE, false);
	view.setUint32(8, options.snapshotVersion ?? 1, false);
	view.setUint32(12, options.chunkIndex ?? 0, false);
	view.setUint32(16, points.length, false);
	let offset = INIT_RENDER_CHUNK_HEADER_SIZE;
	for (const point of points) {
		view.setFloat32(offset, point.x, false);
		offset += 4;
		view.setFloat32(offset, point.y, false);
		offset += 4;
		view.setFloat32(offset, point.p, false);
		offset += 4;
		view.setFloat64(offset, point.lamport, false);
		offset += 8;
		view.setUint16(offset, point.cmdIndex, false);
		offset += 2;
	}
	return buffer;
};

const request = <T>(
	worker: Worker,
	payload: Record<string, unknown>,
	predicate: (data: Record<string, unknown>) => boolean,
	label: string,
	timeoutMs = 2000
) =>
	new Promise<T>((resolve, reject) => {
		const cleanup = () => {
			window.clearTimeout(timer);
			worker.removeEventListener("message", onMessage);
			worker.removeEventListener("error", onError);
		};
		const timer = window.setTimeout(() => {
			cleanup();
			reject(new Error(`timed out waiting for ${label}`));
		}, timeoutMs);
		const onMessage = (event: MessageEvent) => {
			const data = event.data as Record<string, unknown>;
			if (!predicate(data)) return;
			cleanup();
			resolve(data as T);
		};
		const onError = (event: ErrorEvent) => {
			cleanup();
			reject(new Error(`Worker error while waiting for ${label}: ${event.message || "no browser error details"}`));
		};
		worker.addEventListener("message", onMessage);
		worker.addEventListener("error", onError);
		try {
			worker.postMessage(payload);
		} catch (error) {
			cleanup();
			reject(error);
		}
	});

const waitForFrames = () =>
	new Promise<void>((resolve) => {
		requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
	});

const countPaintedPixels = async (canvas: HTMLCanvasElement) => {
	// Some browsers cannot create an ImageBitmap from a transferred canvas.
	// Read the visible canvas through the browser screenshot instead.
	const screenshot = await page.screenshot({ element: canvas, save: false });
	const image = new Image();
	image.src = `data:image/png;base64,${screenshot}`;
	await image.decode();
	const probe = document.createElement("canvas");
	probe.width = WIDTH;
	probe.height = HEIGHT;
	const context = probe.getContext("2d");
	if (!context) throw new Error("Canvas2D is unavailable");
	context.drawImage(image, 0, 0, WIDTH, HEIGHT);
	const pixels = context.getImageData(0, 0, WIDTH, HEIGHT).data;
	let painted = 0;
	for (let index = 0; index < pixels.length; index += 4) {
		if (pixels[index]! < 245 || pixels[index + 1]! < 245 || pixels[index + 2]! < 245) painted += 1;
	}
	return painted;
};

const waitForPaintedPixels = async (
	canvas: HTMLCanvasElement,
	predicate: (painted: number) => boolean
): Promise<number> => {
	const deadline = Date.now() + 3000;
	let painted = await countPaintedPixels(canvas);
	while (!predicate(painted) && Date.now() < deadline) {
		await waitForFrames();
		painted = await countPaintedPixels(canvas);
	}
	return painted;
};

const flatPointsFromScene = (worker: Worker) =>
	request<{ points: Array<{ cmdId: string; x: number; y: number }> }>(
		worker,
		{ type: "flat-points-from-scene", data: { pageId: 0, transformingCmdIds: [] } },
		(data) => data.type === "flat-points-result",
		"flat-points-result"
	);

const commandPoints = (worker: Worker, requestId: string) =>
	request<{ commands: Array<{ cmdId: string; points: Array<{ x: number; y: number }> }> }>(
		worker,
		{ type: "get-command-points", data: { requestId, cmdIds: ["cmd-1"] } },
		(data) => data.type === "command-points-result" && data.requestId === requestId,
		"command-points-result"
	);

describe("canvas worker init render stream", () => {
	let worker: Worker | null = null;

	afterEach(() => {
		worker?.terminate();
		worker = null;
	});

	it("processes ring and transferable batches in message order", async () => {
		worker = new Worker(new URL("../../src/workers/canvasWorker.ts", import.meta.url), { type: "module" });
		// Vite's first request loads a module graph before the Worker can handle any messages.
		// Give startup its own deadline so the batch timing starts with a responsive Worker.
		await request(worker,
			{ type: "get-render-watermarks", data: { requestId: "worker-ready", epoch: 0 } },
			(data) => data.type === "render-watermarks" && data.requestId === "worker-ready", "Worker startup", 10000);
		worker.postMessage({ type: "begin-init-stream", data: { pageId: 0 } });
		const entry = (dispatchSeq: number) => ({ cmd: { id: `op-${dispatchSeq}`, type: "scene-op", sceneOperation: {} }, epoch: 1, dispatchSeq });
		if (globalThis.crossOriginIsolated && typeof SharedArrayBuffer !== "undefined") {
			const ring = new SceneBatchRing(new SharedArrayBuffer(1024));
			worker.postMessage({ type: "scene-batch-ring-init", data: { buffer: ring.buffer } });
			const bytes = new TextEncoder().encode(JSON.stringify([entry(1)]));
			expect(ring.write(bytes)).toBe(true);
			worker.postMessage({ type: "scene-batch-ring", data: { length: bytes.length } });
		}
		const bytes = new TextEncoder().encode(JSON.stringify(Array.from({ length: 1300 }, (_, index) => entry(index + 2))));
		worker.postMessage({ type: "scene-batch-transfer", data: { buffer: bytes.buffer } }, [bytes.buffer]);
		worker.postMessage({ type: "update-command-state", data: entry(1302) });
		const status = await request<{ processedDispatchSeq: number }>(worker,
			{ type: "get-render-watermarks", data: { requestId: "batch-order", epoch: 1 } },
			(data) => data.type === "render-watermarks" && data.requestId === "batch-order", "batch order");
		expect(status.processedDispatchSeq).toBe(1302);
	}, 15000);

	it("quarantines missing text from a complete initialization and reports it", async () => {
		worker = new Worker(new URL("../../src/workers/canvasWorker.ts", import.meta.url), { type: "module" });
		const warnings: string[][] = [];
		worker.addEventListener("message", (event) => { if (event.data.type === "scene-history-incomplete") warnings.push(event.data.ids); });
		worker.postMessage({ type: "begin-init-stream", data: { pageId: 0 } });
		worker.postMessage({ type: "finish-init-stream" });
		worker.postMessage({ type: "set-init-scene-operations", data: { pageId: 0, commands: [{ id: "patch", pageId: 0, type: "scene-op", sceneOperation: {
			schemaVersion: 2, opId: "patch", elementId: "missing", actorId: "author", roomId: "room", pageId: 0, lamport: 2, historyGroupId: "patch", kind: "text.patch", payload: { patches: [{ type: "insert", charId: "a", afterId: null, grapheme: "A" }] },
		} }] } });
		const result = await request<{ valid: boolean }>(worker, { type: "init-scene-barrier", data: { requestId: "orphan" } },
			(data) => data.type === "init-scene-barrier-result" && data.requestId === "orphan", "orphan barrier");
		expect(result.valid).toBe(true);
		expect(warnings).toEqual([["missing"]]);
	});

	it("exports a transferable render frame from the live worker scene", async () => {
		if (typeof OffscreenCanvas === "undefined") return;
		worker = new Worker(new URL("../../src/workers/canvasWorker.ts", import.meta.url), { type: "module" });
		const canvas = new OffscreenCanvas(WIDTH, HEIGHT);
		worker.postMessage({ type: "init-canvas", data: { canvas, width: WIDTH, height: HEIGHT, dpr: 1 } }, [canvas]);
		worker.postMessage({ type: "begin-init-stream", data: { pageId: 0 } });
		worker.postMessage({ type: "finish-init-stream" });
		const response = await request<{ buffer: ArrayBuffer }>(worker,
			{ type: "get-render-ir", data: { requestId: "ir", epoch: 1, baseRevision: null } },
			(data) => data.type === "render-ir" && data.requestId === "ir", "render-ir");
		const frame = decodeRenderIR(new Uint8Array(response.buffer));
		expect("items" in frame && frame.items).toEqual([]);
	});

	it("does not claim an unpainted scene has been presented", async () => {
		worker = new Worker(new URL("../../src/workers/canvasWorker.ts", import.meta.url), { type: "module" });
		worker.postMessage({ type: "begin-init-stream", data: { pageId: 0 } });
		const status = await request<{ sceneRevision: number; presentedRevision: number | null; processedDispatchSeq: number }>(
			worker, { type: "get-render-watermarks", data: { requestId: "status", epoch: 1 } },
			(data) => data.type === "render-watermarks" && data.requestId === "status", "render-watermarks"
		);
		expect(status.sceneRevision).toBeGreaterThan(0);
		expect(status.presentedRevision).toBeNull();
		expect(status.processedDispatchSeq).toBe(0);
	});

	if (typeof HTMLCanvasElement.prototype.transferControlToOffscreen !== "function") {
		it("uses the mounted 2D canvas and decodes the requested page without canvas transfer", async () => {
			const canvas = document.createElement("canvas");
			const uiCanvas = document.createElement("canvas");
			const session = createWhiteboardSession({
				state: {
					currentTool: ref<EditorTool>("pen"), currentColor: ref("#000000"), currentPageId: ref(0),
					totalPages: ref(1), onlineCount: ref(1), isReconnecting: ref(false),
					remoteCursors: ref<Map<string, RemoteCursor>>(new Map()), selection: ref<SelectionState | null>(null),
				},
				canUndo: computed(() => false), canRedo: computed(() => false),
				connect: () => {}, disconnect: () => {}, setTool: () => {}, undo: () => {}, redo: () => {},
				goToPage: () => {}, requestRender: () => {}, requestOverlayRender: () => {},
			});
			let resolvePoints!: (points: Array<{ pageId: number }>) => void;
			const decoded = new Promise<Array<{ pageId: number }>>((resolve) => { resolvePoints = resolve; });
			const bridge = createRenderWorkerBridge({ onMainPoints: resolvePoints });
			try {
				session.mountCanvas({ canvas, uiCanvas });
				expect(ctx.value).not.toBeNull();
				ctx.value!.fillStyle = "#000000";
				ctx.value!.fillRect(0, 0, 1, 1);
				expect(ctx.value!.getImageData(0, 0, 1, 1).data[3]).toBe(255);
				bridge.init();
				bridge.beginInitRenderStream(1);
				bridge.appendInitRenderBinaryChunk(
					{ snapshotVersion: 1, chunkIndex: 0, isLastChunk: true, pointCount: 1, commands: commandDictionary },
					buildChunk([{ x: 0.5, y: 0.5, p: 0.5, lamport: 1, cmdIndex: 0 }])
				);
				bridge.finishInitRenderStream();
				expect((await decoded)[0]?.pageId).toBe(1);

				worker = new Worker(new URL("../../src/workers/canvasWorker.ts", import.meta.url), { type: "module" });
				worker.postMessage({ type: "lab-configure", data: { enabled: true } });
				worker.postMessage({ type: "begin-init-stream", data: { pageId: 1 } });
				worker.postMessage({ type: "finish-init-stream" });
				await flatPointsFromScene(worker);
			} finally {
				bridge.dispose();
				session.unmount();
			}
		});
		return;
	}

	it("only starts painting after the first valid init render chunk and settles init", async () => {
		const canvas = document.createElement("canvas");
		canvas.width = WIDTH;
		canvas.height = HEIGHT;
		document.body.appendChild(canvas);

		const offscreen = canvas.transferControlToOffscreen();
		worker = new Worker(new URL("../../src/workers/canvasWorker.ts", import.meta.url), {
			type: "module",
		});

		worker.postMessage(
			{ type: "init-canvas", data: { canvas: offscreen, width: WIDTH, height: HEIGHT, dpr: 1 } },
			[offscreen]
		);
		worker.postMessage({ type: "begin-init-stream", data: { pageId: 0 } });

		// A chunk with a corrupted magic must be rejected without touching the scene.
		worker.postMessage(
			{
				type: "append-init-binary-chunk",
				data: {
					snapshotVersion: 1,
					chunkIndex: 0,
					isLastChunk: true,
					pointCount: 1,
					commands: commandDictionary,
					lamportStart: 1,
					lamportEnd: 1,
					buffer: buildChunk([{ x: 0.5, y: 0.5, p: 0.5, lamport: 1, cmdIndex: 0 }], { magic: 0xdeadbeef }),
				},
			},
			[]
		);
		const beforeChunk = await flatPointsFromScene(worker);
		expect(beforeChunk.points).toEqual([]);
		await waitForFrames();
		expect(await countPaintedPixels(canvas)).toBe(0);

		// The first valid chunk clears/initialises the canvas and paints the stroke.
		worker.postMessage(
			{
				type: "append-init-binary-chunk",
				data: {
					snapshotVersion: 1,
					chunkIndex: 0,
					isLastChunk: true,
					pointCount: 3,
					commands: commandDictionary,
					lamportStart: 1,
					lamportEnd: 3,
					buffer: buildChunk([
						{ x: 0.2, y: 0.3, p: 0.5, lamport: 1, cmdIndex: 0 },
						{ x: 0.5, y: 0.5, p: 0.6, lamport: 2, cmdIndex: 0 },
						{ x: 0.8, y: 0.7, p: 0.7, lamport: 3, cmdIndex: 0 },
					]),
				},
			},
			[]
		);
		const afterChunk = await flatPointsFromScene(worker);
		expect(afterChunk.points).toHaveLength(3);
		// Worker painting happens on a later animation frame; under load two fixed frames are
		// not enough, so wait for the first painted pixel with a bounded deadline instead.
		expect(await waitForPaintedPixels(canvas, (painted) => painted > 0)).toBeGreaterThan(0);

		// init completion settles the scene: the worker keeps the ingested points.
		worker.postMessage({ type: "finish-init-stream" });
		const settled = await commandPoints(worker, "init-settled");
		expect(settled.commands[0]?.cmdId).toBe("cmd-1");
		expect(settled.commands[0]?.points).toHaveLength(3);

		const afterFinish = await flatPointsFromScene(worker);
		expect(afterFinish.points).toHaveLength(3);
	});
});
