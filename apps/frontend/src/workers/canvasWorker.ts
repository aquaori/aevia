import {
	compareRenderOrder,
	sceneOperationOrderKey,
	type AabbBox,
	type Command,
	type FlatPoint,
	type Point,
	type SceneOperationEnvelopeV2,
} from "@collaborative-whiteboard/shared";
import type { InitRenderChunkCommandDictionaryEntry } from "../service/collabDispatcherTypes";
import { SceneEngine } from "../scene/sceneEngine";
import { onSceneImageReady } from "../scene/imageResources";
import { sortInSteps } from "../scene/sceneCore";
import { applyRenderIRDelta, type RenderIRFrame } from "../scene/renderIR";
import { encodeRenderIR } from "../scene/renderIRCodec";
import { SceneBatchRing } from "./sceneBatchRing";
import { coalesceFramePlan, type FramePlan } from "./taskTypes";
import { WorkerTaskScheduler } from "./workerTaskScheduler";
import { labDrainMarks, labEnabled, labMark, labSetEnabled } from "../instrumentation/labMarks";
import {
	LAB_MARK_WORKER_FIRST_PAINT,
	LAB_MARK_WORKER_RENDER_COMPLETE,
} from "../instrumentation/labMarkNames";

interface Rect {
	minX: number;
	minY: number;
	maxX: number;
	maxY: number;
	width: number;
	height: number;
	candidateCommandIds?: string[];
}

interface WorkerViewport {
	width: number;
	height: number;
	dpr: number;
}

interface IncrementBatchItem {
	cmd: Command;
	points: Point[];
	pageId: number;
	source: "local" | "remote";
}

interface InitRenderBinaryChunkData {
	epoch: number;
	snapshotVersion: number;
	chunkIndex: number;
	isLastChunk: boolean;
	pointCount: number;
	commands: InitRenderChunkCommandDictionaryEntry[];
	lamportStart?: number;
	lamportEnd?: number;
	buffer: ArrayBuffer;
}

class DSU {
	parent: number[];
	constructor(n: number) {
		this.parent = Array.from({ length: n }, (_, i) => i);
	}
	find(i: number): number {
		if (this.parent[i] === i) return i;
		const parent = this.parent[i];
		if (parent === undefined) return i;
		return (this.parent[i] = this.find(parent));
	}
	union(i: number, j: number) {
		const rootI = this.find(i);
		const rootJ = this.find(j);
		if (rootI !== rootJ) this.parent[rootI] = rootJ;
	}
}

let offscreenCanvas: OffscreenCanvas | null = null;
let mainCtx: OffscreenCanvasRenderingContext2D | null = null;
let viewport: WorkerViewport = { width: 0, height: 0, dpr: 1 };
let currentPageId = 0;
let currentTransformingIds = new Set<string>();
const activeStrokeIds = new Set<string>();
const sceneCommands = new Map<string, Command>();
const sceneEngine = new SceneEngine();
onSceneImageReady(asset => {
	const rects = sceneEngine.invalidateImage(asset).map(box => ({ minX: box.minX * viewport.width, minY: box.minY * viewport.height,
		maxX: box.maxX * viewport.width, maxY: box.maxY * viewport.height, width: box.width * viewport.width, height: box.height * viewport.height }));
	if (rects.length === 0) return;
	deferredMessages.push(new MessageEvent("message", { data: { type: "render-dirty-regions", data: { pageId: currentPageId, rects, transformingCmdIds: [...currentTransformingIds] } } }));
	drainDeferredMessages();
});
let exportedRenderFrame: RenderIRFrame | null = null;
let exportedRenderEpoch = -1;
let presentedRevision: number | null = null;
let unpaintedSceneState = false;
let stagedRebuildActive = false;
let processedDispatchSeq = 0;
let projectionGeneration = 0;
let framePlanSequence = 0;
let pendingFramePlan: FramePlan | null = null;
const taskScheduler = new WorkerTaskScheduler();
let dependencyTimer: ReturnType<typeof setTimeout> | undefined;
let sceneSnapshotPending = false;
const commitPresentedRevision = () => {
	if (
		mainCtx &&
		!unpaintedSceneState &&
		!stagedRebuildActive &&
		!sceneSnapshotPending &&
		pendingSceneDirty.length === 0 &&
		currentTransformingIds.size === 0 &&
		!sceneEngine.needsResync &&
		!sceneEngine.hasPendingDependencies() &&
		!sceneEngine.hasQuarantinedElements()
	) {
		presentedRevision = sceneEngine.getSceneRevision();
	}
};
const checkSceneDependencies = () => {
	if (sceneSnapshotPending || !sceneEngine.hasPendingDependencies() || dependencyTimer) return;
	dependencyTimer = setTimeout(() => {
		dependencyTimer = undefined;
		if (sceneEngine.hasPendingDependencies()) self.postMessage({ type: "scene-resync-required", reason: "pending-dependencies" });
	}, 5000);
};
let initRenderFinished = false;
let initCanvasStarted = false;
let pendingInitSceneCommands: Command[] = [];
const liveSceneCommandsDuringInit = new Map<string, Command>();
const INIT_RENDER_CHUNK_MAGIC = 0x49524348;
const INIT_RENDER_CHUNK_VERSION = 1;
const INIT_RENDER_CHUNK_HEADER_SIZE = 20;
const INIT_RENDER_CHUNK_RECORD_SIZE = 22;

let firstPaintMarked = false;
let workerMarkFlushRafId: number | null = null;

const scheduleWorkerMarkFlush = () => {
	if (workerMarkFlushRafId !== null) return;
	workerMarkFlushRafId = requestAnimationFrame(() => {
		workerMarkFlushRafId = null;
		const marks = labDrainMarks();
		if (marks.length === 0) return;
		// Worker timestamps stay on the worker clock; the main thread settles
		// cross-thread spans when it receives this batch.
		self.postMessage({ type: "lab:marks", marks });
	});
};

const markWorkerFirstPaint = (paintedRefs: number) => {
	if (!labEnabled() || paintedRefs <= 0 || firstPaintMarked) return;
	firstPaintMarked = true;
	labMark(LAB_MARK_WORKER_FIRST_PAINT, { paintedRefs, pageId: currentPageId });
	scheduleWorkerMarkFlush();
};

const markWorkerRenderComplete = (paintedRefs: number, reason = "render") => {
	if (!labEnabled()) return;
	labMark(LAB_MARK_WORKER_RENDER_COMPLETE, { paintedRefs, pageId: currentPageId, reason });
	scheduleWorkerMarkFlush();
};

const cloneCommandMetadata = (cmd: Command): Command => ({
	...cmd,
	points: undefined,
	box: { ...cmd.box },
});

