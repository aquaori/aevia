// File role: pointer-event orchestration that ties interaction state, commands, transport, and rendering together.
import { v4 as uuidv4 } from "uuid";
import type { Ref } from "vue";
import { useLamportStore } from "../store/lamportStore";
import { canvasRef, ctx } from "../service/canvas";
import {
	SCENE_SCHEMA_VERSION,
	type AffineMatrix,
	type Command,
	type EditorTool,
	type EraseTarget,
	type Point,
	type SceneElementDescriptor,
	type SceneElementStyle,
	type StrokePattern,
	type TextPatch,
	type aabbBox,
} from "@collaborative-whiteboard/shared";
import { builtinToolRegistry } from "../scene/toolRegistry";
import { stickerAssetByValue } from "../scene/stickerAssets";
import { recognizeHandDrawnShape, type RecognizedShape } from "../utils/shapeRecognizer";
import { SceneEngine } from "../scene/sceneEngine";
import { splitGraphemes } from "../scene/graphemes";
import {
	getInitialStrokeWidth,
	getNextStrokeWidth,
	resolveStrokeStyle,
} from "../service/strokeRasterizer";
import type { PointerHotState, ProductPreviewState } from "../states/roomInteractionState";
import { getCollabPressurePolicy, shouldFlushCommandUpdate } from "../service/collabPressurePolicy";
import {
	createStrokeInputSampler,
	resolveStrokeStartPressure,
	simplifyStrokeSamples,
	type RawPointerSample,
	type StrokeInputSample,
} from "../service/strokeInputSampler";
import { labEnabled, labMark, labSpanEnd, labSpanStart } from "../instrumentation/labMarks";
import {
	LAB_MARK_LOCAL_PAINT_DONE,
	LAB_MARK_NET_FLUSH,
	LAB_MARK_POINTER_DOWN,
	LAB_SPAN_POINTER_STROKE,
} from "../instrumentation/labMarkNames";

type Tool = EditorTool;
type InteractionMode = "none" | "box-selecting" | "dragging" | "resizing" | "rotating";
type HandleType = "tl" | "tm" | "tr" | "mr" | "br" | "bm" | "bl" | "ml" | "rotate" | "body" | null;

interface TransformAnimState {
	progress: number;
	phase: "entering" | "dragging" | "exiting";
	initialBox: aabbBox | null;
}

interface PendingStrokeStart {
	id: string;
	initialSample: StrokeInputSample;
	pointerType: string;
}

interface RoomPointerControllerOptions {
	canUseTool?: (tool: Tool) => boolean;
	currentTool: Ref<Tool>;
	currentColor: Ref<string>;
	currentBrushOpacity: Ref<number | undefined>;
	currentSize: Ref<number>;
	currentStrokePattern: Ref<StrokePattern>;
	currentSticker: Ref<string>;
	currentPageId: Ref<number>;
	roomId: Ref<string>;
	userId: Ref<string>;
	username: Ref<string>;
	isDrawing: Ref<boolean>;
	activePointerId: Ref<number | null>;
	currentDrawingId: Ref<string | null>;
	cursorX: Ref<number>;
	cursorY: Ref<number>;
	interactionMode: Ref<InteractionMode>;
	activeTransformHandle: Ref<HandleType>;
	dragStartPos: Ref<{ x: number; y: number } | null>;
	selectionRect: Ref<{ x: number; y: number; w: number; h: number } | null>;
	selectedCommandIds: Ref<Set<string>>;
	transformingCmdIds: Ref<Set<string>>;
	initialCmdsState: Ref<Map<string, Point[]>>;
	previewTransform: Ref<AffineMatrix | null>;
	initialGroupBox: Ref<aabbBox | null>;
	selectedSceneBounds: Ref<aabbBox | null>;
	productPreview: Ref<ProductPreviewState | null>;
	canvasCursor: Ref<string>;
	transformAnim: Ref<TransformAnimState | null>;
	activeMenu: Ref<"pen" | "eraser" | "color" | "more" | "plugins" | null>;
	commands: Ref<Command[]>;
	commandMap: Map<string, Command>;
	lastXRef: Ref<number>;
	lastYRef: Ref<number>;
	lastWidthRef: Ref<number>;
	pointerHotState: PointerHotState;
	interactionController: ReturnType<typeof import("../controllers/interactionController").createInteractionController>;
	canvasRuntime: {
		eraseDirtyRect: (rect: aabbBox, transformingCmdIds?: Set<string>) => void;
	};
	renderIncrementalCommand?: (
		cmd: Command,
		points: Point[],
		source?: "local" | "remote"
	) => void;
	renderSinglePointCommand?: (cmd: Command, source?: "local" | "remote") => void;
	finishIncrementalCommand?: (cmd: Command) => void;
	isOffscreenMainCanvas?: () => boolean;
	syncCommandState?: (cmd: Command) => void;
	waitForSceneOperationRender?: (opId: string, timeoutMs?: number) => Promise<void>;
	send: (type: string, data: unknown) => boolean;
	pushCommand: (cmdPartial: Partial<Command>) =>
		| { ok: boolean; error?: string; command?: Command }
		| undefined;
	renderCanvas: () => void;
	hydrateCommandPoints?: (cmdIds: string[]) => Promise<void>;
	computeEraseTargets: (
		points: Point[],
		size: number,
		wholeObjects: boolean
	) => Promise<EraseTarget[]>;
	hitTestScene: (x: number, y: number) => Promise<{ elementId: string | null; bounds: aabbBox | null }>;
	querySceneElements: (rect: aabbBox) => Promise<{ elementIds: string[]; bounds: aabbBox | null }>;
	requestTextInput: (input: {
		kind: "text" | "sticky";
		elementId: string;
		box: aabbBox;
		isExisting?: boolean;
		initialText?: string;
		textLayout?: SceneElementDescriptor["textLayout"];
		matrix?: AffineMatrix;
		onChange?: (value: string, reason: "input" | "ime") => void;
		initialStyle?: Partial<SceneElementStyle>;
		onStyleChange?: (style: Partial<SceneElementStyle>) => void;
		onGroupBoundary?: () => void;
		onRemoteText?: () => string | null;
		onBoxChange?: (box: aabbBox) => boolean;
	}) => Promise<string | null>;
	editingStickyId?: Ref<string | null>;
	snapToShape?: Ref<boolean>;
	getCommandBoundingBox: (cmd: Command) => aabbBox | null;
	getGroupBoundingBox: (
		cmdIds: Set<string>,
		commands: Command[],
		currentPageId: number
	) => aabbBox | null;
	onToolStateUpdated?: () => void;
}