const configureContext = () => {
	if (!offscreenCanvas || !mainCtx) return;
	offscreenCanvas.width = viewport.width * viewport.dpr;
	offscreenCanvas.height = viewport.height * viewport.dpr;
	mainCtx.setTransform(1, 0, 0, 1, 0, 0);
	mainCtx.scale(viewport.dpr, viewport.dpr);
	mainCtx.lineCap = "round";
	mainCtx.lineJoin = "round";
};

const clearCanvas = () => {
	if (!offscreenCanvas || !mainCtx) return;
	activeStrokeIds.clear();
	mainCtx.save();
	mainCtx.setTransform(1, 0, 0, 1, 0, 0);
	mainCtx.clearRect(0, 0, offscreenCanvas.width, offscreenCanvas.height);
	mainCtx.restore();
};

const ensureInitCanvasStarted = () => {
	if (initCanvasStarted) return;
	clearCanvas();
	initCanvasStarted = true;
};

const appendFlatPointsToCanvas = (points: FlatPoint[]) => {
	if (points.length === 0) return 0;
	ensureInitCanvasStarted();
	const refs: number[] = [];
	points.forEach((point) => {
		if (point.pageId !== currentPageId) return;
		appendSceneFlatPoint(point);
		refs.push(...sceneEngine.ingestFlatPoint(point));
	});
	const paintedRefs = mainCtx
		? sceneEngine.renderAtomRefs(mainCtx, refs, viewport.width, viewport.height)
		: 0;
	markWorkerFirstPaint(paintedRefs);
	return paintedRefs;
};

const decodeInitRenderBinaryChunk = (data: InitRenderBinaryChunkData): FlatPoint[] => {
	const view = new DataView(data.buffer);
	const header = validateInitRenderBinaryChunk(data, view);
	if (!header) return [];

	const { pointCount } = header;
	const commandDictionary = new Map<number, InitRenderChunkCommandDictionaryEntry>();
	const dictionaryOffsets = new Map<number, number>();
	for (const command of data.commands) {
		commandDictionary.set(command.cmdIndex, command);
	}

	const points: FlatPoint[] = [];
	let offset = INIT_RENDER_CHUNK_HEADER_SIZE;
	for (let index = 0; index < pointCount; index += 1) {
		const x = view.getFloat32(offset, false);
		offset += 4;
		const y = view.getFloat32(offset, false);
		offset += 4;
		const p = view.getFloat32(offset, false);
		offset += 4;
		const lamport = view.getFloat64(offset, false);
		offset += 8;
		const cmdIndex = view.getUint16(offset, false);
		offset += 2;

		const commandMeta = commandDictionary.get(cmdIndex);
		if (!commandMeta) {
			continue;
		}
		const sourceOffset = dictionaryOffsets.get(cmdIndex) ?? 0;
		dictionaryOffsets.set(cmdIndex, sourceOffset + 1);

		points.push({
			x,
			y,
			p,
			lamport,
			cmdId: commandMeta.cmdId,
			orderOpId: commandMeta.orderOpId,
			pointIndex: (commandMeta.sourceStart ?? 0) + sourceOffset,
			pageId: currentPageId,
			userId: commandMeta.userId,
			tool: commandMeta.tool,
			color: commandMeta.color,
			size: commandMeta.size,
			strokePattern: commandMeta.strokePattern,
			isDeleted: commandMeta.isDeleted,
		});
	}

	return points;
};

let initStreamValid = true;

const validateInitRenderBinaryChunk = (data: InitRenderBinaryChunkData, view: DataView) => {
	if (view.byteLength < INIT_RENDER_CHUNK_HEADER_SIZE) {
		console.error("[canvasWorker] init render binary chunk header is truncated.");
		return null;
	}

	const magic = view.getUint32(0, false);
	const version = view.getUint16(4, false);
	const recordSize = view.getUint16(6, false);
	const snapshotVersion = view.getUint32(8, false);
	const chunkIndex = view.getUint32(12, false);
	const pointCount = view.getUint32(16, false);

	if (magic !== INIT_RENDER_CHUNK_MAGIC) {
		console.error("[canvasWorker] init render binary chunk magic mismatch.", {
			expected: INIT_RENDER_CHUNK_MAGIC,
			received: magic,
		});
		return null;
	}

	if (version !== INIT_RENDER_CHUNK_VERSION) {
		console.error("[canvasWorker] init render binary chunk version mismatch.", {
			expected: INIT_RENDER_CHUNK_VERSION,
			received: version,
		});
		return null;
	}

	if (recordSize !== INIT_RENDER_CHUNK_RECORD_SIZE) {
		console.error("[canvasWorker] init render binary chunk record size mismatch.", {
			expected: INIT_RENDER_CHUNK_RECORD_SIZE,
			received: recordSize,
		});
		return null;
	}

	if (snapshotVersion !== data.snapshotVersion || chunkIndex !== data.chunkIndex) {
		console.error("[canvasWorker] init render binary chunk identity mismatch.", {
			expectedSnapshotVersion: data.snapshotVersion,
			receivedSnapshotVersion: snapshotVersion,
			expectedChunkIndex: data.chunkIndex,
			receivedChunkIndex: chunkIndex,
		});
		return null;
	}

	if (pointCount !== data.pointCount) {
		console.error("[canvasWorker] init render binary chunk point count mismatch.", {
			expected: data.pointCount,
			received: pointCount,
		});
		return null;
	}

	const expectedByteLength =
		INIT_RENDER_CHUNK_HEADER_SIZE + pointCount * INIT_RENDER_CHUNK_RECORD_SIZE;
	if (view.byteLength !== expectedByteLength) {
		console.error("[canvasWorker] init render binary chunk byte length mismatch.", {
			expected: expectedByteLength,
			received: view.byteLength,
		});
		return null;
	}

	return { pointCount };
};

const appendInitRenderBinaryChunkToCanvas = (data: InitRenderBinaryChunkData) => {
	if (!mainCtx) return 0;
	const view = new DataView(data.buffer);
	const header = validateInitRenderBinaryChunk(data, view);
	if (!header) return 0;
	ensureInitCanvasStarted();

	const commandDictionary: InitRenderChunkCommandDictionaryEntry[] = [];
	const dictionaryOffsets: number[] = [];
	for (const command of data.commands) {
		commandDictionary[command.cmdIndex] = command;
	}

	let offset = INIT_RENDER_CHUNK_HEADER_SIZE;
	const sample: Point = { x: 0, y: 0, p: 0, lamport: 0 };
	const refs: number[] = [];
	for (let index = 0; index < header.pointCount; index += 1) {
		sample.x = view.getFloat32(offset, false);
		offset += 4;
		sample.y = view.getFloat32(offset, false);
		offset += 4;
		sample.p = view.getFloat32(offset, false);
		offset += 4;
		sample.lamport = view.getFloat64(offset, false);
		offset += 8;
		const cmdIndex = view.getUint16(offset, false);
		offset += 2;

		const commandMeta = commandDictionary[cmdIndex];
		if (!commandMeta) continue;
		const sourceOffset = dictionaryOffsets[cmdIndex] ?? 0;
		dictionaryOffsets[cmdIndex] = sourceOffset + 1;
		appendInitScenePoint(commandMeta, sample);
		refs.push(...sceneEngine.ingestFlatPoint({
			...sample,
			cmdId: commandMeta.cmdId,
			orderOpId: commandMeta.orderOpId,
			pointIndex: (commandMeta.sourceStart ?? 0) + sourceOffset,
			pageId: currentPageId,
			userId: commandMeta.userId,
			tool: commandMeta.tool,
			color: commandMeta.color,
			size: commandMeta.size,
			strokePattern: commandMeta.strokePattern,
			isDeleted: commandMeta.isDeleted,
		}));
	}

	const paintedRefs = sceneEngine.renderAtomRefs(mainCtx, refs, viewport.width, viewport.height);
	markWorkerFirstPaint(paintedRefs);
	return paintedRefs;
};

const renderFullScene = () => {
	if (pendingSceneRenderFrame !== null) cancelAnimationFrame(pendingSceneRenderFrame);
	pendingSceneRenderFrame = null;
	pendingSceneDirty = [];
	pendingFramePlan = null;
	if (!mainCtx) return 0;
	const paintedRefs = sceneEngine.renderFull(
		mainCtx,
		viewport.width,
		viewport.height,
		currentTransformingIds
	);
	if (paintedRefs > 0) markWorkerRenderComplete(paintedRefs);
	unpaintedSceneState = false;
	commitPresentedRevision();
	return paintedRefs;
};

function* renderFullSceneSteps(): Generator<void, number> {
	if (pendingSceneRenderFrame !== null) cancelAnimationFrame(pendingSceneRenderFrame);
	pendingSceneRenderFrame = null;
	pendingSceneDirty = [];
	if (!mainCtx || !offscreenCanvas) return 0;
	const staging = new OffscreenCanvas(offscreenCanvas.width, offscreenCanvas.height);
	const stagingCtx = staging.getContext("2d");
	if (!stagingCtx) return renderFullScene();
	stagingCtx.scale(viewport.dpr, viewport.dpr);
	stagingCtx.lineCap = "round";
	stagingCtx.lineJoin = "round";
	const paintedRefs = yield* sceneEngine.renderFullSteps(stagingCtx, viewport.width, viewport.height, currentTransformingIds);
	mainCtx.save();
	mainCtx.setTransform(1, 0, 0, 1, 0, 0);
	mainCtx.clearRect(0, 0, offscreenCanvas.width, offscreenCanvas.height);
	mainCtx.drawImage(staging, 0, 0);
	mainCtx.restore();
	if (paintedRefs > 0) markWorkerRenderComplete(paintedRefs);
	unpaintedSceneState = false;
	commitPresentedRevision();
	return paintedRefs;
}

const syncSceneCommands = (commands: Command[], pageId: number, transformingCmdIds: string[], renderAfter: boolean) => {
	const quarantinedIds = sceneEngine.getQuarantinedElementIds();
	sceneCommands.clear();
	activeStrokeIds.clear();
	currentPageId = pageId;
	currentTransformingIds = new Set(transformingCmdIds);
	stagedRebuildActive = true;
	if (!renderAfter) {
		unpaintedSceneState = true;
		presentedRevision = null;
	}
	let metadataIndex = 0;
	const steps = sceneEngine.rebuildFromCommandsSteps(commands, pageId);
	let rebuildComplete = false;
	let renderSteps: Generator<void> | null = null;
	const runSlice = (deadline = performance.now() + 4) => {
		while (performance.now() < deadline) {
			if (metadataIndex < commands.length) {
				const end = Math.min(metadataIndex + 128, commands.length);
				while (metadataIndex < end) {
					const cmd = commands[metadataIndex++]!;
					sceneCommands.set(cmd.id, cloneCommandMetadata(cmd));
				}
				continue;
			}
			if (!rebuildComplete) {
				if (!steps.next().done) continue;
				rebuildComplete = true;
				stagedRebuildActive = false;
				sceneEngine.quarantineMissingElements(quarantinedIds);
				if (renderAfter) renderSteps = renderFullSceneSteps();
			}
			if (renderSteps && !renderSteps.next().done) continue;
			sceneTaskInProgress = false;
			drainDeferredMessages();
			return;
		}
		sceneTaskInProgress = true;
		taskScheduler.schedule("reliable-ordered", runSlice);
	};
	runSlice();
};

const appendInitScenePoint = (
	commandMeta: InitRenderChunkCommandDictionaryEntry,
	point: Point
) => {
	if (sceneCommands.has(commandMeta.cmdId)) return;
	const command: Command = {
			id: commandMeta.cmdId,
			type: "path",
			tool: commandMeta.tool,
			color: commandMeta.color,
			size: commandMeta.size,
			points: undefined,
			timestamp: 0,
			userId: commandMeta.userId,
			roomId: "",
			pageId: currentPageId,
			isDeleted: commandMeta.isDeleted,
			lamport: point.lamport,
			box: { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 },
	};
	sceneCommands.set(commandMeta.cmdId, command);
};

const appendSceneFlatPoint = (point: FlatPoint) => {
	let command = sceneCommands.get(point.cmdId);
	if (!command) {
		command = {
			id: point.cmdId,
			type: "path",
			tool: point.tool,
			color: point.color,
			size: point.size,
			points: undefined,
			timestamp: 0,
			userId: point.userId,
			roomId: "",
			pageId: point.pageId,
			isDeleted: point.isDeleted,
			lamport: point.lamport,
			box: { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 },
		};
		sceneCommands.set(point.cmdId, command);
	}
	command.lamport = Math.max(command.lamport ?? 0, point.lamport);
};

const upsertSceneCommand = (cmd: Command) => {
	const existing = sceneCommands.get(cmd.id);
	if (!existing) {
		sceneCommands.set(cmd.id, cloneCommandMetadata(cmd));
		return sceneCommands.get(cmd.id)!;
	}

	existing.type = cmd.type;
	existing.tool = cmd.tool;
	existing.color = cmd.color;
	existing.size = cmd.size;
	existing.pageId = cmd.pageId;
	existing.isDeleted = cmd.isDeleted;
	existing.lamport = cmd.lamport;
	existing.box = { ...cmd.box };
	return existing;
};