export const createRoomPointerController = (options: RoomPointerControllerOptions) => {
	let frameRequestId: number | null = null;
	let hasPendingCursorFrame = false;
	let hasPendingPointerSync = false;
	let latestCursorFrame = { x: 0, y: 0 };
	let pendingStrokeSamples: StrokeInputSample[] = [];
	let pendingStrokeStart: PendingStrokeStart | null = null;
	let lastCanonicalSample: StrokeInputSample | null = null;
	let lastPointerSyncAt = 0;
	let lastCommandUpdateSentAt = 0;
	let pendingCommandUpdateTimer: ReturnType<typeof setTimeout> | null = null;
	const strokeInputSampler = createStrokeInputSampler();
	let productGestureStart: { x: number; y: number } | null = null;
	const activeDownPointers = new Set<number>();
	let shapeEditGestureActive = false;
	let holdSnapTimer: ReturnType<typeof setTimeout> | null = null;
	let holdSnapAnchor: { x: number; y: number } | null = null;
	let snappedShapeResult: RecognizedShape | null = null;
	let snappedSourceCmdId: string | null = null;

	const clearHoldSnapTimer = () => {
		if (holdSnapTimer) {
			clearTimeout(holdSnapTimer);
			holdSnapTimer = null;
		}
	};

	const triggerHoldSnap = () => {
		holdSnapTimer = null;
		if (!options.isDrawing.value || !options.currentDrawingId.value || snappedShapeResult) return;
		if (!options.snapToShape?.value) return;
		if (options.currentTool.value !== "pen" && options.currentTool.value !== "pencil") return;
		const pts = options.pointerHotState.currentPathPoints;
		if (pts.length < 6 || !canvasRef.value) return;
		const rect = canvasRef.value.getBoundingClientRect();
		const aspect = rect.width > 0 && rect.height > 0 ? rect.width / rect.height : 16 / 9;
		const recognized = recognizeHandDrawnShape(pts, aspect);
		if (!recognized) return;

		const sourceId = options.currentDrawingId.value;
		snappedShapeResult = recognized;
		snappedSourceCmdId = sourceId;
		// Hide the rough freehand stroke immediately and preview the snapped geometric shape
		pushSceneHistoryToggle(sourceId, sourceId, false);
		options.productPreview.value = {
			tool: recognized.kind,
			start: { ...recognized.start },
			end: { ...recognized.end },
			points: [],
		};
		options.renderCanvas();
	};

	const scheduleHoldSnap = (x: number, y: number) => {
		if (!options.snapToShape?.value || snappedShapeResult) return;
		if (options.currentTool.value !== "pen" && options.currentTool.value !== "pencil") return;
		if (holdSnapAnchor && Math.hypot(x - holdSnapAnchor.x, y - holdSnapAnchor.y) < 6) return;
		holdSnapAnchor = { x, y };
		clearHoldSnapTimer();
		holdSnapTimer = setTimeout(triggerHoldSnap, 420);
	};

	const tidySelectedElements = (mode: "grid" | "byColor" = "grid") => {
		const ids = Array.from(options.selectedCommandIds.value);
		if (ids.length < 2) return false;

		const items: Array<{ id: string; box: aabbBox; colorKey: string }> = [];
		for (const id of ids) {
			const scene = buildSingleElementScene(id);
			const box = scene.getElementBounds(id);
			if (!box) continue;
			const editorState = scene.getTextEditorState(id);
			const colorKey = (editorState?.descriptor.style.fillColor || editorState?.descriptor.style.color || "#fff7cc").toLowerCase();
			items.push({ id, box, colorKey });
		}
		if (items.length < 2) return false;

		const originX = Math.min(...items.map((item) => item.box.minX));
		const originY = Math.min(...items.map((item) => item.box.minY));
		const gapX = 0.018;
		const gapY = 0.024;
		const targets: Array<{ elementId: string; deltaMatrix: [number, number, number, number, number, number] }> = [];

		let unionBox: aabbBox | null = null;
		const includeBox = (b: aabbBox) => {
			if (!unionBox) {
				unionBox = { ...b };
			} else {
				const minX = Math.min(unionBox.minX, b.minX);
				const minY = Math.min(unionBox.minY, b.minY);
				const maxX = Math.max(unionBox.maxX, b.maxX);
				const maxY = Math.max(unionBox.maxY, b.maxY);
				unionBox = { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
			}
		};

		if (mode === "byColor") {
			const groups = new Map<string, typeof items>();
			for (const item of items) {
				const list = groups.get(item.colorKey) ?? [];
				list.push(item);
				groups.set(item.colorKey, list);
			}
			let cursorX = originX;
			for (const group of groups.values()) {
				group.sort((a, b) => a.box.minY - b.box.minY || a.box.minX - b.box.minX);
				let cursorY = originY;
				let colWidth = 0;
				for (const item of group) {
					const dx = cursorX - item.box.minX;
					const dy = cursorY - item.box.minY;
					targets.push({ elementId: item.id, deltaMatrix: [1, 0, 0, 1, dx, dy] });
					includeBox({
						minX: cursorX,
						minY: cursorY,
						maxX: cursorX + item.box.width,
						maxY: cursorY + item.box.height,
						width: item.box.width,
						height: item.box.height,
					});
					cursorY += item.box.height + gapY;
					colWidth = Math.max(colWidth, item.box.width);
				}
				cursorX += colWidth + gapX * 1.4;
			}
		} else {
			items.sort((a, b) => (Math.abs(a.box.minY - b.box.minY) > 0.04 ? a.box.minY - b.box.minY : a.box.minX - b.box.minX));
			const cols = Math.max(2, Math.ceil(Math.sqrt(items.length)));
			const maxW = Math.max(...items.map((item) => item.box.width));
			const maxH = Math.max(...items.map((item) => item.box.height));
			items.forEach((item, index) => {
				const col = index % cols;
				const row = Math.floor(index / cols);
				const targetX = originX + col * (maxW + gapX);
				const targetY = originY + row * (maxH + gapY);
				const dx = targetX - item.box.minX;
				const dy = targetY - item.box.minY;
				targets.push({ elementId: item.id, deltaMatrix: [1, 0, 0, 1, dx, dy] });
				includeBox({
					minX: targetX,
					minY: targetY,
					maxX: targetX + item.box.width,
					maxY: targetY + item.box.height,
					width: item.box.width,
					height: item.box.height,
				});
			});
		}

		const opId = uuidv4();
		const lamport = useLamportStore().getNextLamport();
		const result = options.pushCommand({
			id: opId,
			type: "scene-op",
			timestamp: Date.now(),
			userId: options.userId.value,
			roomId: normalizedRoomId(),
			pageId: options.currentPageId.value,
			isDeleted: false,
			lamport,
			box: { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 },
			schemaVersion: SCENE_SCHEMA_VERSION,
			sceneOperation: {
				schemaVersion: SCENE_SCHEMA_VERSION,
				opId,
				elementId: targets[0]!.elementId,
				actorId: options.userId.value,
				roomId: normalizedRoomId(),
				pageId: options.currentPageId.value,
				lamport,
				historyGroupId: opId,
				kind: "element.transform",
				payload: { targets },
			},
		});
		if (result?.ok) {
			options.selectedSceneBounds.value = unionBox;
			options.renderCanvas();
			return true;
		}
		return false;
	};

	const buildSingleElementScene = (elementId: string) => {
		const historyGroups = new Set<string>();
		const relevant: Command[] = [];
		const toggles: Command[] = [];
		for (const command of options.commands.value) {
			if (command.type !== "scene-op" || !command.sceneOperation) continue;
			const op = command.sceneOperation;
			if (op.kind === "history.toggle") {
				toggles.push(command);
				continue;
			}
			const matches =
				op.kind === "element.transform" || op.kind === "element.erase"
					? op.payload.targets.some((target) => target.elementId === elementId)
					: op.kind === "element.delete"
						? op.payload.elementIds.includes(elementId)
						: op.elementId === elementId;
			if (matches) {
				relevant.push(command);
				if (op.historyGroupId) historyGroups.add(op.historyGroupId);
			}
		}
		for (const toggle of toggles) {
			const groupId = toggle.sceneOperation?.kind === "history.toggle" ? toggle.sceneOperation.payload.targetHistoryGroupId : "";
			if (historyGroups.has(groupId)) relevant.push(toggle);
		}
		const scene = new SceneEngine();
		scene.rebuildFromCommands(relevant, options.currentPageId.value);
		return scene;
	};
	let currentStrokeSourceIndex = 0;
	let eraseHistoryGroupId: string | null = null;
	let eraseProcessedPointCount = 0;
	let eraseFlushRequested = false;
	let eraseFlushPromise: Promise<void> | null = null;
	let strokePaintSpanOpen = false;
	const rasterTool = (tool: EditorTool) =>
		tool === "pencil" || tool === "highlighter" ? tool : tool === "eraser" ? "eraser" : "pen";

	const toRawPointerSample = (
		event: PointerEvent,
		canvasOffset?: { left: number; top: number }
	): RawPointerSample => {
		const coordinates = canvasOffset
			? {
					x: event.clientX - canvasOffset.left,
					y: event.clientY - canvasOffset.top,
					pressure: event.pressure || 0.5,
				}
			: options.interactionController.getCoordinates(canvasRef.value, event);
		return {
			x: coordinates.x,
			y: coordinates.y,
			pressure: coordinates.pressure,
			pointerType: event.pointerType,
			timeStamp: event.timeStamp,
		};
	};

	const getCoalescedPointerEvents = (event: PointerEvent) => {
		const coalesced = event.getCoalescedEvents?.() ?? [];
		if (coalesced.length === 0) return [event];
		const events = [...coalesced];
		const last = events[events.length - 1];
		if (
			!last ||
			last.timeStamp !== event.timeStamp ||
			last.clientX !== event.clientX ||
			last.clientY !== event.clientY
		) {
			events.push(event);
		}
		return events;
	};

	const scheduleFrameFlush = () => {
		if (frameRequestId !== null) {
			return;
		}

		frameRequestId = window.requestAnimationFrame(() => {
			frameRequestId = null;
			flushFrameWork();
			const hasFlushableStrokeSamples =
				pendingStrokeSamples.length > 0 &&
				(!pendingStrokeStart || pendingStrokeSamples.length >= 2);
			if (
				hasPendingCursorFrame ||
				hasPendingPointerSync ||
				hasFlushableStrokeSamples
			) {
				scheduleFrameFlush();
			}
		});
	};

	const cancelFrameFlush = () => {
		if (frameRequestId !== null) {
			window.cancelAnimationFrame(frameRequestId);
			frameRequestId = null;
		}
	};

	const clearPendingCommandUpdateTimer = () => {
		if (pendingCommandUpdateTimer) {
			clearTimeout(pendingCommandUpdateTimer);
			pendingCommandUpdateTimer = null;
		}
	};

	const editText = async (elementId: string, descriptor: SceneElementDescriptor, characters: Array<{ charId: string; grapheme: string }> = [], existing = false, matrix?: AffineMatrix) => {
		let created = existing;
		let createdStyle = { ...descriptor.style };
		let draftStyle = { ...descriptor.style };
		let currentCharacters = [...characters];
		let historyGroupId = existing ? uuidv4() : elementId;
		let lastInputAt = performance.now();
		const historyGroups = new Set<string>();
		const applyText = (value: string, reason: "input" | "ime") => {
			const graphemes = splitGraphemes(value);
			if (
				graphemes.length === currentCharacters.length &&
				graphemes.every((grapheme, index) => grapheme === currentCharacters[index]?.grapheme)
			) return;
			if (!created) {
				const result = pushSceneCreate(elementId, {
					...descriptor,
					style: { ...draftStyle },
				});
				if (!result?.ok) return;
				created = true;
				createdStyle = { ...draftStyle };
				options.productPreview.value = null;
				historyGroups.add(elementId);
			}
			const now = performance.now();
			if (existing && now - lastInputAt > 750) historyGroupId = uuidv4();
			let commonPrefix = 0;
			while (
				commonPrefix < currentCharacters.length &&
				commonPrefix < graphemes.length &&
				currentCharacters[commonPrefix]!.grapheme === graphemes[commonPrefix]
			) commonPrefix += 1;
			const patches: TextPatch[] = [];
			let nextCharacters: Array<{ charId: string; grapheme: string }>;
			if (commonPrefix === currentCharacters.length) {
				nextCharacters = [...currentCharacters];
				let afterId = nextCharacters[nextCharacters.length - 1]?.charId ?? null;
				for (const grapheme of graphemes.slice(commonPrefix)) {
					const charId = uuidv4();
					patches.push({ type: "insert", charId, afterId, grapheme });
					nextCharacters.push({ charId, grapheme });
					afterId = charId;
				}
			} else if (commonPrefix === graphemes.length) {
				for (const character of currentCharacters.slice(commonPrefix)) patches.push({ type: "delete", charId: character.charId });
				nextCharacters = currentCharacters.slice(0, commonPrefix);
			} else {
				for (const character of currentCharacters.slice(commonPrefix)) patches.push({ type: "delete", charId: character.charId });
				nextCharacters = currentCharacters.slice(0, commonPrefix);
				let afterId: string | null = nextCharacters[nextCharacters.length - 1]?.charId ?? null;
				for (const grapheme of graphemes.slice(commonPrefix)) {
					const charId = uuidv4();
					patches.push({ type: "insert", charId, afterId, grapheme });
					nextCharacters.push({ charId, grapheme });
					afterId = charId;
				}
			}
			const result = pushSceneTextPatch(elementId, patches, historyGroupId);
			if (result?.ok) {
				currentCharacters = nextCharacters;
				historyGroups.add(historyGroupId);
				lastInputAt = now;
				if (existing && reason === "ime") historyGroupId = uuidv4();
			}
		};
		options.productPreview.value = null;
		options.isDrawing.value = false;
		const isSticky = descriptor.elementKind === "sticky";
		if (isSticky && options.editingStickyId) {
			options.editingStickyId.value = elementId;
			options.renderCanvas();
		}
		try {
			const text = await options.requestTextInput({
				kind: isSticky ? "sticky" : "text",
				elementId,
				box: descriptor.box!,
				isExisting: existing,
				initialText: characters.map((character) => character.grapheme).join(""),
				initialStyle: draftStyle,
				textLayout: descriptor.textLayout,
				matrix,
				onChange: applyText,
				onStyleChange: (style) => {
					draftStyle = { ...draftStyle, ...style };
					if (created) {
						const groupId = existing ? uuidv4() : elementId;
						if (pushSceneStyle(elementId, style, groupId)?.ok) {
							historyGroups.add(groupId);
							createdStyle = { ...draftStyle };
						}
					}
				},
				onBoxChange: (nextBox) => {
					if (!created) {
						descriptor.box = { ...nextBox };
						return true;
					}
					const groupId = existing ? uuidv4() : elementId;
					const result = pushSceneStyle(elementId, {}, groupId, nextBox);
					if (!result?.ok) return false;
					descriptor.box = { ...nextBox };
					historyGroups.add(groupId);
					if (existing) historyGroupId = uuidv4();
					return true;
				},
				onGroupBoundary: () => {
					if (existing) historyGroupId = uuidv4();
					lastInputAt = performance.now();
				},
				onRemoteText: () => {
					const scene = buildSingleElementScene(elementId);
					const state = scene.getTextEditorState(elementId);
					if (!state) return null;
					currentCharacters = state.characters;
					return currentCharacters.map((character) => character.grapheme).join("");
				},
			});
			if (text === null) {
				for (const groupId of historyGroups) pushSceneHistoryToggle(elementId, groupId, false);
			} else {
				applyText(text, "input");
				if (created && JSON.stringify(draftStyle) !== JSON.stringify(createdStyle)) {
					pushSceneStyle(elementId, draftStyle, existing ? uuidv4() : elementId);
				}
			}
		} finally {
			if (isSticky && options.editingStickyId && options.editingStickyId.value === elementId) {
				options.editingStickyId.value = null;
				options.renderCanvas();
			}
		}
		if (!created) descriptor.text = "";
	};
	const editSelectedText = async (event: MouseEvent) => {
		if (options.currentTool.value !== "cursor" || !canvasRef.value) return;
		const rect = canvasRef.value.getBoundingClientRect();
		const hit = await options.hitTestScene(event.clientX - rect.left, event.clientY - rect.top);
		if (!hit.elementId) return;
		const scene = buildSingleElementScene(hit.elementId);
		const state = scene.getTextEditorState(hit.elementId);
		if (!state) return;
		options.selectedCommandIds.value = new Set();
		options.selectedSceneBounds.value = null;
		await editText(hit.elementId, state.descriptor, state.characters, true, state.matrix);
	};

	const normalizedRoomId = () =>
		Array.isArray(options.roomId.value) ? options.roomId.value[0] || "" : options.roomId.value;

	const pushSceneCreate = (
		elementId: string,
		descriptor: SceneElementDescriptor,
		points: Point[] = [],
		isComplete = false
	) => {
		const opId = elementId;
		const lamport = useLamportStore().getNextLamport();
		const payload = descriptor.elementKind === "path"
			? { descriptor, points, isComplete }
			: { descriptor, isComplete };
		return options.pushCommand({
			id: opId,
			type: "scene-op",
			timestamp: Date.now(),
			userId: options.userId.value,
			roomId: normalizedRoomId(),
			pageId: options.currentPageId.value,
			isDeleted: false,
			lamport,
			box: descriptor.box ?? { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 },
			schemaVersion: SCENE_SCHEMA_VERSION,
			sceneOperation: {
				schemaVersion: SCENE_SCHEMA_VERSION,
				opId,
				elementId,
				actorId: options.userId.value,
				roomId: normalizedRoomId(),
				pageId: options.currentPageId.value,
				lamport,
				historyGroupId: opId,
				kind: "element.create",
				payload,
			},
		});
	};

	const pushSceneAppend = (
		elementId: string,
		points: Point[],
		sourceStart: number,
		isComplete = false
	) => {
		const opId = uuidv4();
		const lamport = points[points.length - 1]?.lamport ?? useLamportStore().getNextLamport();
		return options.pushCommand({
			id: opId,
			type: "scene-op",
			timestamp: Date.now(),
			userId: options.userId.value,
			roomId: normalizedRoomId(),
			pageId: options.currentPageId.value,
			isDeleted: false,
			lamport,
			box: { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 },
			schemaVersion: SCENE_SCHEMA_VERSION,
			sceneOperation: {
				schemaVersion: SCENE_SCHEMA_VERSION,
				opId,
				elementId,
				actorId: options.userId.value,
				roomId: normalizedRoomId(),
				pageId: options.currentPageId.value,
				lamport,
				historyGroupId: elementId,
				kind: "element.append",
				payload: { points, sourceStart, isComplete },
			},
		});
	};

	const pushSceneErase = (targets: EraseTarget[], historyGroupId = uuidv4()) => {
		if (targets.length === 0) return;
		const opId = uuidv4();
		const lamport = useLamportStore().getNextLamport();
		options.pushCommand({
			id: opId,
			type: "scene-op",
			timestamp: Date.now(),
			userId: options.userId.value,
			roomId: normalizedRoomId(),
			pageId: options.currentPageId.value,
			isDeleted: false,
			lamport,
			box: { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 },
			schemaVersion: SCENE_SCHEMA_VERSION,
			sceneOperation: {
				schemaVersion: SCENE_SCHEMA_VERSION,
				opId,
				elementId: targets[0]!.elementId,
				actorId: options.userId.value,
				roomId: normalizedRoomId(),
				pageId: options.currentPageId.value,
				lamport,
				historyGroupId,
				kind: "element.erase",
				payload: { targets },
			},
		});
	};

	let lastEraseFlushAt = 0;
	let eraseFlushTimer: ReturnType<typeof setTimeout> | null = null;

	const scheduleEraserFlush = () => {
		const now = performance.now();
		const elapsed = now - lastEraseFlushAt;
		if (elapsed >= 32) {
			lastEraseFlushAt = now;
			if (eraseFlushTimer) {
				clearTimeout(eraseFlushTimer);
				eraseFlushTimer = null;
			}
			void flushEraserTargets();
			return;
		}
		if (eraseFlushTimer) return;
		eraseFlushTimer = setTimeout(() => {
			eraseFlushTimer = null;
			lastEraseFlushAt = performance.now();
			void flushEraserTargets();
		}, 32 - elapsed);
	};

	const flushEraserTargets = () => {
		if (eraseFlushTimer) {
			clearTimeout(eraseFlushTimer);
			eraseFlushTimer = null;
		}
		eraseFlushRequested = true;
		if (eraseFlushPromise) return eraseFlushPromise;
		eraseFlushPromise = (async () => {
			while (eraseFlushRequested && eraseHistoryGroupId) {
				eraseFlushRequested = false;
				const path = options.pointerHotState.currentPathPoints;
				if (path.length <= eraseProcessedPointCount) continue;
				const start = eraseProcessedPointCount === 0 ? 0 : eraseProcessedPointCount - 1;
				const segment = path.slice(start).map((point) => ({ ...point }));
				eraseProcessedPointCount = path.length;
				const targets = await options.computeEraseTargets(
					segment,
					options.currentSize.value,
					options.currentTool.value === "object-eraser"
				);
				pushSceneErase(targets, eraseHistoryGroupId);
				if (options.pointerHotState.currentPathPoints.length > eraseProcessedPointCount) {
					eraseFlushRequested = true;
				}
			}
		})().finally(() => {
			eraseFlushPromise = null;
		});
		return eraseFlushPromise;
	};

	const pushSceneTextPatch = (elementId: string, patches: TextPatch[], historyGroupId: string) => {
		if (patches.length === 0) return;
		const opId = uuidv4();
		const lamport = useLamportStore().getNextLamport();
		return options.pushCommand({
			id: opId,
			type: "scene-op",
			timestamp: Date.now(),
			userId: options.userId.value,
			roomId: normalizedRoomId(),
			pageId: options.currentPageId.value,
			isDeleted: false,
			lamport,
			box: { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 },
			schemaVersion: SCENE_SCHEMA_VERSION,
			sceneOperation: {
				schemaVersion: SCENE_SCHEMA_VERSION,
				opId,
				elementId,
				actorId: options.userId.value,
				roomId: normalizedRoomId(),
				pageId: options.currentPageId.value,
				lamport,
				historyGroupId,
				kind: "text.patch",
				payload: { patches },
			},
		});
	};

	const pushSceneStyle = (elementId: string, style: Partial<SceneElementStyle>, historyGroupId: string, textBox?: aabbBox) => {
		const opId = uuidv4();
		const lamport = useLamportStore().getNextLamport();
		return options.pushCommand({
			id: opId,
			type: "scene-op",
			timestamp: Date.now(),
			userId: options.userId.value,
			roomId: normalizedRoomId(),
			pageId: options.currentPageId.value,
			isDeleted: false,
			lamport,
			box: { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 },
			schemaVersion: SCENE_SCHEMA_VERSION,
			sceneOperation: {
				schemaVersion: SCENE_SCHEMA_VERSION,
				opId,
				elementId,
				actorId: options.userId.value,
				roomId: normalizedRoomId(),
				pageId: options.currentPageId.value,
				lamport,
				historyGroupId,
				kind: "element.style",
				payload: { style, ...(textBox ? { textBox, textBoxVersion: 1 as const } : {}) },
			},
		});
	};

	const pushSceneHistoryToggle = (elementId: string, targetHistoryGroupId: string, enabled: boolean) => {
		const opId = uuidv4();
		const lamport = useLamportStore().getNextLamport();
		return options.pushCommand({
			id: opId,
			type: "scene-op",
			timestamp: Date.now(),
			userId: options.userId.value,
			roomId: normalizedRoomId(),
			pageId: options.currentPageId.value,
			isDeleted: false,
			lamport,
			box: { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 },
			schemaVersion: SCENE_SCHEMA_VERSION,
			sceneOperation: {
				schemaVersion: SCENE_SCHEMA_VERSION,
				opId,
				elementId,
				actorId: options.userId.value,
				roomId: normalizedRoomId(),
				pageId: options.currentPageId.value,
				lamport,
				historyGroupId: opId,
				kind: "history.toggle",
				payload: { targetHistoryGroupId, enabled },
			},
		});
	};

	const schedulePendingCommandUpdate = (delayMs: number) => {
		if (pendingCommandUpdateTimer) return;
		pendingCommandUpdateTimer = setTimeout(() => {
			pendingCommandUpdateTimer = null;
			flushStrokeSamples(true);
		}, Math.max(0, delayMs));
	};

	const queueCursorFrame = (x: number, y: number) => {
		latestCursorFrame = { x, y };
		hasPendingCursorFrame = true;
		scheduleFrameFlush();
	};

	const flushCursorFrame = () => {
		if (!hasPendingCursorFrame) return;
		options.cursorX.value = latestCursorFrame.x;
		options.cursorY.value = latestCursorFrame.y;
		hasPendingCursorFrame = false;
	};

	const flushPointerSync = () => {
		if (!hasPendingPointerSync) return;
		const policy = getCollabPressurePolicy();
		const now = performance.now();
		if (now - lastPointerSyncAt < policy.cursorMinIntervalMs) {
			return;
		}
		options.pointerHotState.lastSentPos = options.interactionController.syncPointerPosition({
			canvas: canvasRef.value,
			cursorX: latestCursorFrame.x,
			cursorY: latestCursorFrame.y,
			userId: options.userId.value,
			userName:
				(Array.isArray(options.username.value)
					? options.username.value[0]
					: options.username.value) ?? options.userId.value.split("-")[0],
			currentPageId: options.currentPageId.value,
			interactionMode: options.interactionMode.value,
			selectedCommandIds: options.selectedCommandIds.value,
			dragStartPos: options.dragStartPos.value,
			selectionRect: options.selectionRect.value,
			lastSentPos: options.pointerHotState.lastSentPos,
			send: options.send,
		});
		lastPointerSyncAt = now;
		hasPendingPointerSync = false;
	};

	const commitPendingStrokeStart = (force = false) => {
		if (!pendingStrokeStart) return true;
		if (!force && pendingStrokeSamples.length < 2) return false;
		if (!canvasRef.value) return false;

		const { id, initialSample, pointerType } = pendingStrokeStart;
		const tool = options.currentTool.value === "pencil" || options.currentTool.value === "highlighter"
			? options.currentTool.value
			: "pen";
		const pressure = resolveStrokeStartPressure(
			initialSample.pressure,
			pendingStrokeSamples,
			pointerType
		);
		const correctedInitialSample = { ...initialSample, pressure };
		lastCanonicalSample = correctedInitialSample;
		options.lastWidthRef.value = getInitialStrokeWidth(
			tool,
			options.currentSize.value,
			pressure
		);

		const dpr = window.devicePixelRatio || 1;
		const width = canvasRef.value.width / dpr;
		const height = canvasRef.value.height / dpr;
		const lamport = useLamportStore().getNextLamport();
		const p0: Point = {
			x: correctedInitialSample.x / width,
			y: correctedInitialSample.y / height,
			p: pressure,
			lamport,
		};
		options.pointerHotState.currentPathPoints = [p0];
		options.pointerHotState.pendingPoints = [];

		const descriptor = builtinToolRegistry.descriptor(tool, {
			color: options.currentColor.value,
			size: options.currentSize.value,
			strokePattern: "solid",
			...(options.currentBrushOpacity.value !== undefined
				? { opacity: options.currentBrushOpacity.value }
				: {}),
		});
		const startResult = pushSceneCreate(id, descriptor, [p0]);
		if (!startResult?.ok) {
			// The stroke never reached a local paint: drop the span flag without
			// emitting an end mark so we do not fabricate a duration.
			strokePaintSpanOpen = false;
			pendingStrokeStart = null;
			pendingStrokeSamples = [];
			strokeInputSampler.reset();
			lastCanonicalSample = null;
			currentStrokeSourceIndex = 0;
			options.pointerHotState.currentPathPoints = [];
			options.pointerHotState.pendingPoints = [];
			options.currentDrawingId.value = null;
			options.isDrawing.value = false;
			options.activePointerId.value = null;
			return false;
		}
		currentStrokeSourceIndex = 1;
		lastCommandUpdateSentAt = performance.now();
		pendingStrokeStart = null;
		if (labEnabled()) {
			labMark(LAB_MARK_LOCAL_PAINT_DONE, { cmdId: id, points: 1 });
			if (strokePaintSpanOpen) {
				strokePaintSpanOpen = false;
				labSpanEnd(LAB_SPAN_POINTER_STROKE);
			}
		}
		return true;
	};

	const flushStrokeSamples = (forceUpdate = false) => {
		if (
			!options.currentDrawingId.value ||
			options.currentTool.value === "cursor" ||
			builtinToolRegistry.get(options.currentTool.value)?.inputMode !== "freehand" ||
			productGestureStart !== null ||
			!canvasRef.value
		) {
			return;
		}
		if (!commitPendingStrokeStart(forceUpdate)) return;

		const policy = getCollabPressurePolicy();
		const samples = simplifyStrokeSamples(
			pendingStrokeSamples,
			lastCanonicalSample,
			policy.simplificationTolerancePx
		);
		pendingStrokeSamples = [];

		const dpr = window.devicePixelRatio || 1;
		const width = canvasRef.value.width / dpr;
		const height = canvasRef.value.height / dpr;
		const localCmdId = options.currentDrawingId.value;
		let nextX = options.lastXRef.value;
		let nextY = options.lastYRef.value;
		let nextWidth = options.lastWidthRef.value;
		const normalizedPoints: Point[] = [];

		for (const sample of samples) {
			const usedPressure = sample.pressure;
			const lamport = useLamportStore().getNextLamport();

			if (!options.isOffscreenMainCanvas?.()) {
				useLamportStore().pushToQueue({
					x: sample.x,
					y: sample.y,
					p: usedPressure,
					lamport,
					lastX: nextX,
					lastY: nextY,
					lastWidth: nextWidth,
					cmdId: localCmdId,
					userId: options.userId.value,
					tool: rasterTool(options.currentTool.value),
					color: options.currentColor.value,
					size: options.currentSize.value,
					strokePattern: "solid",
					isDeleted: false,
				});
			}

			const normalizedPoint = {
				x: sample.x / width,
				y: sample.y / height,
				p: usedPressure,
				lamport,
			};
			normalizedPoints.push(normalizedPoint);
			options.pointerHotState.currentPathPoints.push(normalizedPoint);
			options.pointerHotState.pendingPoints.push(normalizedPoint);

			nextWidth =
				options.currentTool.value === "eraser"
					? options.currentSize.value
					: getNextStrokeWidth({
							tool: rasterTool(options.currentTool.value),
							baseSize: options.currentSize.value,
							pressure: usedPressure,
							previousState: {
								x: nextX,
								y: nextY,
								width: nextWidth,
							},
							x: sample.x,
							y: sample.y,
							logicalWidth: width,
					  });

			nextX = sample.x;
			nextY = sample.y;
		}
		if (samples.length > 0) {
			lastCanonicalSample = samples[samples.length - 1]!;
		}

		if (normalizedPoints.length === 0 && !forceUpdate) return;

		options.lastXRef.value = nextX;
		options.lastYRef.value = nextY;
		options.lastWidthRef.value = nextWidth;

		const now = performance.now();
		const elapsedMs = now - lastCommandUpdateSentAt;
		if (
			shouldFlushCommandUpdate(
				policy,
				options.pointerHotState.pendingPoints.length,
				elapsedMs,
				forceUpdate
			)
		) {
			clearPendingCommandUpdateTimer();
			const pendingPoints = options.pointerHotState.pendingPoints;
			const result = pushSceneAppend(localCmdId, pendingPoints, currentStrokeSourceIndex);
			if (result?.ok) {
				currentStrokeSourceIndex += pendingPoints.length;
				options.pointerHotState.pendingPoints = [];
				lastCommandUpdateSentAt = now;
				if (labEnabled()) {
					labMark(LAB_MARK_NET_FLUSH, {
						cmdId: localCmdId,
						points: pendingPoints.length,
					});
				}
			}
		} else if (options.pointerHotState.pendingPoints.length > 0) {
			schedulePendingCommandUpdate(policy.updateMinIntervalMs - elapsedMs);
		}
	};

	const flushFrameWork = (forceUpdate = false) => {
		flushCursorFrame();
		flushPointerSync();
		flushStrokeSamples(forceUpdate);
	};

	const finalizeDrop = () => {
		options.transformingCmdIds.value.clear();
		options.previewTransform.value = null;
		options.transformAnim.value = null;
		options.renderCanvas();
	};

	const setTool = (tool: Tool) => {
		if (options.canUseTool && !options.canUseTool(tool)) return;
		options.currentTool.value = tool;
		options.canvasCursor.value = "default";

		if (tool !== "cursor") {
			options.selectedCommandIds.value.clear();
			options.selectionRect.value = null;
			options.interactionMode.value = "none";
		}

		if (ctx.value) {
			const style = resolveStrokeStyle(rasterTool(tool), options.currentColor.value);
			ctx.value.globalCompositeOperation = style.compositeOperation;
			ctx.value.strokeStyle = style.color;
			ctx.value.fillStyle = style.color;
		}

		options.activeMenu.value = null;
		options.onToolStateUpdated?.();
	};

	const setColor = (color: string) => {
		options.currentColor.value = color;
		if (options.currentTool.value === "eraser" || options.currentTool.value === "object-eraser") setTool(options.canUseTool?.("pen") === false ? "cursor" : "pen");
		if (ctx.value) {
			const style = resolveStrokeStyle("pen", color);
			ctx.value.strokeStyle = style.color;
			ctx.value.fillStyle = style.color;
			ctx.value.globalCompositeOperation = style.compositeOperation;
		}
		options.activeMenu.value = null;
	};

	const startDrawing = async (e: PointerEvent) => {
		if (options.activeMenu.value !== null) {
			options.activeMenu.value = null;
			return;
		}
		if (options.canUseTool && !options.canUseTool(options.currentTool.value)) return;
		if (!canvasRef.value) return;
		if (options.isDrawing.value) return;

		if (labEnabled()) {
			labMark(LAB_MARK_POINTER_DOWN, { tool: options.currentTool.value });
		}

		if (options.currentTool.value === "cursor") {
			activeDownPointers.add(e.pointerId);
			options.previewTransform.value = null;
			const coordinates = options.interactionController.getCoordinates(canvasRef.value, e);
			const sceneHit = await options.hitTestScene(coordinates.x, coordinates.y);
			const preferredHit = sceneHit.elementId
				? { elementId: sceneHit.elementId, bounds: sceneHit.bounds }
				: null;
			const cursorAction = options.interactionController.beginCursorInteraction({
				canvas: canvasRef.value,
				event: e,
				commands: options.commands.value,
				commandMap: options.commandMap,
				selectedCommandIds: options.selectedCommandIds.value,
				currentPageId: options.currentPageId.value,
				getCommandBoundingBox: options.getCommandBoundingBox,
				getGroupBoundingBox: options.getGroupBoundingBox,
				preferredHit,
				selectedSceneBounds: options.selectedSceneBounds.value,
			});

			// If pointerup already arrived while awaiting hitTestScene (common on quick clicks / double-clicks),
			// apply selection cleanly without locking isDrawing / grabbing cursor / pointer capture.
			if (!activeDownPointers.has(e.pointerId)) {
				if (cursorAction.mode === "dragging" || cursorAction.mode === "resizing" || cursorAction.mode === "rotating") {
					options.selectedCommandIds.value = new Set(cursorAction.selectedIds);
					options.selectedSceneBounds.value = cursorAction.groupBox;
				} else {
					options.selectedCommandIds.value.clear();
					options.selectedSceneBounds.value = null;
				}
				options.activeTransformHandle.value = null;
				options.interactionMode.value = "none";
				options.canvasCursor.value = "default";
				return;
			}

			options.activeTransformHandle.value = cursorAction.handle as HandleType;
			options.interactionMode.value = cursorAction.mode;
			options.selectedSceneBounds.value = cursorAction.groupBox;
			if (cursorAction.mode === "rotating") options.canvasCursor.value = "grabbing";
			else if (cursorAction.mode === "dragging") options.canvasCursor.value = "grabbing";

			if (e.target && typeof (e.target as HTMLElement).setPointerCapture === "function") {
				try {
					(e.target as HTMLElement).setPointerCapture(e.pointerId);
				} catch {
					// Pointer may have been released between frames
				}
			}
			options.isDrawing.value = true;
			options.activePointerId.value = e.pointerId;

			if (cursorAction.mode === "dragging" || cursorAction.mode === "resizing" || cursorAction.mode === "rotating") {
				await options.hydrateCommandPoints?.(cursorAction.selectedIds);
				if (!activeDownPointers.has(e.pointerId)) {
					options.selectedCommandIds.value = new Set(cursorAction.selectedIds);
					options.selectedSceneBounds.value = cursorAction.groupBox;
					options.isDrawing.value = false;
					options.activePointerId.value = null;
					options.activeTransformHandle.value = null;
					options.interactionMode.value = "none";
					options.canvasCursor.value = "default";
					if (e.target && (e.target as HTMLElement).hasPointerCapture?.(e.pointerId)) {
						(e.target as HTMLElement).releasePointerCapture(e.pointerId);
					}
					return;
				}
				const hydratedInitialCmdsState = new Map<string, Point[]>();
				cursorAction.selectedIds.forEach((id) => {
					const cmd = options.commandMap.get(id);
					if (cmd?.points) {
						hydratedInitialCmdsState.set(id, cmd.points.map((point) => ({ ...point })));
					}
				});
				options.lastXRef.value = cursorAction.x;
				options.lastYRef.value = cursorAction.y;
				options.dragStartPos.value = cursorAction.normalizedPoint;
				options.pointerHotState.lastSentPos = cursorAction.normalizedPoint;
				options.selectedCommandIds.value = new Set(cursorAction.selectedIds);
				options.initialCmdsState.value = hydratedInitialCmdsState;
				options.initialGroupBox.value = cursorAction.groupBox;
			} else {
				options.selectedCommandIds.value.clear();
				options.activeTransformHandle.value = null;
				options.interactionMode.value = "box-selecting";
				options.dragStartPos.value = cursorAction.normalizedPoint;
				options.selectionRect.value = cursorAction.selectionRect;
			}
			return;
		}

		const toolDefinition = builtinToolRegistry.get(options.currentTool.value);
		if (toolDefinition && toolDefinition.inputMode !== "freehand") {
			if (toolDefinition.inputMode === "shape" && options.selectedCommandIds.value.size > 0) {
				const cursorAction = options.interactionController.beginCursorInteraction({
					canvas: canvasRef.value,
					event: e,
					commands: options.commands.value,
					commandMap: options.commandMap,
					selectedCommandIds: options.selectedCommandIds.value,
					currentPageId: options.currentPageId.value,
					getCommandBoundingBox: options.getCommandBoundingBox,
					getGroupBoundingBox: options.getGroupBoundingBox,
					preferredHit: null,
					selectedSceneBounds: options.selectedSceneBounds.value,
				});
				if (cursorAction.mode === "dragging" || cursorAction.mode === "resizing" || cursorAction.mode === "rotating") {
					shapeEditGestureActive = true;
					activeDownPointers.add(e.pointerId);
					options.previewTransform.value = null;
					options.activeTransformHandle.value = cursorAction.handle as HandleType;
					options.interactionMode.value = cursorAction.mode;
					options.selectedSceneBounds.value = cursorAction.groupBox;
					if (cursorAction.mode === "rotating" || cursorAction.mode === "dragging") {
						options.canvasCursor.value = "grabbing";
					}
					if (e.target && typeof (e.target as HTMLElement).setPointerCapture === "function") {
						try {
							(e.target as HTMLElement).setPointerCapture(e.pointerId);
						} catch {
							// Pointer may already be released
						}
					}
					options.isDrawing.value = true;
					options.activePointerId.value = e.pointerId;
					options.lastXRef.value = cursorAction.x;
					options.lastYRef.value = cursorAction.y;
					options.dragStartPos.value = cursorAction.normalizedPoint;
					options.pointerHotState.lastSentPos = cursorAction.normalizedPoint;
					options.selectedCommandIds.value = new Set(cursorAction.selectedIds);
					options.initialGroupBox.value = cursorAction.groupBox;
					return;
				}
				// Clicked outside the selected shape's bounds: exit shape edit mode and start drawing a new shape
				options.selectedCommandIds.value = new Set();
				options.selectedSceneBounds.value = null;
				options.activeTransformHandle.value = null;
				options.interactionMode.value = "none";
			}
			const coordinates = options.interactionController.getCoordinates(canvasRef.value, e);
			const normalized = options.interactionController.normalizeCoordinates(canvasRef.value, coordinates);
			(e.target as HTMLElement).setPointerCapture(e.pointerId);
			clearPendingCommandUpdateTimer();
			pendingStrokeSamples = [];
			options.pointerHotState.pendingPoints = [];
			options.isDrawing.value = true;
			options.activePointerId.value = e.pointerId;
			options.currentDrawingId.value = uuidv4();
			options.activeMenu.value = null;
			productGestureStart = normalized;
			options.pointerHotState.currentPathPoints = toolDefinition.inputMode === "eraser"
				? [{ ...normalized, p: 1, lamport: 0 }]
				: [];
			options.productPreview.value = {
				tool: options.currentTool.value,
				start: { ...normalized },
				end: { ...normalized },
				points: [{ ...normalized }],
			};
			if (toolDefinition.inputMode === "eraser") {
				eraseHistoryGroupId = options.currentDrawingId.value;
				eraseProcessedPointCount = 0;
				eraseFlushRequested = false;
			}
			options.selectionRect.value = toolDefinition.inputMode === "shape"
				? { x: normalized.x, y: normalized.y, w: 0, h: 0 }
				: null;
			return;
		}

		if (options.currentDrawingId.value) return;

		(e.target as HTMLElement).setPointerCapture(e.pointerId);
		options.isDrawing.value = true;
		options.activePointerId.value = e.pointerId;
		options.activeMenu.value = null;

		if (labEnabled()) {
			labSpanStart(LAB_SPAN_POINTER_STROKE);
			strokePaintSpanOpen = true;
		}

		const initialSample = strokeInputSampler.start(toRawPointerSample(e));
		lastCanonicalSample = initialSample;
		const { x, y } = initialSample;
		queueCursorFrame(x, y);
		options.lastXRef.value = x;
		options.lastYRef.value = y;
		options.pointerHotState.currentPathPoints = [];
		options.pointerHotState.pendingPoints = [];

		const id = uuidv4();
		options.currentDrawingId.value = id;
		pendingStrokeStart = {
			id,
			initialSample,
			pointerType: e.pointerType,
		};
	};

	const draw = (e: PointerEvent) => {
		const { x, y } = options.interactionController.getCoordinates(canvasRef.value, e);
		queueCursorFrame(x, y);
		hasPendingPointerSync = true;
		scheduleFrameFlush();

		const activeToolDef = builtinToolRegistry.get(options.currentTool.value);
		const canHoverSelected =
			options.currentTool.value === "cursor" ||
			(activeToolDef?.inputMode === "shape" && options.selectedCommandIds.value.size > 0);
		if (canHoverSelected && !options.isDrawing.value && canvasRef.value) {
			const normalized = options.interactionController.normalizeCoordinates(canvasRef.value, { x, y });
			const dpr = window.devicePixelRatio || 1;
			const groupBox = options.selectedSceneBounds.value ?? options.getGroupBoundingBox(
				options.selectedCommandIds.value,
				options.commands.value,
				options.currentPageId.value
			);
			const resolved = options.interactionController.resolveSelectionCursor(
				normalized,
				groupBox,
				{ width: canvasRef.value.width / dpr, height: canvasRef.value.height / dpr }
			);
			options.canvasCursor.value =
				options.currentTool.value === "cursor"
					? resolved
					: resolved === "default"
						? "crosshair"
						: resolved;
		}

		if (!options.isDrawing.value) return;
		if (e.pointerId !== options.activePointerId.value) return;

		if (options.currentTool.value === "cursor" || shapeEditGestureActive) {
			const preview = options.interactionController.previewCursorInteraction({
				canvas: canvasRef.value!,
				interactionMode: options.interactionMode.value,
				x,
				y,
				dragStartPos: options.dragStartPos.value,
				selectedCommandIds: options.selectedCommandIds.value,
				activeTransformHandle: options.activeTransformHandle.value,
				initialGroupBox: options.initialGroupBox.value,
				transformingCmdIds: options.transformingCmdIds.value,
			});

			if (preview.selectionRect) {
				options.selectionRect.value = preview.selectionRect;
				return;
			}

			if (preview.shouldPromote && preview.transformingIds && preview.dirtyRect) {
				options.transformingCmdIds.value = new Set(preview.transformingIds);
				options.transformAnim.value = preview.nextTransformAnim as TransformAnimState | null;
				options.canvasRuntime.eraseDirtyRect(
					preview.dirtyRect,
					options.transformingCmdIds.value
				);
			}
			options.previewTransform.value = preview.transformMatrix;
			if (options.isOffscreenMainCanvas?.()) {
				options.renderCanvas();
			}
			return;
		}

		const toolDefinition = builtinToolRegistry.get(options.currentTool.value);
		if (toolDefinition?.inputMode === "eraser") {
			const normalized = options.interactionController.normalizeCoordinates(canvasRef.value!, { x, y });
			const previous = options.pointerHotState.currentPathPoints[options.pointerHotState.currentPathPoints.length - 1];
			if (!previous || Math.hypot(normalized.x - previous.x, normalized.y - previous.y) > 0.003) {
				options.pointerHotState.currentPathPoints.push({ ...normalized, p: 1, lamport: 0 });
				const recentPoints = options.pointerHotState.currentPathPoints.slice(-16);
				options.productPreview.value = {
					tool: options.currentTool.value,
					start: options.productPreview.value?.start ?? normalized,
					end: normalized,
					points: recentPoints.map((point) => ({ x: point.x, y: point.y })),
				};
				scheduleEraserFlush();
			}
			return;
		}
		if (toolDefinition && toolDefinition.inputMode !== "freehand" && productGestureStart) {
			const raw = options.interactionController.normalizeCoordinates(canvasRef.value!, { x, y });
			const canvas = canvasRef.value!;
			const normalized = e.shiftKey && (options.currentTool.value === "rectangle" || options.currentTool.value === "ellipse")
				? options.interactionController.constrainSquare(productGestureStart, raw, { width: canvas.width, height: canvas.height })
				: raw;
			options.productPreview.value = {
				tool: options.currentTool.value,
				start: { ...productGestureStart },
				end: { ...normalized },
				points: [],
			};
			if (toolDefinition.inputMode === "shape") {
				options.selectionRect.value = options.interactionController.createSelectionRect({
					startPos: productGestureStart,
					currentPos: normalized,
				});
			}
			return;
		}
		if (toolDefinition && toolDefinition.inputMode !== "freehand") return;

		if (snappedShapeResult) return;

		const canvasOffset = { left: e.clientX - x, top: e.clientY - y };
		for (const pointerEvent of getCoalescedPointerEvents(e)) {
			pendingStrokeSamples.push(
				...strokeInputSampler.add(toRawPointerSample(pointerEvent, canvasOffset))
			);
		}
		scheduleHoldSnap(x, y);
		scheduleFrameFlush();
	};

	const stopDrawing = async (e: PointerEvent) => {
		activeDownPointers.delete(e.pointerId);
		if (!options.isDrawing.value) return;
		if (e.pointerId !== options.activePointerId.value) return;
		const toolDefinition = builtinToolRegistry.get(options.currentTool.value);
		if (!shapeEditGestureActive && options.currentTool.value !== "cursor" && toolDefinition && toolDefinition.inputMode !== "freehand") {
			const coordinates = options.interactionController.getCoordinates(canvasRef.value, e);
			let end = canvasRef.value
				? options.interactionController.normalizeCoordinates(canvasRef.value, coordinates)
				: productGestureStart;
			if (end && productGestureStart && canvasRef.value && e.shiftKey && (options.currentTool.value === "rectangle" || options.currentTool.value === "ellipse")) {
				end = options.interactionController.constrainSquare(productGestureStart, end, { width: canvasRef.value.width, height: canvasRef.value.height });
			}
			if (toolDefinition.inputMode === "eraser" && end) {
				options.pointerHotState.currentPathPoints.push({ ...end, p: 1, lamport: 0 });
				options.productPreview.value = {
					tool: options.currentTool.value,
					start: options.productPreview.value?.start ?? end,
					end,
					points: options.pointerHotState.currentPathPoints.map((point) => ({ x: point.x, y: point.y })),
				};
				await flushEraserTargets();
			} else if (productGestureStart && end && options.currentDrawingId.value) {
				let minX = Math.min(productGestureStart.x, end.x);
				let minY = Math.min(productGestureStart.y, end.y);
				let maxX = Math.max(productGestureStart.x, end.x);
				let maxY = Math.max(productGestureStart.y, end.y);
				if (toolDefinition.inputMode === "text" && maxX - minX < 0.02) maxX = Math.min(1, minX + (options.currentTool.value === "sticky" ? 0.22 : 0.32));
				if (toolDefinition.inputMode === "text" && maxY - minY < 0.02) maxY = Math.min(1, minY + (options.currentTool.value === "sticky" ? 0.22 : 0.12));
				if (toolDefinition.inputMode === "sticker" && maxX - minX < 0.02 && maxY - minY < 0.02 && canvasRef.value) {
					const dpr = window.devicePixelRatio || 1;
					const halfWidth = 32 / Math.max(1, canvasRef.value.width / dpr);
					const halfHeight = 32 / Math.max(1, canvasRef.value.height / dpr);
					minX = Math.max(0, end.x - halfWidth);
					maxX = Math.min(1, end.x + halfWidth);
					minY = Math.max(0, end.y - halfHeight);
					maxY = Math.min(1, end.y + halfHeight);
				}
				const box = { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
				if (box.width > 0.001 || box.height > 0.001) {
					const descriptor = builtinToolRegistry.descriptor(options.currentTool.value, {
						color: options.currentColor.value,
						size: options.currentSize.value,
						strokePattern: options.currentStrokePattern.value,
						fontFamily: "Arial, sans-serif",
						fontSize: 20,
					});
					descriptor.box = box;
					if (toolDefinition.inputMode === "shape") {
						descriptor.shapeStart = productGestureStart;
						descriptor.shapeEnd = end;
					}
					if (toolDefinition.inputMode === "text") {
						descriptor.text = "";
						const canvasRect = canvasRef.value?.getBoundingClientRect();
						if (canvasRect?.width && canvasRect.height) descriptor.textLayout = { version: 1, referenceWidth: canvasRect.width, aspectRatio: canvasRect.width / canvasRect.height };
						const elementId = options.currentDrawingId.value;
						if (e.target && (e.target as HTMLElement).hasPointerCapture(e.pointerId)) (e.target as HTMLElement).releasePointerCapture(e.pointerId);
						void editText(elementId, descriptor);
					}
					if (toolDefinition.inputMode === "sticker") {
						descriptor.sticker = options.currentSticker.value;
						const asset = stickerAssetByValue(options.currentSticker.value);
						if (asset) descriptor.asset = { key: asset.key, version: asset.version };
					}
					if (toolDefinition.inputMode !== "text") {
						const createdId = options.currentDrawingId.value;
						const createdRes = pushSceneCreate(createdId, descriptor);
						if (toolDefinition.inputMode === "shape" && createdRes?.ok) {
							options.selectedCommandIds.value = new Set([createdId]);
							options.selectedSceneBounds.value = { ...box };
						}
					}
				}
			}

			options.pointerHotState.currentPathPoints = [];
			options.pointerHotState.pendingPoints = [];
			options.productPreview.value = null;
			options.selectionRect.value = null;
			productGestureStart = null;
			eraseHistoryGroupId = null;
			eraseProcessedPointCount = 0;
			eraseFlushRequested = false;
			options.currentDrawingId.value = null;
			options.isDrawing.value = false;
			options.activePointerId.value = null;
			cancelFrameFlush();
			if (e.target && (e.target as HTMLElement).hasPointerCapture(e.pointerId)) {
				(e.target as HTMLElement).releasePointerCapture(e.pointerId);
			}
			return;
		}
		if (options.currentTool.value !== "cursor") {
			pendingStrokeSamples.push(...strokeInputSampler.add(toRawPointerSample(e), true));
		}

		flushFrameWork(true);
		cancelFrameFlush();
		clearPendingCommandUpdateTimer();

		if (options.currentTool.value === "cursor" || shapeEditGestureActive) {
			shapeEditGestureActive = false;
			let sceneSelection: { elementIds: string[]; bounds: aabbBox | null } | null = null;
			if (options.interactionMode.value === "box-selecting" && options.selectionRect.value && canvasRef.value) {
				const selection = options.selectionRect.value;
				const dpr = window.devicePixelRatio || 1;
				const width = canvasRef.value.width / dpr;
				const height = canvasRef.value.height / dpr;
				const minX = Math.min(selection.x, selection.x + selection.w) * width;
				const minY = Math.min(selection.y, selection.y + selection.h) * height;
				const maxX = Math.max(selection.x, selection.x + selection.w) * width;
				const maxY = Math.max(selection.y, selection.y + selection.h) * height;
				sceneSelection = await options.querySceneElements({
					minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY,
				});
			}
			const cursorStopResult = options.interactionController.finishCursorInteraction({
				interactionMode: options.interactionMode.value,
				selectionRect: options.selectionRect.value,
				selectedCommandIds: options.selectedCommandIds.value,
				commandMap: options.commandMap,
				previewTransform: options.previewTransform.value,
				currentPageId: options.currentPageId.value,
				getCommandBoundingBox: options.getCommandBoundingBox,
			});

			if (cursorStopResult.remoteSelectionRect === null) {
				options.send("box-selection", {
					userId: options.userId.value,
					rect: null,
				});
			}

			// Immediately unlock pointer capture, cursor, and interactive state BEFORE any async worker handoff
			const cursorStopState = cursorStopResult.nextState;
			const modeBeforeStop = options.interactionMode.value;
			const previewBeforeStop = options.previewTransform.value;
			const initialGroupBeforeStop = options.initialGroupBox.value;
			const dragStartBeforeStop = options.dragStartPos.value;

			options.isDrawing.value = false;
			options.activePointerId.value = cursorStopState.activePointerId;
			options.dragStartPos.value = cursorStopState.dragStartPos;
			options.activeTransformHandle.value = cursorStopState.activeTransformHandle;
			options.interactionMode.value = cursorStopState.interactionMode;
			options.selectionRect.value = cursorStopState.selectionRect;
			options.initialCmdsState.value.clear();
			options.initialGroupBox.value = cursorStopState.initialGroupBox;
			options.canvasCursor.value = "default";
			if (e.target && (e.target as HTMLElement).hasPointerCapture?.(e.pointerId)) {
				(e.target as HTMLElement).releasePointerCapture(e.pointerId);
			}

			if (modeBeforeStop === "box-selecting") {
				options.selectedCommandIds.value = new Set(sceneSelection?.elementIds ?? cursorStopResult.selectedIds);
				options.selectedSceneBounds.value = sceneSelection?.bounds ?? null;
			} else if (cursorStopResult.transformPayload && dragStartBeforeStop) {
				const { targets } = cursorStopResult.transformPayload;
				if (targets.length > 0) {
					let textBox: aabbBox | null = null;
					if (modeBeforeStop === "resizing" && targets.length === 1 && previewBeforeStop) {
						const textScene = buildSingleElementScene(targets[0]!.elementId);
						textBox = textScene.getResizedTextBox(targets[0]!.elementId, previewBeforeStop);
					}
					if (textBox) {
						const result = pushSceneStyle(targets[0]!.elementId, {}, uuidv4(), textBox);
						if (result?.ok && initialGroupBeforeStop && previewBeforeStop) options.selectedSceneBounds.value = options.interactionController.transformBox(initialGroupBeforeStop, previewBeforeStop);
					} else {
						const committedBounds = initialGroupBeforeStop && previewBeforeStop
							? options.interactionController.transformBox(initialGroupBeforeStop, previewBeforeStop)
							: options.selectedSceneBounds.value;
						const opId = uuidv4();
						const renderFinished = options.waitForSceneOperationRender?.(opId, 180);
						const lamport = useLamportStore().getNextLamport();
						const normalizedRoomId = Array.isArray(options.roomId.value)
							? options.roomId.value[0] || ""
							: options.roomId.value;
						const result = options.pushCommand({
							id: opId,
							type: "scene-op",
							timestamp: Date.now(),
							userId: options.userId.value,
							roomId: normalizedRoomId,
							pageId: options.currentPageId.value,
							isDeleted: false,
							lamport,
							box: { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 },
							schemaVersion: SCENE_SCHEMA_VERSION,
							sceneOperation: {
								schemaVersion: SCENE_SCHEMA_VERSION,
								opId,
								elementId: targets[0]!.elementId,
								actorId: options.userId.value,
								roomId: normalizedRoomId,
								pageId: options.currentPageId.value,
								lamport,
								historyGroupId: opId,
								kind: "element.transform",
								payload: { targets },
							},
						});
						options.selectedSceneBounds.value = committedBounds;
						if (result?.ok && renderFinished) await renderFinished;
					}
				}

				finalizeDrop();
			}

			if (!options.transformAnim.value) {
				options.previewTransform.value = null;
			}
			return;
		}
		if (!options.isDrawing.value || !options.currentDrawingId.value) {
			if (e.target && (e.target as HTMLElement).hasPointerCapture(e.pointerId)) {
				(e.target as HTMLElement).releasePointerCapture(e.pointerId);
			}
			return;
		}

		clearHoldSnapTimer();
		holdSnapAnchor = null;
		const cmdId = options.currentDrawingId.value;
		if (snappedShapeResult) {
			const snapped = snappedShapeResult;
			snappedShapeResult = null;
			snappedSourceCmdId = null;
			options.productPreview.value = null;
			const descriptor = builtinToolRegistry.descriptor(snapped.kind, {
				color: options.currentColor.value,
				size: options.currentSize.value,
				strokePattern: options.currentStrokePattern.value,
			});
			descriptor.box = snapped.box;
			descriptor.shapeStart = snapped.start;
			descriptor.shapeEnd = snapped.end;
			const snappedId = uuidv4();
			const createdRes = pushSceneCreate(snappedId, descriptor);
			if (createdRes?.ok) {
				options.selectedCommandIds.value = new Set([snappedId]);
				options.selectedSceneBounds.value = { ...snapped.box };
			}
		} else {
			pushSceneAppend(cmdId, [], currentStrokeSourceIndex, true);
		}
		options.pointerHotState.pendingPoints = [];

		options.pointerHotState.currentPathPoints = [];
		pendingStrokeStart = null;
		strokeInputSampler.reset();
		lastCanonicalSample = null;
		currentStrokeSourceIndex = 0;
		options.currentDrawingId.value = null;
		options.isDrawing.value = false;
		options.activePointerId.value = null;
		if (e.target) (e.target as HTMLElement).releasePointerCapture(e.pointerId);
	};

	return {
		setTool,
		setColor,
		editSelectedText,
		tidySelectedElements,
		startDrawing,
		draw,
		stopDrawing,
		finalizeDrop,
		cancelLocalDrawing: (cmdId?: string | null) => {
			if (cmdId && options.currentDrawingId.value !== cmdId) {
				return;
			}
			clearHoldSnapTimer();
			holdSnapAnchor = null;
			if (snappedSourceCmdId) {
				snappedShapeResult = null;
				snappedSourceCmdId = null;
				options.productPreview.value = null;
			}
			pendingStrokeSamples = [];
			pendingStrokeStart = null;
			strokeInputSampler.reset();
			lastCanonicalSample = null;
			currentStrokeSourceIndex = 0;
			hasPendingPointerSync = false;
			hasPendingCursorFrame = false;
			cancelFrameFlush();
			clearPendingCommandUpdateTimer();
			options.pointerHotState.currentPathPoints = [];
			options.pointerHotState.pendingPoints = [];
			options.productPreview.value = null;
			productGestureStart = null;
			eraseHistoryGroupId = null;
			eraseProcessedPointCount = 0;
			eraseFlushRequested = false;
			options.currentDrawingId.value = null;
			options.isDrawing.value = false;
			options.activePointerId.value = null;
		},
	};
};