const renderIncrementalPoints = (cmd: Command, points: Point[]) => {
	if (!mainCtx || cmd.pageId !== currentPageId || currentTransformingIds.has(cmd.id)) return 0;
	const sceneCommand = upsertSceneCommand(cmd);
	activeStrokeIds.add(sceneCommand.id);
	const refs = sceneEngine.appendCommandPoints(sceneCommand, points);
	return sceneEngine.renderAtomRefs(mainCtx, refs, viewport.width, viewport.height);
};

const finishIncrementalCommand = (cmdId: string) => {
	const refs = sceneEngine.finishElement(cmdId);
	if (mainCtx) sceneEngine.renderAtomRefs(mainCtx, refs, viewport.width, viewport.height);
	activeStrokeIds.delete(cmdId);
};

const renderDirtyRect = (dirtyRect: Rect, transformingCmdIds: string[]) => {
	if (!mainCtx || !offscreenCanvas) return;
	currentTransformingIds = new Set(transformingCmdIds);
	sceneEngine.renderDirty(
		mainCtx,
		dirtyRect,
		viewport.width,
		viewport.height,
		currentTransformingIds
	);
	unpaintedSceneState = false;
	commitPresentedRevision();
};

const renderDirtyRegions = (dirtyRects: Rect[], transformingCmdIds: string[]) => {
	if (!mainCtx || !offscreenCanvas || dirtyRects.length === 0) return;
	currentTransformingIds = new Set(transformingCmdIds);
	sceneEngine.renderDirtyRegions(
		mainCtx,
		dirtyRects,
		viewport.width,
		viewport.height,
		currentTransformingIds
	);
	unpaintedSceneState = false;
	commitPresentedRevision();
};

// Keep scene messages ordered while long operations run in bounded slices.
let sceneTaskInProgress = false;
const deferredMessages: MessageEvent[] = [];
let deferredMessageHead = 0;
let drainingMessages = false;
let activeSceneBatch: { items: unknown[]; index: number } | null = null;

const applyPendingInitSceneOperations = () => {
	if (!initRenderFinished || (pendingInitSceneCommands.length === 0 && liveSceneCommandsDuringInit.size === 0)) return;
	const merged = new Map<string, Command>();
	for (const command of pendingInitSceneCommands) merged.set(command.id, command);
	for (const command of liveSceneCommandsDuringInit.values()) merged.set(command.id, command);
	const commands = Array.from(merged.values())
		.filter((command) => command.sceneOperation && command.pageId === currentPageId);
	const sortSteps = sortInSteps(commands, (left, right) => compareRenderOrder(
			sceneOperationOrderKey(left.sceneOperation!),
			sceneOperationOrderKey(right.sceneOperation!)
		));
	pendingInitSceneCommands = [];
	liveSceneCommandsDuringInit.clear();
	let needsFullRender = false;
	let index = 0;
	let sorted = false;
	let operationSteps: Generator<void, string[]> | null = null;
	let renderSteps: Generator<void> | null = null;
	const runSlice = (deadline = performance.now() + 4) => {
		while (index < commands.length) {
			if (!sorted) {
				sorted = Boolean(sortSteps.next().done);
				if (performance.now() >= deadline) break;
				if (!sorted) continue;
			}
			if (!operationSteps) {
				const command = commands[index]!;
				const operation = command.sceneOperation!;
				if (sceneEngine.hasOperation(operation.opId)) {
					index += 1;
					if (performance.now() >= deadline) break;
					continue;
				}
				if (operation.kind === "element.create") {
					const hydratedThrough = operation.payload.points?.length ?? 0;
					if (operation.payload.descriptor.elementKind !== "path" || !sceneEngine.hasHydratedPathRange(operation.elementId, hydratedThrough)) needsFullRender = true;
				} else if (operation.kind === "element.append") {
					const hydratedThrough = operation.payload.sourceStart + operation.payload.points.length;
					if (!sceneEngine.hasHydratedPathRange(operation.elementId, hydratedThrough)) needsFullRender = true;
				} else needsFullRender = true;
				sceneCommands.set(command.id, cloneCommandMetadata(command));
				operationSteps = sceneEngine.applyOperationSteps(operation);
			}
			if (operationSteps.next().done) { operationSteps = null; index += 1; }
			if (performance.now() >= deadline) break;
		}
		if (index < commands.length) {
			sceneTaskInProgress = true;
			taskScheduler.schedule("foreground", runSlice);
			return;
		}
		if (needsFullRender) {
			renderSteps ??= renderFullSceneSteps();
			while (!renderSteps.next().done) {
				if (performance.now() >= deadline) {
					sceneTaskInProgress = true;
					taskScheduler.schedule("foreground", runSlice);
					return;
				}
			}
		}
		if (sceneEngine.needsResync) self.postMessage({ type: "scene-resync-required", reason: "initial-scene-conflict" });
		checkSceneDependencies();
		sceneTaskInProgress = false;
		drainDeferredMessages();
	};
	runSlice();
};

const operationElementIds = (operation: SceneOperationEnvelopeV2) => {
	switch (operation.kind) {
		case "element.transform":
		case "element.erase":
			return operation.payload.targets.map((target) => target.elementId);
		case "element.delete":
			return operation.payload.elementIds;
		default:
			return [operation.elementId];
	}
};

const mergeBounds = (left: AabbBox | null, right: AabbBox | null): AabbBox | null => {
	if (!left) return right ? { ...right } : null;
	if (!right) return { ...left };
	const minX = Math.min(left.minX, right.minX);
	const minY = Math.min(left.minY, right.minY);
	const maxX = Math.max(left.maxX, right.maxX);
	const maxY = Math.max(left.maxY, right.maxY);
	return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
};

const elementBounds = (ids: ReadonlySet<string>) => {
	let bounds: AabbBox | null = null;
	for (const id of ids) bounds = mergeBounds(bounds, sceneEngine.getElementBounds(id));
	return bounds;
};

let pendingSceneDirty: Rect[] = [];
let pendingSceneRenderFrame: number | null = null;

const flushSceneRender = (allowDuringSceneTask = false) => {
	if (activeSceneBatch || (!allowDuringSceneTask && sceneTaskInProgress)) {
		if (pendingSceneRenderFrame !== null) cancelAnimationFrame(pendingSceneRenderFrame);
		pendingSceneRenderFrame = null;
		return;
	}
	// A consumed animation callback must be cleared so completion can schedule it again.
	if (pendingSceneRenderFrame !== null) cancelAnimationFrame(pendingSceneRenderFrame);
	pendingSceneRenderFrame = null;
	if (pendingSceneDirty.length === 0 || !mainCtx) {
		return;
	}
	const regions = pendingSceneDirty;
	const plan = pendingFramePlan;
	pendingSceneDirty = [];
	pendingFramePlan = null;
	if (plan?.fullScene) {
		renderFullScene();
		return;
	}
	sceneEngine.renderDirtyRegions(mainCtx, regions, viewport.width, viewport.height, currentTransformingIds);
	unpaintedSceneState = false;
	commitPresentedRevision();
};

function* renderSceneOperation(operation: SceneOperationEnvelopeV2): Generator<void, boolean> {
	if (operation.kind === "element.transform" || operation.kind === "page.clear") flushSceneRender(true);
	const historyImpact = operation.kind === "history.toggle"
		? sceneEngine.getHistoryImpact(operation.payload.targetHistoryGroupId)
		: null;
	const ids = new Set(historyImpact?.elementIds ?? operationElementIds(operation));
	const appendOnly = sceneEngine.canAppendWithoutRebuild(operation);
	const canPaintNewAtoms = activeSceneBatch === null && currentTransformingIds.size === 0 && pendingSceneDirty.length === 0 && !unpaintedSceneState &&
		!sceneEngine.operationMayRebuild(operation) &&
		(operation.kind === "element.create" && operation.payload.descriptor.elementKind === "path" && operation.payload.descriptor.toolId === "pen" ||
			operation.kind === "element.append" && sceneEngine.canAppendWithoutRebuild(operation, true));
	const previousAtomOrder = canPaintNewAtoms ? sceneEngine.lastAtomOrder() : null;
	const oldBounds = appendOnly ? null : elementBounds(ids);
	const firstNewRef = sceneEngine.atomCount;
	yield* sceneEngine.applyOperationSteps(operation);
	if (sceneEngine.needsResync) self.postMessage({ type: "scene-resync-required", reason: "live-scene-conflict" });
	checkSceneDependencies();
	if (!mainCtx || operation.pageId !== currentPageId) {
		if (mainCtx && presentedRevision !== null) commitPresentedRevision();
		return false;
	}
	if (operation.kind === "page.clear" || historyImpact?.pageWide) {
		flushSceneRender(true);
		yield* renderFullSceneSteps();
		return true;
	}
	if (canPaintNewAtoms && sceneEngine.renderNewPenAtomsOnTop(mainCtx, firstNewRef, previousAtomOrder, viewport.width, viewport.height)) {
		commitPresentedRevision();
		return true;
	}
	const addedBounds = sceneEngine.getAtomBoundsSince(firstNewRef, ids);
	const newBounds = addedBounds ?? (appendOnly ? null : elementBounds(ids));
	const dirty = mergeBounds(oldBounds, newBounds);
	if (!dirty) {
		if (presentedRevision !== null) commitPresentedRevision();
		return false;
	}
	const pixelBounds: Rect = {
		minX: dirty.minX * viewport.width,
		minY: dirty.minY * viewport.height,
		maxX: dirty.maxX * viewport.width,
		maxY: dirty.maxY * viewport.height,
		width: dirty.width * viewport.width,
		height: dirty.height * viewport.height,
	};
	if (operation.kind === "element.transform") {
		flushSceneRender(true);
		sceneEngine.renderDirty(mainCtx, pixelBounds, viewport.width, viewport.height, new Set());
		commitPresentedRevision();
	} else {
		pendingFramePlan = coalesceFramePlan(pendingFramePlan, {
			frameId: ++framePlanSequence,
			targetRevision: sceneEngine.getSceneRevision(),
			dirtyRects: [pixelBounds],
			transformingIds: Array.from(currentTransformingIds),
		});
		if (pendingSceneDirty.length < 8) pendingSceneDirty.push(pixelBounds);
		else {
			const combined = pendingSceneDirty.reduce<AabbBox | null>((bounds, rect) => mergeBounds(bounds, rect), pixelBounds);
			pendingSceneDirty = combined ? [combined] : [];
		}
		if (pendingSceneRenderFrame === null) pendingSceneRenderFrame = requestAnimationFrame(() => flushSceneRender());
	}
	return true;
}

const isIntersect = (a: Rect, b: Rect): boolean =>
	!(a.maxX < b.minX || a.minX > b.maxX || a.maxY < b.minY || a.minY > b.maxY);

const mergeRects = (rects: Rect[]): Rect[] => {
	if (rects.length <= 1) return rects;

	const dsu = new DSU(rects.length);
	for (let i = 0; i < rects.length; i += 1) {
		for (let j = i + 1; j < rects.length; j += 1) {
			const left = rects[i];
			const right = rects[j];
			if (left && right && isIntersect(left, right)) {
				dsu.union(i, j);
			}
		}
	}

	const groups = new Map<number, Rect>();
	for (let i = 0; i < rects.length; i += 1) {
		const root = dsu.find(i);
		const current = rects[i];
		if (!current) continue;
		const existing = groups.get(root);
		if (!existing) {
			groups.set(root, { ...current });
			continue;
		}
		existing.minX = Math.min(existing.minX, current.minX);
		existing.minY = Math.min(existing.minY, current.minY);
		existing.maxX = Math.max(existing.maxX, current.maxX);
		existing.maxY = Math.max(existing.maxY, current.maxY);
		existing.width = existing.maxX - existing.minX;
		existing.height = existing.maxY - existing.minY;
		existing.candidateCommandIds = Array.from(
			new Set([...(existing.candidateCommandIds ?? []), ...(current.candidateCommandIds ?? [])])
		);
	}

	return Array.from(groups.values());
};

let sceneBatchRing: SceneBatchRing | null = null;
let sceneBatchScratch = new Uint8Array(0);
let sceneBatchDecoder = new TextDecoder();
let sceneBatchCanDecodeShared = false;

const handleWorkerMessage = (event: MessageEvent) => {
	const { type, data } = event.data;
	if (type === "scene-batch-ring-init") {
		sceneBatchRing = new SceneBatchRing(data.buffer as SharedArrayBuffer);
		try {
			sceneBatchDecoder.decode(new Uint8Array(data.buffer as SharedArrayBuffer, 8, 1));
			sceneBatchCanDecodeShared = true;
		} catch {
			sceneBatchCanDecodeShared = false;
			sceneBatchDecoder = new TextDecoder();
		}
		return;
	}
	if (type === "scene-batch-ring" || type === "scene-batch-transfer") {
		let text: string | undefined;
		if (type === "scene-batch-ring" && sceneBatchCanDecodeShared) {
			try { text = sceneBatchRing!.readText(data.length, sceneBatchDecoder); }
			catch { sceneBatchCanDecodeShared = false; sceneBatchDecoder = new TextDecoder(); }
		}
		if (text === undefined) {
			if (type === "scene-batch-ring" && sceneBatchScratch.length < data.length) sceneBatchScratch = new Uint8Array(data.length);
			const bytes = type === "scene-batch-ring" ? sceneBatchRing!.read(data.length, sceneBatchScratch) : new Uint8Array(data.buffer);
			text = sceneBatchDecoder.decode(bytes);
		}
		const batch = JSON.parse(text) as unknown[];
		if (batch.length > 0) activeSceneBatch = { items: batch, index: 0 };
		drainDeferredMessages();
		return;
	}
	if (
		type === "resize" ||
		type === "render-full" ||
		type === "begin-init-stream" ||
		type === "finish-init-stream" ||
		type === "render-increment-batch" ||
		type === "finish-command-stroke" ||
		type === "sync-scene" ||
		type === "render-flat-points-scene" ||
		type === "render-dirty" ||
		type === "render-dirty-regions" ||
		type === "rerender-scene" ||
		type === "dispose"
	) {
		flushSceneRender();
	}

	if (type === "lab-configure") {
		labSetEnabled(data?.enabled === true);
		if (!labEnabled()) {
			if (workerMarkFlushRafId !== null) {
				cancelAnimationFrame(workerMarkFlushRafId);
				workerMarkFlushRafId = null;
			}
			firstPaintMarked = false;
		}
		return;
	}

	if (type === "init-canvas") {
		offscreenCanvas = data.canvas as OffscreenCanvas;
		viewport = { width: data.width, height: data.height, dpr: data.dpr };
		mainCtx = offscreenCanvas.getContext("2d");
		configureContext();
		return;
	}

	if (type === "resize") {
		viewport = { width: data.width, height: data.height, dpr: data.dpr };
		configureContext();
		renderFullScene();
		return;
	}

	if (type === "flat-points") {
		const generation = ++projectionGeneration;
		taskScheduler.cancelEpoch(generation - 1);
		taskScheduler.setActiveEpoch(generation);
		const projection = new SceneEngine();
		const steps = projection.rebuildFromCommandsSteps(data.commands as Command[], data.pageId);
		let exportSteps: Generator<void, FlatPoint[]> | null = null;
		const runProjectionSlice = (deadline: number) => {
			if (generation !== projectionGeneration) return;
			while (performance.now() < deadline) {
				if (!exportSteps) {
					if (!steps.next().done) continue;
					exportSteps = projection.exportFlatPointsSteps(new Set(data.transformingCmdIds ?? []));
				}
				const result = exportSteps.next();
				if (!result.done) continue;
				self.postMessage({ type: "flat-points-result", points: result.value, requestId: data.requestId });
				return;
			}
			taskScheduler.schedule("background", runProjectionSlice, { key: "flat-points", epoch: generation });
		};
		taskScheduler.schedule("background", runProjectionSlice, { key: "flat-points", epoch: generation });
		return;
	}

	if (type === "flat-points-from-scene") {
		const points = sceneEngine.exportFlatPoints(new Set(data.transformingCmdIds ?? []));
		self.postMessage({ type: "flat-points-result", points, requestId: data.requestId });
		return;
	}

	if (type === "render-full") {
		syncSceneCommands(data.commands as Command[], data.pageId, data.transformingCmdIds, true);
		return;
	}

	if (type === "begin-init-stream") {
		if (pendingSceneRenderFrame !== null) cancelAnimationFrame(pendingSceneRenderFrame);
		pendingSceneRenderFrame = null;
		pendingSceneDirty = [];
		sceneSnapshotPending = true;
		if (dependencyTimer) clearTimeout(dependencyTimer);
		dependencyTimer = undefined;
		exportedRenderFrame = null;
		exportedRenderEpoch = -1;
		presentedRevision = null;
		unpaintedSceneState = true;
		initStreamValid = true;
		if (typeof data?.pageId === "number") {
			currentPageId = data.pageId;
		}
		sceneCommands.clear();
		currentTransformingIds.clear();
		sceneEngine.reset(currentPageId);
		sceneEngine.beginBulkLoad();
		initRenderFinished = false;
		initCanvasStarted = false;
		firstPaintMarked = false;
		pendingInitSceneCommands = [];
		for (const [id, command] of liveSceneCommandsDuringInit) {
			if (command.pageId !== currentPageId) liveSceneCommandsDuringInit.delete(id);
		}
		return;
	}

	if (type === "append-init-points") {
		const points = (data.points as FlatPoint[]) ?? [];
		appendFlatPointsToCanvas(points);
		return;
	}

	if (type === "append-init-binary-chunk") {
		const chunk = data as InitRenderBinaryChunkData;
		if (!validateInitRenderBinaryChunk(chunk, new DataView(chunk.buffer))) {
			initStreamValid = false;
			self.postMessage({ type: "scene-resync-required", reason: "invalid-render-chunk" });
			return;
		}
		if (mainCtx && offscreenCanvas) {
			appendInitRenderBinaryChunkToCanvas(data as InitRenderBinaryChunkData);
			return;
		}
		const points = decodeInitRenderBinaryChunk(data as InitRenderBinaryChunkData);
		if (points.length === 0) return;
		points.forEach((point) => {
			appendSceneFlatPoint(point);
			sceneEngine.ingestFlatPoint(point);
		});
		self.postMessage({
			type: "init-render-points-decoded",
			epoch: chunk.epoch,
			points,
			snapshotVersion: (data as InitRenderBinaryChunkData).snapshotVersion,
			chunkIndex: (data as InitRenderBinaryChunkData).chunkIndex,
		});
		return;
	}

	if (type === "init-scene-barrier") {
		sceneSnapshotPending = false;
		const missingElementIds = initStreamValid && !sceneEngine.needsResync ? sceneEngine.quarantineMissingElements() : [];
		const valid = initStreamValid && !sceneEngine.needsResync && !sceneEngine.hasPendingDependencies();
		if (valid) {
			if (missingElementIds.length > 0) presentedRevision = null;
			self.postMessage({ type: "scene-history-incomplete", ids: missingElementIds });
		}
		self.postMessage({ type: "init-scene-barrier-result", requestId: data.requestId, valid });
		return;
	}

	if (type === "finish-init-stream") {
		ensureInitCanvasStarted();
		const tailRefs = sceneEngine.finishAllOpenStrokes();
		if (mainCtx) sceneEngine.renderAtomRefs(mainCtx, tailRefs, viewport.width, viewport.height);
		sceneSnapshotPending = false;
		initRenderFinished = true;
		sceneEngine.endBulkLoad();
		// Reconcile single-point and translucent strokes after their streamed atoms
		// have already provided first paint. This does not gate progressive display.
		const steps = renderFullSceneSteps();
		const runSlice = (deadline = performance.now() + 4) => {
			while (performance.now() < deadline) {
				const result = steps.next();
				if (!result.done) continue;
				sceneTaskInProgress = false;
				applyPendingInitSceneOperations();
				if (mainCtx) markWorkerRenderComplete(result.value, "init-stream-final");
				drainDeferredMessages();
				return;
			}
			sceneTaskInProgress = true;
			taskScheduler.schedule("foreground", runSlice);
		};
		runSlice();
		return;
	}

	if (type === "set-init-scene-operations") {
		if (typeof data.pageId === "number") currentPageId = data.pageId;
		const merged = new Map(pendingInitSceneCommands.map((command) => [command.id, command]));
		for (const command of (data.commands as Command[]) ?? []) merged.set(command.id, command);
		pendingInitSceneCommands = Array.from(merged.values());
		applyPendingInitSceneOperations();
		return;
	}

	if (type === "render-increment-batch") {
		const entries = data as IncrementBatchItem[];
		let entryIndex = 0;
		let pointIndex = 0;
		const runSlice = (deadline = performance.now() + 4) => {
			while (entryIndex < entries.length) {
				const entry = entries[entryIndex]!;
				const end = Math.min(pointIndex + 128, entry.points.length);
				renderIncrementalPoints(entry.cmd, entry.points.slice(pointIndex, end));
				pointIndex = end;
				if (pointIndex >= entry.points.length) { entryIndex += 1; pointIndex = 0; }
				if (performance.now() >= deadline) break;
			}
			if (entryIndex < entries.length) {
				sceneTaskInProgress = true;
				taskScheduler.schedule("foreground", runSlice);
				return;
			}
			if (typeof event.data.dispatchSeq === "number") processedDispatchSeq = event.data.dispatchSeq;
			sceneTaskInProgress = false;
			drainDeferredMessages();
		};
		runSlice();
		return;
	}

	if (type === "finish-command-stroke") {
		const cmdId = typeof data?.cmdId === "string" ? data.cmdId : "";
		if (cmdId) finishIncrementalCommand(cmdId);
		return;
	}

	if (type === "sync-scene") {
		exportedRenderFrame = null;
		exportedRenderEpoch = -1;
		syncSceneCommands(data.commands as Command[], data.pageId, data.transformingCmdIds, false);
		return;
	}

	if (type === "render-flat-points-scene") {
		exportedRenderFrame = null;
		exportedRenderEpoch = -1;
		currentPageId = data.pageId as number;
		const points = (data.points as FlatPoint[]) ?? [];
		sceneCommands.clear();
		sceneEngine.reset(currentPageId);
		points.forEach((point) => {
			appendSceneFlatPoint(point);
			sceneEngine.ingestFlatPoint(point);
		});
		sceneEngine.finishAllOpenStrokes();
		renderFullScene();
		return;
	}

	if (type === "render-dirty") {
		if (data.pageId === currentPageId) {
			renderDirtyRect(data.rect as Rect, data.transformingCmdIds as string[]);
		}
		return;
	}

	if (type === "update-command-state") {
		const cmd = data.cmd as Command;
		if (cmd.type === "scene-op" && cmd.sceneOperation) {
			if (!initRenderFinished) {
				liveSceneCommandsDuringInit.set(cmd.id, cmd);
				if (typeof data.dispatchSeq === "number") processedDispatchSeq = data.dispatchSeq;
				return;
			}
			sceneCommands.set(cmd.id, cloneCommandMetadata(cmd));
			const operation = cmd.sceneOperation;
			const steps = renderSceneOperation(operation);
			const runOperationSlice = (deadline = performance.now() + 4) => {
				while (performance.now() < deadline) {
					const result = steps.next();
					if (!result.done) continue;
					sceneTaskInProgress = false;
					if (operation.kind === "element.transform" && result.value) {
						self.postMessage({ type: "scene-operation-rendered", opId: operation.opId, epoch: data.epoch });
					} else if (result.value && labEnabled()) {
						flushSceneRender();
						self.postMessage({ type: "lab:operation-rendered", opId: operation.opId });
					}
					if (typeof data.dispatchSeq === "number") processedDispatchSeq = data.dispatchSeq;
					drainDeferredMessages();
					return;
				}
				sceneTaskInProgress = true;
				taskScheduler.schedule("foreground", runOperationSlice);
			};
			runOperationSlice();
			return;
		}
		const existing = sceneCommands.get(cmd.id);
		if (existing) {
			existing.type = cmd.type;
			existing.tool = cmd.tool;
			existing.color = cmd.color;
			existing.size = cmd.size;
			existing.pageId = cmd.pageId;
			existing.isDeleted = cmd.isDeleted;
			existing.lamport = cmd.lamport;
			existing.box = { ...cmd.box };
		} else {
			sceneCommands.set(cmd.id, cloneCommandMetadata(cmd));
		}
		sceneEngine.setLegacyCommandState(cmd);
		if (typeof data.dispatchSeq === "number") processedDispatchSeq = data.dispatchSeq;
		return;
	}

	if (type === "get-render-watermarks") {
		self.postMessage({ type: "render-watermarks", requestId: data.requestId, epoch: data.epoch,
			sceneRevision: sceneEngine.getSceneRevision(), presentedRevision, processedDispatchSeq });
		return;
	}

	if (type === "get-render-ir") {
		const epoch = Number(data.epoch);
		if (!mainCtx || !initRenderFinished || sceneEngine.needsResync || sceneEngine.hasPendingDependencies() || sceneEngine.hasQuarantinedElements()) {
			self.postMessage({ type: "render-ir", requestId: data.requestId, epoch, buffer: null });
			return;
		}
		const previous = exportedRenderEpoch === epoch ? exportedRenderFrame : null;
		const delta = previous && data.baseRevision === previous.revision ? sceneEngine.getRenderIRDelta(previous) : null;
		const result = delta ?? sceneEngine.getRenderIR();
		const bytes = encodeRenderIR(result);
		exportedRenderFrame = delta && previous ? applyRenderIRDelta(previous, delta, false) : result as RenderIRFrame;
		exportedRenderEpoch = epoch;
		self.postMessage({ type: "render-ir", requestId: data.requestId, epoch, buffer: bytes.buffer }, { transfer: [bytes.buffer as ArrayBuffer] });
		return;
	}

	if (type === "remove-command-state") {
		const cmdId = typeof data.cmdId === "string" ? data.cmdId : "";
		if (cmdId) {
			sceneCommands.delete(cmdId);
			sceneEngine.removeElement(cmdId);
			activeStrokeIds.delete(cmdId);
		}
		return;
	}

	if (type === "get-command-points") {
		const requestId = typeof data.requestId === "string" ? data.requestId : "";
		const cmdIds = Array.isArray(data.cmdIds) ? (data.cmdIds as string[]) : [];
		const commands = cmdIds.map((cmdId) => ({
			cmdId,
			points: sceneEngine.getElementPoints(cmdId),
		}));
		self.postMessage({ type: "command-points-result", requestId, commands });
		return;
	}

	if (type === "render-dirty-regions") {
		if (data.pageId === currentPageId) {
			renderDirtyRegions((data.rects as Rect[]) ?? [], data.transformingCmdIds as string[]);
		}
		return;
	}

	if (type === "compute-erase-targets") {
		const projection = Array.isArray(data.commands) ? new SceneEngine() : sceneEngine;
		if (projection !== sceneEngine) {
			projection.rebuildFromCommands(data.commands as Command[], Number(data.pageId ?? currentPageId));
		}
		const targets = projection.computeEraseTargets(
			(data.points as Point[]) ?? [],
			Number(data.size ?? 15),
			Number(data.width ?? viewport.width),
			Number(data.height ?? viewport.height),
			data.wholeObjects === true
		);
		self.postMessage({ type: "erase-targets-result", requestId: data.requestId, targets });
		return;
	}

	if (type === "scene-hit-test") {
		const elementId = sceneEngine.hitTestTopmost(
			Number(data.x ?? 0),
			Number(data.y ?? 0),
			viewport.width,
			viewport.height
		);
		self.postMessage({
			type: "scene-hit-result",
			requestId: data.requestId,
			elementId,
			bounds: elementId ? sceneEngine.getElementBounds(elementId) : null,
		});
		return;
	}

	if (type === "scene-query-elements") {
		const rect = data.rect as Rect;
		const elementIds = sceneEngine.queryElements(rect, viewport.width, viewport.height);
		const bounds = elementBounds(new Set(elementIds));
		self.postMessage({ type: "scene-query-result", requestId: data.requestId, elementIds, bounds });
		return;
	}

	if (type === "rerender-scene") {
		currentPageId = data.pageId as number;
		currentTransformingIds = new Set((data.transformingCmdIds as string[]) ?? []);
		renderFullScene();
		return;
	}

	if (type === "merge-dirty-rects") {
		const merged = mergeRects(data.rects as Rect[]);
		self.postMessage({ type: "merge-dirty-rects-result", rects: merged, epoch: data.epoch });
		return;
	}

	if (type === "dispose") {
		if (pendingSceneRenderFrame !== null) cancelAnimationFrame(pendingSceneRenderFrame);
		pendingSceneRenderFrame = null;
		pendingSceneDirty = [];
		pendingFramePlan = null;
		stagedRebuildActive = false;
		sceneSnapshotPending = false;
		presentedRevision = null;
		unpaintedSceneState = false;
		projectionGeneration += 1;
		taskScheduler.cancelEpoch(projectionGeneration);
		taskScheduler.setActiveEpoch(projectionGeneration);
		exportedRenderFrame = null;
		exportedRenderEpoch = -1;
		activeStrokeIds.clear();
		sceneCommands.clear();
		sceneEngine.reset(0);
		pendingInitSceneCommands = [];
		liveSceneCommandsDuringInit.clear();
		initRenderFinished = false;
		initCanvasStarted = false;
		firstPaintMarked = false;
		if (workerMarkFlushRafId !== null) {
			cancelAnimationFrame(workerMarkFlushRafId);
			workerMarkFlushRafId = null;
		}
		currentTransformingIds.clear();
		offscreenCanvas = null;
		mainCtx = null;
	}
};

function drainDeferredMessages() {
	if (drainingMessages || sceneTaskInProgress) return;
	if (pendingSceneDirty.length > 0 && pendingSceneRenderFrame === null) pendingSceneRenderFrame = requestAnimationFrame(() => flushSceneRender());
	drainingMessages = true;
	const runSlice = (deadline = performance.now() + 4) => {
		while (!sceneTaskInProgress && (activeSceneBatch !== null || deferredMessageHead < deferredMessages.length)) {
			let message: MessageEvent;
			if (activeSceneBatch) {
				const batch = activeSceneBatch;
				message = new MessageEvent("message", { data: { type: "update-command-state", data: batch.items[batch.index++] } });
				if (batch.index === batch.items.length) activeSceneBatch = null;
			} else message = deferredMessages[deferredMessageHead++]!;
			handleWorkerMessage(message);
			if (performance.now() >= deadline) break;
		}
		if (deferredMessageHead >= 1024 && deferredMessageHead * 2 >= deferredMessages.length) {
			deferredMessages.splice(0, deferredMessageHead);
			deferredMessageHead = 0;
		}
		if (sceneTaskInProgress) { drainingMessages = false; return; }
		if (activeSceneBatch || deferredMessageHead < deferredMessages.length) { taskScheduler.schedule("foreground", runSlice); return; }
		deferredMessages.length = 0;
		deferredMessageHead = 0;
		drainingMessages = false;
		if (pendingSceneDirty.length > 0 && pendingSceneRenderFrame === null) pendingSceneRenderFrame = requestAnimationFrame(() => flushSceneRender());
	};
	runSlice();
}

self.onmessage = (event: MessageEvent) => {
	// Rectangle merging does not read the scene and can serve interaction work
	// while a large scene batch is yielding between slices.
	if ((sceneTaskInProgress || drainingMessages) && event.data.type === "merge-dirty-rects") {
		const data = event.data.data;
		self.postMessage({ type: "merge-dirty-rects-result", rects: mergeRects(data.rects as Rect[]), epoch: data.epoch });
		return;
	}
	if (sceneTaskInProgress || drainingMessages) {
		const previous = deferredMessages.length > deferredMessageHead ? deferredMessages[deferredMessages.length - 1] : undefined;
		const currentData = event.data.data;
		const previousData = previous?.data.data;
		if (event.data.type === "render-dirty" && previous?.data.type === "render-dirty" &&
			currentData.pageId === previousData.pageId &&
			JSON.stringify(currentData.transformingCmdIds) === JSON.stringify(previousData.transformingCmdIds)) {
			previousData.rect = mergeBounds(previousData.rect as Rect, currentData.rect as Rect);
		} else deferredMessages.push(event);
	} else handleWorkerMessage(event);
};
