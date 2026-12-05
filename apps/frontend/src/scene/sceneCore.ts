// File role: canonical scene folding, indexing, and hit-testing without a rendering dependency.
import {
	IDENTITY_MATRIX,
	compareRenderOrder,
	sceneOperationOrderKey,
	type AabbBox,
	type AffineMatrix,
	type Command,
	type ElementCreatePayload,
	type EraseTarget,
	type FlatPoint,
	type Point,
	type RenderOrderKey,
	type SceneElementDescriptor,
	type SceneElementStyle,
	type SceneOperationEnvelopeV2,
} from "@collaborative-whiteboard/shared";
import { cutIntervalsForStrokeAtom, mergeQuantizedIntervals } from "./eraseGeometry";
import { DirtyRegionSet } from "./dirtyRegionSet";
import { cloneMatrix, invertMatrix, isIdentityMatrix, matrixScale, multiplyMatrices, transformBounds, transformPoint, unionBounds } from "./matrix";
import { RenderOrderIndex } from "./renderOrderIndex";
import type {
	BitmapAtom,
	GlyphAtom,
	RenderAtom,
	SceneElementState,
	SceneStats,
	ShapeAtom,
	TextCharacterState,
} from "./sceneTypes";
import { SpatialGridIndex } from "./spatialGridIndex";
import { splitGraphemes } from "./graphemes";
import { resolveStickerAsset } from "./stickerAssets";
import type { AtomHandle, RenderIRDelta, RenderIRFrame, RenderIRItem, SceneCorePort } from "./renderIR";
import {
	compileStrokeSample,
	finishCompiledStroke,
	type StrokeCompilerState,
} from "./strokeCompiler";

const EMPTY_BOX: AabbBox = { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 };
const DEFAULT_FONT_SIZE = 20;
const DIRTY_PADDING = 20;

const intersects = (left: AabbBox, right: AabbBox) =>
	!(left.maxX < right.minX || left.minX > right.maxX || left.maxY < right.minY || left.minY > right.maxY);

const pointInBox = (point: { x: number; y: number }, box: AabbBox) =>
	point.x >= box.minX && point.x <= box.maxX && point.y >= box.minY && point.y <= box.maxY;

const distanceToSegment = (
	point: { x: number; y: number },
	from: { x: number; y: number },
	to: { x: number; y: number }
) => {
	const dx = to.x - from.x;
	const dy = to.y - from.y;
	if (dx === 0 && dy === 0) return Math.hypot(point.x - from.x, point.y - from.y);
	const parameter = Math.max(
		0,
		Math.min(1, ((point.x - from.x) * dx + (point.y - from.y) * dy) / (dx * dx + dy * dy))
	);
	return Math.hypot(point.x - (from.x + parameter * dx), point.y - (from.y + parameter * dy));
};

const dashPattern = (pattern: SceneElementDescriptor["style"]["strokePattern"], width: number) => {
	switch (pattern) {
		case "dashed":
			return [width * 4, width * 2.5];
		case "dotted":
			return [0.01, width * 2.2];
		case "dash-dot":
			return [width * 4, width * 2, 0.01, width * 2];
		default:
			return [];
	}
};

const isDashPainted = (pattern: SceneElementDescriptor["style"]["strokePattern"], width: number, distance: number) => {
	const dash = dashPattern(pattern, width);
	if (dash.length === 0) return true;
	const period = dash.reduce((sum, length) => sum + length, 0);
	let cursor = ((distance % period) + period) % period;
	for (let index = 0; index < dash.length; index += 1) {
		if (cursor <= dash[index]!) return index % 2 === 0;
		cursor -= dash[index]!;
	}
	return true;
};

const segmentIntersectsBox = (
	from: { x: number; y: number },
	to: { x: number; y: number },
	box: AabbBox
) => {
	if (pointInBox(from, box) || pointInBox(to, box)) return true;
	const dx = to.x - from.x;
	const dy = to.y - from.y;
	let lower = 0;
	let upper = 1;
	const clip = (p: number, q: number) => {
		if (p === 0) return q >= 0;
		const ratio = q / p;
		if (p < 0) {
			if (ratio > upper) return false;
			lower = Math.max(lower, ratio);
		} else {
			if (ratio < lower) return false;
			upper = Math.min(upper, ratio);
		}
		return true;
	};
	return clip(-dx, from.x - box.minX) && clip(dx, box.maxX - from.x) && clip(-dy, from.y - box.minY) && clip(dy, box.maxY - from.y);
};

const polygonIntersectsBox = (points: Array<{ x: number; y: number }>, box: AabbBox) => {
	if (points.some((point) => pointInBox(point, box))) return true;
	for (let index = 0; index < points.length; index += 1) {
		if (segmentIntersectsBox(points[index]!, points[(index + 1) % points.length]!, box)) return true;
	}
	const center = { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 };
	let inside = false;
	for (let left = points.length - 1, right = 0; right < points.length; left = right, right += 1) {
		const a = points[left]!;
		const b = points[right]!;
		if ((a.y > center.y) !== (b.y > center.y) && center.x < ((b.x - a.x) * (center.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
	}
	return inside;
};

const commandDescriptor = (command: Command): SceneElementDescriptor => ({
	elementKind: "path",
	toolId: command.tool ?? "pen",
	recipeId: "stroke",
	style: {
		color: command.color ?? "#000000",
		size: command.size ?? 3,
		strokePattern: command.strokePattern ?? "solid",
		opacity: command.tool === "highlighter" ? 0.32 : command.tool === "pencil" ? 0.78 : 1,
	},
	box: command.box,
});

const pointOrder = (elementId: string, point: Point, sourceIndex: number): RenderOrderKey => ({
	lamport: point.lamport,
	opId: (point as FlatPoint).orderOpId ?? elementId,
	sourceIndex,
	subIndex: 0,
});

// Sort bounded runs and merge them incrementally so a large background scene
// cannot monopolize the worker for the entire sort.
export function* sortInSteps<T>(values: T[], compare: (left: T, right: T) => number): Generator<void> {
	let sorted = true;
	for (let i = 1; i < values.length; i += 1) {
		if (compare(values[i - 1]!, values[i]!) > 0) { sorted = false; break; }
		if (i % 2048 === 0) yield;
	}
	if (sorted) return;
	const runSize = 2048;
	for (let start = 0; start < values.length; start += runSize) {
		const run = values.slice(start, start + runSize).sort(compare);
		for (let i = 0; i < run.length; i += 1) values[start + i] = run[i]!;
		yield;
	}
	let source = values;
	let destination = new Array<T>(values.length);
	let work = 0;
	for (let width = runSize; width < values.length; width *= 2) {
		for (let start = 0; start < values.length; start += width * 2) {
			const middle = Math.min(start + width, values.length);
			const end = Math.min(start + width * 2, values.length);
			let left = start;
			let right = middle;
			for (let index = start; index < end; index += 1) {
				if (right >= end || (left < middle && compare(source[left]!, source[right]!) <= 0)) destination[index] = source[left++]!;
				else destination[index] = source[right++]!;
				if (++work % 2048 === 0) yield;
			}
		}
		[source, destination] = [destination, source];
	}
	if (source !== values) {
		for (let i = 0; i < values.length; i += 1) {
			values[i] = source[i]!;
			if (++work % 2048 === 0) yield;
		}
	}
}

const operationTargets = (operation: SceneOperationEnvelopeV2) => {
	switch (operation.kind) {
		case "element.transform":
			return operation.payload.targets.map((target) => target.elementId);
		case "element.erase":
			return operation.payload.targets.map((target) => target.elementId);
		case "element.delete":
			return operation.payload.elementIds;
		default:
			return [operation.elementId];
	}
};

interface ElementCheckpoint {
	lastOrder: RenderOrderKey;
	element: SceneElementState;
	atoms: RenderAtom[];
	compiler?: StrokeCompilerState;
}

const cloneCheckpointValue = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const cloneCheckpointElement = (element: SceneElementState): SceneElementState => ({
	...cloneCheckpointValue({ ...element, erasedIntervals: undefined, characters: undefined }),
	erasedIntervals: new Map([...element.erasedIntervals].map(([id, intervals]) => [id, cloneCheckpointValue(intervals)])),
	characters: new Map([...element.characters].map(([id, character]) => [id, cloneCheckpointValue(character)])),
});

export class SceneCore implements SceneCorePort {
	private readonly measureText?: (text: string, font: string) => number;
	constructor(measureText?: (text: string, font: string) => number) { this.measureText = measureText; }
	private materializedRevision = 0;
	private staleAtomCount = 0;
	private readonly changedRenderElements = new Set<string>();
	private readonly addedRenderAtoms = new Set<string>();
	private renderFullRequired = true;
	private nextAtomGeneration = 0;
	private readonly atomEpoch = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
	protected readonly atoms: RenderAtom[] = [];
	protected readonly elements = new Map<string, SceneElementState>();
	private readonly elementBoundsCache = new Map<string, AabbBox>();
	private readonly compilerStates = new Map<string, StrokeCompilerState>();
	private readonly pendingAppends = new Map<string, Array<Extract<SceneOperationEnvelopeV2, { kind: "element.append" }>>>();
	private readonly pendingTextDeletes = new Map<string, Set<string>>();
	private readonly pendingTextOperations = new Map<string, Array<Extract<SceneOperationEnvelopeV2, { kind: "text.patch" }>>>();
	private readonly quarantinedMissingElements = new Set<string>();
	needsResync = false;

	hasPendingDependencies() {
		for (const id of this.pendingAppends.keys()) if (!this.quarantinedMissingElements.has(id) || this.elements.has(id)) return true;
		for (const id of this.pendingTextOperations.keys()) if (!this.quarantinedMissingElements.has(id) || this.elements.has(id)) return true;
		return false;
	}

	quarantineMissingElements(ids?: readonly string[]): string[] {
		const selected = ids ?? [...this.pendingTextOperations.keys(), ...this.pendingAppends.keys()];
		for (const id of selected) {
			if (!this.elements.has(id) && (this.pendingTextOperations.has(id) || this.pendingAppends.has(id))) this.quarantinedMissingElements.add(id);
		}
		return this.getQuarantinedElementIds();
	}

	hasQuarantinedElements() {
		for (const id of this.quarantinedMissingElements) {
			if (!this.elements.has(id) && (this.pendingTextOperations.has(id) || this.pendingAppends.has(id))) return true;
		}
		return false;
	}

	getQuarantinedElementIds(): string[] {
		return [...this.quarantinedMissingElements].filter((id) => !this.elements.has(id) && (this.pendingTextOperations.has(id) || this.pendingAppends.has(id)));
	}

	getPendingDiagnostics() {
		const reasons: Array<"missing-create-path" | "missing-create-text" | "missing-range-path"> = [];
		let pendingAppendOps = 0;
		for (const [id, ops] of this.pendingAppends) {
			if (this.quarantinedMissingElements.has(id) && !this.elements.has(id)) continue;
			pendingAppendOps += ops.length;
			const reason = this.elements.has(id) ? "missing-range-path" : "missing-create-path";
			if (!reasons.includes(reason)) reasons.push(reason);
		}
		let pendingTextOps = 0;
		for (const [id, ops] of this.pendingTextOperations) {
			if (this.quarantinedMissingElements.has(id) && !this.elements.has(id)) continue;
			pendingTextOps += ops.length;
			if (!reasons.includes("missing-create-text")) reasons.push("missing-create-text");
		}
		return {
			pendingAppendOps,
			pendingTextOps,
			quarantinedIds: this.getQuarantinedElementIds(),
			reasons,
		};
	}
	private readonly legacyElementIds = new Set<string>();
	private readonly hydratedThrough = new Map<string, number>();
	private readonly legacyDeleted = new Map<string, boolean>();
	private readonly operations: SceneOperationEnvelopeV2[] = [];
	private readonly operationIds = new Set<string>();
	private readonly operationsByElement = new Map<string, SceneOperationEnvelopeV2[]>();
	private readonly operationsByHistoryGroup = new Map<string, SceneOperationEnvelopeV2[]>();
	private readonly elementCheckpoints = new Map<string, ElementCheckpoint>();
	private readonly revisionSeed = new Map<string, number>();
	private readonly historyEnabled = new Map<string, boolean>();
	private readonly latestHistoryToggle = new Map<string, Extract<SceneOperationEnvelopeV2, { kind: "history.toggle" }>>();
	private readonly pageClearBefore = new Map<number, RenderOrderKey>();
	private readonly spatial = new SpatialGridIndex();
	protected readonly dirtyRegions = new DirtyRegionSet();
	protected readonly order = new RenderOrderIndex((ref) => this.atoms[ref]!.order);
	private pageId = 0;
	protected maxStrokeWidth = 1;
	protected visibleAtomCount = 0;
	protected dirtyFullMode = false;
	protected bulkLoading = false;
	private deferCompaction = false;

	protected onPrefixMayInvalidate(_order?: RenderOrderKey, _fullReset = false, _fromAppend = false) {}

	reset(pageId = this.pageId) {
		this.renderFullRequired = true;
		this.changedRenderElements.clear();
		this.addedRenderAtoms.clear();
		this.materializedRevision += 1;
		this.atoms.length = 0;
		this.staleAtomCount = 0;
		this.elements.clear();
		this.elementBoundsCache.clear();
		this.compilerStates.clear();
		this.pendingAppends.clear();
		this.pendingTextDeletes.clear();
		this.pendingTextOperations.clear();
		this.quarantinedMissingElements.clear();
		this.needsResync = false;
		this.legacyElementIds.clear();
		this.hydratedThrough.clear();
		this.legacyDeleted.clear();
		this.operations.length = 0;
		this.operationIds.clear();
		this.operationsByElement.clear();
		this.operationsByHistoryGroup.clear();
		this.elementCheckpoints.clear();
		this.revisionSeed.clear();
		this.historyEnabled.clear();
		this.latestHistoryToggle.clear();
		this.pageClearBefore.clear();
		this.spatial.clear();
		this.order.clear();
		this.dirtyRegions.clear();
		this.pageId = pageId;
		this.maxStrokeWidth = 1;
		this.visibleAtomCount = 0;
		this.dirtyFullMode = false;
		this.bulkLoading = false;
		this.deferCompaction = false;
		this.onPrefixMayInvalidate(undefined, true);
	}

	beginBulkLoad() {
		this.bulkLoading = true;
	}

	endBulkLoad() {
		if (!this.bulkLoading) return;
		this.bulkLoading = false;
		this.spatial.clear();
		for (const atom of this.atoms) {
			const element = this.elements.get(atom.elementId);
			if (!element || atom.elementRevision !== element.revision) continue;
			this.spatial.addAtom(atom.elementId, atom.ref, element.isIdentityMatrix ? atom.bounds : transformBounds(element.matrix, atom.bounds));
		}
	}

	setPage(pageId: number) {
		if (pageId !== this.pageId) {
			this.materializedRevision += 1;
			this.renderFullRequired = true;
			this.onPrefixMayInvalidate(undefined, true);
		}
		this.pageId = pageId;
	}

	ingestFlatPoint(point: FlatPoint) {
		this.changedRenderElements.add(point.cmdId);
		this.materializedRevision += 1;
		let element = this.elements.get(point.cmdId);
		if (!element) {
			element = this.createElement(
				point.cmdId,
				point.pageId,
				{
					elementKind: "path",
					toolId: point.tool,
					recipeId: "stroke",
					style: {
						color: point.color,
						size: point.size,
						strokePattern: point.strokePattern ?? "solid",
						opacity: point.tool === "highlighter" ? 0.32 : point.tool === "pencil" ? 0.78 : 1,
					},
				},
				pointOrder(point.cmdId, point, point.pointIndex ?? 0)
			);
			this.legacyElementIds.add(element.id);
		}
		element.deleted = point.isDeleted;
		this.legacyDeleted.set(element.id, point.isDeleted);
		const sourceIndex = point.pointIndex ?? element.points.length;
		return this.appendPoint(element, { x: point.x, y: point.y, p: point.p, lamport: point.lamport }, sourceIndex, pointOrder(point.cmdId, point, sourceIndex));
	}

	appendCommandPoints(command: Command, points: Point[]) {
		if (command.type !== "path" || points.length === 0) return [] as number[];
		this.changedRenderElements.add(command.id);
		this.materializedRevision += 1;
		let element = this.elements.get(command.id);
		if (!element) {
			const first = points[0]!;
			element = this.createElement(command.id, command.pageId, commandDescriptor(command), pointOrder(command.id, first, 0));
			this.legacyElementIds.add(command.id);
		}
		element.deleted = command.isDeleted;
		this.legacyDeleted.set(element.id, command.isDeleted);
		element.descriptor = commandDescriptor(command);
		const created: number[] = [];
		for (const point of points) {
			const sourceIndex = element.points.length;
			created.push(...this.appendPoint(element, point, sourceIndex, pointOrder(command.id, point, sourceIndex)));
		}
		return created;
	}

	finishElement(elementId: string) {
		const element = this.elements.get(elementId);
		if (!element || element.descriptor.recipeId !== "stroke") return [] as number[];
		const state = this.compilerStates.get(elementId);
		if (state && !state.finished && state.pointCount === 1 && (element.descriptor.toolId === "pencil" || element.descriptor.toolId === "highlighter")) {
			this.changedRenderElements.add(elementId);
			this.materializedRevision += 1;
			state.finished = true;
			return [...element.atomRefs];
		}
		const atoms = finishCompiledStroke({
			elementId,
			elementRevision: element.revision,
			pageId: element.pageId,
			descriptor: element.descriptor,
			state: this.compilerStates.get(elementId),
		});
		if (atoms.length) this.materializedRevision += 1;
		return atoms.map((atom) => this.storeAtom(element, atom));
	}

	finishAllOpenStrokes() {
		const refs: number[] = [];
		for (const elementId of this.compilerStates.keys()) refs.push(...this.finishElement(elementId));
		return refs;
	}

	rebuildFromCommands(commands: Command[], pageId: number) {
		const steps = this.rebuildFromCommandsSteps(commands, pageId);
		while (!steps.next().done) { /* synchronous caller */ }
	}

	*rebuildFromCommandsSteps(commands: Command[], pageId: number): Generator<void> {
		this.reset(pageId);
		let work = 0;
		const points: FlatPoint[] = [];
		const sceneOperations: SceneOperationEnvelopeV2[] = [];
		for (const command of commands) {
			if (++work % 128 === 0) yield;
			if (command.type === "scene-op" && command.sceneOperation) {
				sceneOperations.push(command.sceneOperation);
				continue;
			}
			if (command.type !== "path" || command.pageId !== pageId || !command.points) continue;
			for (let pointIndex = 0; pointIndex < command.points.length; pointIndex += 1) {
				const point = command.points[pointIndex]!;
				points.push({
					...point,
					cmdId: command.id,
					pageId: command.pageId,
					userId: command.userId,
					tool: command.tool ?? "pen",
					color: command.color ?? "#000000",
					size: command.size ?? 3,
					isDeleted: command.isDeleted,
					pointIndex,
					strokePattern: command.strokePattern,
				});
				if (++work % 128 === 0) yield;
			}
		}
		const comparePoints = (left: FlatPoint, right: FlatPoint) => compareRenderOrder(pointOrder(left.cmdId, left, left.pointIndex ?? 0), pointOrder(right.cmdId, right, right.pointIndex ?? 0));
		yield* sortInSteps(points, comparePoints);
		for (const point of points) {
			this.ingestFlatPoint(point);
			if (++work % 128 === 0) yield;
		}
		this.finishAllOpenStrokes();
		const compareOperations = (left: SceneOperationEnvelopeV2, right: SceneOperationEnvelopeV2) => compareRenderOrder(sceneOperationOrderKey(left), sceneOperationOrderKey(right));
		yield* sortInSteps(sceneOperations, compareOperations);
		for (const operation of sceneOperations) {
			yield* this.applyOperationSteps(operation);
			if (++work % 128 === 0) yield;
		}
	}

	applyOperation(operation: SceneOperationEnvelopeV2) {
		const steps = this.applyOperationSteps(operation);
		let result = steps.next();
		while (!result.done) result = steps.next();
		return result.value;
	}

	hasOperation(opId: string) {
		return this.operationIds.has(opId);
	}

	*applyOperationSteps(operation: SceneOperationEnvelopeV2): Generator<void, string[]> {
		if (operation.kind === "element.create" && operation.payload.descriptor.asset && "key" in operation.payload.descriptor.asset && !resolveStickerAsset(operation.payload.descriptor.asset.key, operation.payload.descriptor.asset.version)) {
			this.needsResync = true;
			return [] as string[];
		}
		if (this.operationIds.has(operation.opId)) return [] as string[];
		const orderedAppend = this.canAppendWithoutRebuild(operation, true);
		if (operation.kind === "page.clear") this.renderFullRequired = true;
		else if (operation.kind === "history.toggle") {
			const impact = this.getHistoryImpact(operation.payload.targetHistoryGroupId);
			if (impact.pageWide) this.renderFullRequired = true;
			else for (const id of impact.elementIds) this.changedRenderElements.add(id);
		} else if (!this.canAppendWithoutRebuild(operation, true)) {
			for (const id of operationTargets(operation)) this.changedRenderElements.add(id);
		}
		this.materializedRevision += 1;
		this.operationIds.add(operation.opId);
		const insertAt = this.insertOperationOrdered(this.operations, operation);
		this.indexOperation(operation);
		const tail = insertAt === this.operations.length - 1;
		if (operation.kind === "history.toggle") {
			const groupId = operation.payload.targetHistoryGroupId;
			const latest = this.latestHistoryToggle.get(groupId);
			if (!latest || compareRenderOrder(sceneOperationOrderKey(latest), sceneOperationOrderKey(operation)) < 0) {
				this.latestHistoryToggle.set(groupId, operation);
				yield* this.applyHistoryToggleSteps(operation);
			}
			return operationTargets(operation);
		}
		if (!tail && !orderedAppend) {
			if (operation.kind === "page.clear") {
				yield* this.rebuildV2ElementsSteps();
			} else {
				yield* this.rebuildElementsSteps(new Set(operationTargets(operation)), sceneOperationOrderKey(operation));
			}
			return operationTargets(operation);
		}
		yield* this.applyOperationIncremental(operation);
		for (const elementId of operationTargets(operation)) yield* this.maybeCheckpointElement(elementId);
		return operationTargets(operation);
	}

	setLegacyCommandState(command: Command) {
		this.changedRenderElements.add(command.id);
		if (command.type === "scene-op" && command.sceneOperation) {
			this.applyOperation(command.sceneOperation);
			return;
		}
		const element = this.elements.get(command.id);
		if (!element || command.type !== "path") return;
		this.materializedRevision += 1;
		const wasVisible = this.isElementBaseVisible(element);
		element.deleted = command.isDeleted;
		this.legacyDeleted.set(element.id, command.isDeleted);
		const isVisible = this.isElementBaseVisible(element);
		if (wasVisible !== isVisible) this.visibleAtomCount += (isVisible ? 1 : -1) * element.atomRefs.length;
		element.descriptor = commandDescriptor(command);
		if (command.points && command.points.length !== element.points.length) {
			this.rebuildLegacyElement(command);
		}
	}

	removeElement(elementId: string) {
		this.changedRenderElements.add(elementId);
		const element = this.elements.get(elementId);
		if (element && !element.deleted) {
			this.materializedRevision += 1;
			if (this.isElementBaseVisible(element)) this.visibleAtomCount -= element.atomRefs.length;
			element.deleted = true;
		}
	}

	getElementPoints(elementId: string) {
		return this.elements.get(elementId)?.points.map((point) => ({ ...point })) ?? [];
	}

	operationMayRebuild(operation: SceneOperationEnvelopeV2) {
		if (this.canAppendWithoutRebuild(operation, true)) return false;
		const last = this.operations[this.operations.length - 1];
		return operation.kind === "history.toggle" || (last !== undefined && compareRenderOrder(sceneOperationOrderKey(operation), sceneOperationOrderKey(last)) < 0);
	}

	canAppendWithoutRebuild(operation: SceneOperationEnvelopeV2, includeComplete = false) {
		if (operation.kind !== "element.append" || (!includeComplete && operation.payload.isComplete) || this.operationIds.has(operation.opId)) return false;
		const element = this.elements.get(operation.elementId);
		const elementOperations = this.operationsByElement.get(operation.elementId);
		const last = elementOperations?.[elementOperations.length - 1];
		return !!element && operation.payload.sourceStart === element.points.length && !this.pendingAppends.has(operation.elementId) &&
			(!last || compareRenderOrder(sceneOperationOrderKey(operation), sceneOperationOrderKey(last)) >= 0);
	}

	hasHydratedPathRange(elementId: string, sourceEndExclusive: number) {
		const element = this.elements.get(elementId);
		return Boolean(
			element &&
			element.descriptor.elementKind === "path" &&
			element.points.length >= sourceEndExclusive
		);
	}

	exportFlatPoints(excludedElementIds: ReadonlySet<string> = new Set()) {
		const steps = this.exportFlatPointsSteps(excludedElementIds);
		let result = steps.next();
		while (!result.done) result = steps.next();
		return result.value;
	}

	*exportFlatPointsSteps(excludedElementIds: ReadonlySet<string> = new Set()): Generator<void, FlatPoint[]> {
		const points: FlatPoint[] = [];
		let work = 0;
		for (const element of this.elements.values()) {
			if (element.pageId !== this.pageId || excludedElementIds.has(element.id) || element.descriptor.elementKind !== "path") continue;
			for (let pointIndex = 0; pointIndex < element.points.length; pointIndex += 1) {
				const point = element.points[pointIndex]!;
				const transformed = transformPoint(element.matrix, point.x, point.y);
				points.push({
					...point,
					x: transformed.x,
					y: transformed.y,
					cmdId: element.id,
					pageId: element.pageId,
					userId: "",
					tool: element.descriptor.toolId as FlatPoint["tool"],
					color: element.descriptor.style.color,
					size: element.descriptor.style.size,
					isDeleted: element.deleted,
					pointIndex,
					strokePattern: element.descriptor.style.strokePattern,
				});
				if (++work % 128 === 0) yield;
			}
		}
		yield* sortInSteps(points, (left, right) => compareRenderOrder(pointOrder(left.cmdId, left, left.pointIndex ?? 0), pointOrder(right.cmdId, right, right.pointIndex ?? 0)));
		return points;
	}

	queryDirtyCandidates(
		dirtyRect: AabbBox,
		logicalWidth: number,
		logicalHeight: number,
		excludedElementIds: ReadonlySet<string> = new Set(),
		ordered = true
	) {
		const normalized = this.pixelRectToNormalized(dirtyRect, logicalWidth, logicalHeight);
		const query = this.spatial.query(normalized);
		const candidateRefs: number[] = [];
		for (const ref of query.atomRefs) {
			const atom = this.atoms[ref];
			if (!atom) continue;
			const element = this.elements.get(atom.elementId);
			if (!this.isAtomVisible(atom, element, excludedElementIds)) continue;
			const bounds = element!.isIdentityMatrix ? atom.bounds : transformBounds(element!.matrix, atom.bounds);
			if (intersects(bounds, normalized)) candidateRefs.push(ref);
		}
		if (ordered) candidateRefs.sort((left, right) => compareRenderOrder(this.atoms[left]!.order, this.atoms[right]!.order));
		return {
			candidateRefs,
			gridCells: query.gridCells,
			candidateChunks: query.chunkIds.length,
		};
	}

	hitTestTopmost(x: number, y: number, logicalWidth: number, logicalHeight: number) {
		const radius = 8;
		const bounds = this.pixelRectToNormalized(
			{ minX: x - radius, minY: y - radius, maxX: x + radius, maxY: y + radius, width: radius * 2, height: radius * 2 },
			logicalWidth,
			logicalHeight
		);
		const refs = this.spatial.query(bounds).atomRefs;
		refs.sort((left, right) => compareRenderOrder(this.atoms[right]!.order, this.atoms[left]!.order));
		for (const ref of refs) {
			const atom = this.atoms[ref];
			const element = atom ? this.elements.get(atom.elementId) : undefined;
			if (!atom || !this.isAtomVisible(atom, element, new Set()) || atom.toolId === "eraser") continue;
			if (this.hitAtom(atom, element!, x, y, logicalWidth, logicalHeight)) return atom.elementId;
		}
		return null;
	}

	queryElements(rect: AabbBox, logicalWidth: number, logicalHeight: number) {
		const normalized = {
			minX: rect.minX / Math.max(1, logicalWidth),
			minY: rect.minY / Math.max(1, logicalHeight),
			maxX: rect.maxX / Math.max(1, logicalWidth),
			maxY: rect.maxY / Math.max(1, logicalHeight),
			width: rect.width / Math.max(1, logicalWidth),
			height: rect.height / Math.max(1, logicalHeight),
		};
		const coarse = this.pixelRectToNormalized(rect, logicalWidth, logicalHeight);
		const ids = new Set<string>();
		for (const ref of this.spatial.query(coarse).atomRefs) {
			const atom = this.atoms[ref];
			const element = atom ? this.elements.get(atom.elementId) : undefined;
			if (
				atom &&
				element &&
				this.isAtomVisible(atom, element, new Set()) &&
				intersects(element.isIdentityMatrix ? atom.bounds : transformBounds(element.matrix, atom.bounds), coarse) &&
				this.atomIntersectsBox(atom, element, normalized, logicalWidth, logicalHeight)
			) ids.add(atom.elementId);
		}
		return Array.from(ids);
	}

	computeEraseTargets(eraser: Point[], eraserSize: number, logicalWidth: number, logicalHeight: number, wholeObjects = false) {
		if (eraser.length === 0) return [] as EraseTarget[];
		const xs = eraser.map((point) => point.x * logicalWidth);
		const ys = eraser.map((point) => point.y * logicalHeight);
		const radius = eraserSize / 2;
		const rect = {
			minX: Math.min(...xs) - radius,
			minY: Math.min(...ys) - radius,
			maxX: Math.max(...xs) + radius,
			maxY: Math.max(...ys) + radius,
			width: Math.max(...xs) - Math.min(...xs) + radius * 2,
			height: Math.max(...ys) - Math.min(...ys) + radius * 2,
		};
		const normalized = this.pixelRectToNormalized(rect, logicalWidth, logicalHeight);
		const targets = new Map<string, EraseTarget>();
		for (const ref of this.spatial.query(normalized).atomRefs) {
			const atom = this.atoms[ref];
			const element = atom ? this.elements.get(atom.elementId) : undefined;
			if (!atom || !element || !this.isAtomVisible(atom, element, new Set()) || atom.toolId === "eraser") continue;
			if (!wholeObjects && atom.recipeId !== "stroke") continue;
			if (wholeObjects) {
				if (this.eraserTouchesAtom(atom, element, eraser, eraserSize, logicalWidth, logicalHeight)) {
					targets.set(element.id, { elementId: element.id, eraseWhole: true });
				}
				continue;
			}
			if (atom.recipeId !== "stroke") continue;
			const intervals = cutIntervalsForStrokeAtom(
				atom,
				eraser,
				eraserSize,
				logicalWidth,
				logicalHeight,
				(x, y) => transformPoint(element.matrix, x, y),
				matrixScale(element.matrix)
			);
			if (intervals.length > 0) {
				const inverseMatrix = invertMatrix(element.matrix);
				if (inverseMatrix) targets.set(element.id, { elementId: element.id, mask: { points: eraser.map((point) => ({ ...point })), size: eraserSize, width: logicalWidth, height: logicalHeight, inverseMatrix } });
			}
		}
		return Array.from(targets.values()).sort((left, right) => left.elementId < right.elementId ? -1 : left.elementId > right.elementId ? 1 : (left.atomId ?? "") < (right.atomId ?? "") ? -1 : 1);
	}

	getTextEditorState(elementId: string) {
		const element = this.elements.get(elementId);
		if (!element || !this.isElementBaseVisible(element) || !element.descriptor.box || (element.descriptor.elementKind !== "text" && element.descriptor.elementKind !== "sticky")) return null;
		return {
			descriptor: { ...element.descriptor, style: { ...element.descriptor.style }, box: { ...element.descriptor.box } },
			matrix: [...element.matrix] as AffineMatrix,
			characters: this.orderedCharacters(element.characters).filter((character) => !character.deleted).map(({ charId, grapheme }) => ({ charId, grapheme })),
		};
	}

	getResizedTextBox(elementId: string, delta: AffineMatrix) {
		const element = this.elements.get(elementId);
		if (!element || (element.descriptor.elementKind !== "text" && element.descriptor.elementKind !== "sticky") || !element.descriptor.box) return null;
		const inverse = invertMatrix(element.matrix);
		if (!inverse) return null;
		return transformBounds(multiplyMatrices(multiplyMatrices(inverse, delta), element.matrix), element.descriptor.box);
	}

	previewTextBox(elementId: string, box: AabbBox) {
		this.changedRenderElements.add(elementId);
		if (this.elements.has(elementId)) this.materializedRevision += 1;
		this.applyElementStyle(elementId, {}, box);
	}

	getSceneRevision() { return this.materializedRevision; }

	getElementBounds(elementId: string) {
		const element = this.elements.get(elementId);
		if (!element) return null;
		const cached = this.elementBoundsCache.get(elementId);
		if (cached) return { ...cached };
		let bounds: AabbBox | null = (element.descriptor.elementKind === "text" || element.descriptor.elementKind === "sticky") && element.descriptor.box
			? (element.isIdentityMatrix ? element.descriptor.box : transformBounds(element.matrix, element.descriptor.box))
			: null;
		for (const ref of element.atomRefs) {
			const atom = this.atoms[ref];
			if (atom?.elementRevision === element.revision) {
				bounds = unionBounds(bounds, element.isIdentityMatrix ? atom.bounds : transformBounds(element.matrix, atom.bounds));
			}
		}
		if (bounds) this.elementBoundsCache.set(elementId, bounds);
		return bounds ? { ...bounds } : null;
	}

	get atomCount() {
		return this.atoms.length;
	}

	getAtomBoundsSince(firstRef: number, elementIds?: ReadonlySet<string>) {
		let bounds: AabbBox | null = null;
		for (let ref = Math.max(0, firstRef); ref < this.atoms.length; ref += 1) {
			const atom = this.atoms[ref];
			const element = atom ? this.elements.get(atom.elementId) : undefined;
			if (!atom || !element || atom.elementRevision !== element.revision) continue;
			if (elementIds && !elementIds.has(element.id)) continue;
			bounds = unionBounds(bounds, element.isIdentityMatrix ? atom.bounds : transformBounds(element.matrix, atom.bounds));
		}
		return bounds;
	}

	getHistoryImpact(historyGroupId: string) {
		const elementIds = new Set<string>();
		let pageWide = false;
		for (const operation of this.operationsByHistoryGroup.get(historyGroupId) ?? []) {
			if (operation.kind === "page.clear") pageWide = true;
			for (const elementId of operationTargets(operation)) elementIds.add(elementId);
		}
		return { elementIds: Array.from(elementIds), pageWide };
	}

	getVisibleAtomOrder() {
		const result: Array<{ atomId: string; elementId: string; order: RenderOrderKey }> = [];
		this.order.forEach((ref) => {
			const atom = this.atoms[ref];
			if (atom && this.isAtomVisible(atom, this.elements.get(atom.elementId), new Set())) {
				result.push({ atomId: atom.atomId, elementId: atom.elementId, order: { ...atom.order } });
			}
		});
		return result;
	}

	/** Capture a detached render view; consumers never mutate the scene core. */
	getRenderIR(): RenderIRFrame {
		const refs: number[] = [];
		this.order.forEach((ref) => refs.push(ref));
		const items = structuredClone(Array.from(this.renderItemsForRefs(refs, new Set())));
		this.changedRenderElements.clear();
		this.addedRenderAtoms.clear();
		this.renderFullRequired = false;
		return { version: 1, revision: this.materializedRevision, items };
	}

	/** Emit changes since the preceding frame without comparing whole serialized scenes. */
	getRenderIRDelta(previous: RenderIRFrame): RenderIRDelta | null {
		if (this.renderFullRequired) return null;
		const changed = this.changedRenderElements;
		const oldItems = previous.items.filter((item) => changed.has(item.atom.elementId));
		const refs: number[] = [];
		this.order.forEach((ref) => refs.push(ref));
		const order: string[] = [];
		const upserted: RenderIRItem[] = [];
		for (const item of this.renderItemsForRefs(refs, new Set())) {
			order.push(item.id);
			if (changed.has(item.atom.elementId) || this.addedRenderAtoms.has(item.id)) upserted.push(item);
		}
		const newIds = new Set(upserted.map((item) => item.id));
		const delta: RenderIRDelta = {
			version: 1, baseRevision: previous.revision, revision: this.materializedRevision,
			removed: oldItems.filter((item) => !newIds.has(item.id)).map((item) => item.id),
			upserted: structuredClone(upserted), order,
			dirtyBounds: [...oldItems, ...upserted].map((item) => transformBounds(item.matrix, item.atom.bounds)),
		};
		this.changedRenderElements.clear();
		this.addedRenderAtoms.clear();
		return delta;
	}

	protected *renderItemsForRefs(refs: readonly number[], excluded: ReadonlySet<string>): IterableIterator<RenderIRItem> {
		for (const ref of refs) {
			const atom = this.atoms[ref];
			const element = atom ? this.elements.get(atom.elementId) : undefined;
			if (!atom || !element || !this.isAtomVisible(atom, element, excluded)) continue;
			const id = `${atom.elementId.length}:${atom.elementId}${atom.atomId}`;
			yield {
				id, handle: { id, generation: atom.generation ?? 0, epoch: this.atomEpoch }, atom,
				...(element.descriptor.component ? { component: element.descriptor.component } : {}),
				matrix: element.matrix, erasedIntervals: element.erasedIntervals.get(atom.atomId) ?? [], eraseMasks: element.eraseMasks,
				opacity: element.descriptor.style.opacity,
			};
		}
	}

	resolveAtomHandle(handle: AtomHandle): RenderIRItem | null {
		if (handle.epoch !== this.atomEpoch) return null;
		for (const atom of this.atoms) {
			if (atom.generation !== handle.generation || `${atom.elementId.length}:${atom.elementId}${atom.atomId}` !== handle.id) continue;
			const item = this.renderItemsForRefs([atom.ref], new Set()).next().value;
			return item ? structuredClone(item) : null;
		}
		return null;
	}

	getStats(): SceneStats {
		let visibleAtoms = 0;
		this.order.forEach((ref) => {
			const atom = this.atoms[ref];
			if (atom && this.isAtomVisible(atom, this.elements.get(atom.elementId), new Set())) visibleAtoms += 1;
		});
		const spatial = this.spatial.stats();
		return {
			atoms: this.atoms.length,
			visibleAtoms,
			elements: this.elements.size,
			orderBlocks: this.order.blockCount,
			geometryChunks: spatial.chunks,
			gridReferences: spatial.gridReferences,
			largeChunks: spatial.largeChunks,
		};
	}

	sceneHash() {
		const rows: string[] = [];
		this.order.forEach((ref) => {
			const atom = this.atoms[ref];
			const element = atom ? this.elements.get(atom.elementId) : undefined;
			if (!atom || !this.isAtomVisible(atom, element, new Set())) return;
			const geometry = { ...atom, ref: undefined, generation: undefined, elementRevision: undefined };
			rows.push(`${JSON.stringify(geometry)}|${element!.matrix.join(",")}|${JSON.stringify(element!.erasedIntervals.get(atom.atomId) ?? [])}|${JSON.stringify(element!.eraseMasks)}`);
		});
		let hash = 2166136261;
		for (const char of rows.join("\n")) {
			hash ^= char.charCodeAt(0);
			hash = Math.imul(hash, 16777619);
		}
		return (hash >>> 0).toString(16).padStart(8, "0");
	}

	private createElement(id: string, pageId: number, descriptor: SceneElementDescriptor, createOrder: RenderOrderKey) {
		const element: SceneElementState = {
			id,
			pageId,
			descriptor,
			createOrder,
			revision: this.revisionSeed.get(id) ?? 0,
			deleted: false,
			matrix: cloneMatrix(IDENTITY_MATRIX),
			isIdentityMatrix: true,
			points: [],
			atomRefs: [],
			erasedIntervals: new Map(),
			eraseMasks: [],
			characters: new Map(),
		};
		this.elements.set(id, element);
		this.maxStrokeWidth = Math.max(this.maxStrokeWidth, descriptor.style.size);
		return element;
	}

	private appendPoint(element: SceneElementState, point: Point, sourceIndex: number, order: RenderOrderKey) {
		element.points.push(point);
		const result = compileStrokeSample({
			elementId: element.id,
			elementRevision: element.revision,
			pageId: element.pageId,
			descriptor: element.descriptor,
			point,
			order,
			sourceIndex,
			previousState: this.compilerStates.get(element.id),
		});
		this.compilerStates.set(element.id, result.state);
		return result.atoms.map((atom) => this.storeAtom(element, atom));
	}

	private storeAtom(element: SceneElementState, atom: Omit<RenderAtom, "ref">) {
		const ref = this.atoms.length;
		const stored = { ...atom, ref, generation: ++this.nextAtomGeneration } as RenderAtom;
		this.atoms.push(stored);
		this.addedRenderAtoms.add(`${stored.elementId.length}:${stored.elementId}${stored.atomId}`);
		element.atomRefs.push(ref);
		const cached = this.elementBoundsCache.get(element.id);
		if (cached) this.elementBoundsCache.set(element.id, unionBounds(cached, element.isIdentityMatrix ? stored.bounds : transformBounds(element.matrix, stored.bounds))!);
		this.order.insert(ref);
		if (!this.bulkLoading) {
			this.spatial.addAtom(element.id, ref, element.isIdentityMatrix ? stored.bounds : transformBounds(element.matrix, stored.bounds));
		}
		if (this.isElementBaseVisible(element)) this.visibleAtomCount += 1;
		this.onPrefixMayInvalidate(stored.order, false, true);
		return ref;
	}

	private indexOperation(operation: SceneOperationEnvelopeV2) {
		if (operation.kind !== "history.toggle") {
			const group = this.operationsByHistoryGroup.get(operation.historyGroupId) ?? [];
			this.insertOperationOrdered(group, operation);
			this.operationsByHistoryGroup.set(operation.historyGroupId, group);
		}
		for (const elementId of new Set(operationTargets(operation))) {
			const elementOperations = this.operationsByElement.get(elementId) ?? [];
			this.insertOperationOrdered(elementOperations, operation);
			this.operationsByElement.set(elementId, elementOperations);
		}
	}

	private insertOperationOrdered(target: SceneOperationEnvelopeV2[], operation: SceneOperationEnvelopeV2) {
		const key = sceneOperationOrderKey(operation);
		let low = 0;
		let high = target.length;
		if (high === 0 || compareRenderOrder(sceneOperationOrderKey(target[high - 1]!), key) <= 0) {
			target.push(operation);
			return high;
		}
		while (low < high) {
			const middle = (low + high) >>> 1;
			if (compareRenderOrder(sceneOperationOrderKey(target[middle]!), key) <= 0) low = middle + 1;
			else high = middle;
		}
		target.splice(low, 0, operation);
		return low;
	}

	private *applyHistoryToggleSteps(operation: Extract<SceneOperationEnvelopeV2, { kind: "history.toggle" }>): Generator<void> {
		this.historyEnabled.set(operation.payload.targetHistoryGroupId, operation.payload.enabled);
		const groupOperations = this.operationsByHistoryGroup.get(operation.payload.targetHistoryGroupId) ?? [];
		if (groupOperations.some((candidate) => candidate.kind === "page.clear")) {
			yield* this.rebuildV2ElementsSteps();
			return;
		}
		const affected = new Set<string>();
		for (const candidate of groupOperations) for (const elementId of operationTargets(candidate)) affected.add(elementId);
		let earliest: RenderOrderKey | null = null;
		for (const candidate of groupOperations) {
			const order = sceneOperationOrderKey(candidate);
			if (!earliest || compareRenderOrder(order, earliest) < 0) earliest = order;
		}
		yield* this.rebuildElementsSteps(affected, earliest);
	}

	private *maybeCheckpointElement(elementId: string): Generator<void> {
		const operations = this.operationsByElement.get(elementId);
		const count = operations?.length ?? 0;
		const element = this.elements.get(elementId);
		if (count < 128 || (count & (count - 1)) !== 0 || !element || this.legacyElementIds.has(elementId) ||
			this.hydratedThrough.has(elementId) || this.pendingAppends.has(elementId) || this.pendingTextOperations.has(elementId) || this.pendingTextDeletes.has(elementId)) return;
		const savedElement = cloneCheckpointElement({ ...element, points: [], atomRefs: [] });
		const atoms: RenderAtom[] = [];
		const styles = new Map<RenderAtom["style"], RenderAtom["style"]>();
		for (let index = 0; index < element.points.length; index += 1) {
			savedElement.points.push({ ...element.points[index]! });
			if (index % 128 === 127) yield;
		}
		for (let index = 0; index < element.atomRefs.length; index += 1) {
			const atom = this.atoms[element.atomRefs[index]!];
			// Geometry is immutable; style is copied once per shared style object so
			// edits cannot mutate the saved prefix or require per-atom JSON cloning.
			if (atom && atom.elementRevision === element.revision) {
				let style = styles.get(atom.style);
				if (!style) { style = { ...atom.style }; styles.set(atom.style, style); }
				atoms.push({ ...atom, style });
			}
			if (index % 128 === 127) yield;
		}
		this.elementCheckpoints.set(elementId, {
			lastOrder: sceneOperationOrderKey(operations![count - 1]!),
			element: savedElement,
			atoms,
			compiler: this.compilerStates.has(elementId) ? cloneCheckpointValue(this.compilerStates.get(elementId)!) : undefined,
		});
	}

	private *rebuildElementsSteps(elementIds: ReadonlySet<string>, changedOrder: RenderOrderKey | null = null): Generator<void> {
		let work = 0;
		const wasDeferred = this.deferCompaction;
		this.deferCompaction = true;
		for (const elementId of elementIds) {
			const checkpoint = this.elementCheckpoints.get(elementId);
			const usable = checkpoint && changedOrder && compareRenderOrder(checkpoint.lastOrder, changedOrder) < 0;
			if (checkpoint && !usable) this.elementCheckpoints.delete(elementId);
			this.elementBoundsCache.delete(elementId);
			this.pendingAppends.delete(elementId);
			this.pendingTextDeletes.delete(elementId);
			this.pendingTextOperations.delete(elementId);
			this.hydratedThrough.delete(elementId);
			const previous = this.elements.get(elementId);
			if (previous && this.isElementBaseVisible(previous)) this.visibleAtomCount -= previous.atomRefs.length;
			if (previous && this.legacyElementIds.has(elementId)) {
				previous.matrix = cloneMatrix(IDENTITY_MATRIX);
				previous.isIdentityMatrix = true;
				previous.deleted = this.legacyDeleted.get(elementId) ?? false;
				previous.erasedIntervals.clear();
				previous.eraseMasks = [];
				if (this.isElementBaseVisible(previous)) this.visibleAtomCount += previous.atomRefs.length;
			} else {
				if (previous) {
					this.staleAtomCount += previous.atomRefs.length;
					this.revisionSeed.set(elementId, previous.revision + 1);
				}
				this.elements.delete(elementId);
				this.compilerStates.delete(elementId);
			}
			if (usable) {
				const restored = cloneCheckpointElement({ ...checkpoint.element, points: [] });
				for (let index = 0; index < checkpoint.element.points.length; index += 1) {
					restored.points.push({ ...checkpoint.element.points[index]! });
					if (++work % 128 === 0) yield;
				}
				restored.revision = this.revisionSeed.get(elementId) ?? restored.revision;
				this.elements.set(elementId, restored);
				if (checkpoint.compiler) this.compilerStates.set(elementId, cloneCheckpointValue(checkpoint.compiler));
				for (const atom of checkpoint.atoms) {
					this.storeAtom(restored, { ...atom, elementRevision: restored.revision });
					if (++work % 128 === 0) yield;
				}
			}
			const elementOperations = this.operationsByElement.get(elementId) ?? [];
			let start = 0;
			if (usable) {
				let high = elementOperations.length;
				while (start < high) {
					const middle = (start + high) >>> 1;
					if (compareRenderOrder(sceneOperationOrderKey(elementOperations[middle]!), checkpoint.lastOrder) <= 0) start = middle + 1;
					else high = middle;
				}
			}
			for (let index = start; index < elementOperations.length; index += 1) {
				const candidate = elementOperations[index]!;
				if (candidate.kind === "history.toggle" || !this.isOperationEnabled(candidate)) continue;
				yield* this.applyOperationToElement(candidate, elementId);
				if (++work % 32 === 0) yield;
			}
			if (!this.pendingTextOperations.has(elementId) && !this.pendingAppends.has(elementId)) this.quarantinedMissingElements.delete(elementId);
			if (++work % 32 === 0) yield;
		}
		this.deferCompaction = wasDeferred;
		if (this.shouldCompactIndexes()) yield* this.compactIndexesSteps();
	}

	private *applyOperationToElement(operation: SceneOperationEnvelopeV2, elementId: string): Generator<void> {
		switch (operation.kind) {
			case "component.replace":
				if (operation.elementId === elementId) yield* this.replaceComponent(operation);
				break;
			case "element.create":
				if (operation.elementId === elementId) yield* this.applyCreate(elementId, operation.pageId, operation.payload, sceneOperationOrderKey(operation));
				break;
			case "element.append": {
				if (operation.elementId !== elementId) break;
				const element = this.elements.get(elementId);
				yield* this.appendOperationPoints(element, operation);
				break;
			}
			case "element.transform": {
				const target = operation.payload.targets.find((candidate) => candidate.elementId === elementId);
				if (target) this.applyElementMatrix(elementId, target.deltaMatrix);
				break;
			}
			case "element.style":
				if (operation.elementId === elementId) this.applyElementStyle(elementId, operation.payload.style, operation.payload.textBox);
				break;
			case "element.erase": {
				for (const target of operation.payload.targets) if (target.elementId === elementId) this.applyEraseTarget(target);
				break;
			}
			case "element.delete":
				if (operation.payload.elementIds.includes(elementId)) {
					const element = this.elements.get(elementId);
					if (element && !element.deleted) {
						if (this.isElementBaseVisible(element)) this.visibleAtomCount -= element.atomRefs.length;
						element.deleted = true;
					}
				}
				break;
			case "text.patch":
				if (operation.elementId === elementId) this.applyTextPatches(operation);
				break;
			case "page.clear":
			case "history.toggle":
				break;
		}
	}

	private *applyOperationIncremental(operation: SceneOperationEnvelopeV2): Generator<void> {
		if (!this.isOperationEnabled(operation)) return;
		switch (operation.kind) {
			case "component.replace":
				yield* this.replaceComponent(operation);
				break;
			case "element.create":
				yield* this.applyCreate(operation.elementId, operation.pageId, operation.payload, sceneOperationOrderKey(operation));
				break;
			case "element.append": {
				const element = this.elements.get(operation.elementId);
				yield* this.appendOperationPoints(element, operation);
				break;
			}
			case "element.transform":
				for (const target of operation.payload.targets) this.applyElementMatrix(target.elementId, target.deltaMatrix);
				break;
			case "element.style":
				this.applyElementStyle(operation.elementId, operation.payload.style, operation.payload.textBox);
				break;
			case "element.erase":
				for (const target of operation.payload.targets) this.applyEraseTarget(target);
				break;
			case "element.delete":
				for (const elementId of operation.payload.elementIds) {
					const element = this.elements.get(elementId);
					if (element && !element.deleted) {
						if (this.isElementBaseVisible(element)) this.visibleAtomCount -= element.atomRefs.length;
						element.deleted = true;
						this.onPrefixMayInvalidate({ ...element.createOrder, subIndex: -1 });
					}
				}
				break;
			case "text.patch":
				this.applyTextPatches(operation);
				break;
			case "history.toggle":
				this.historyEnabled.set(operation.payload.targetHistoryGroupId, operation.payload.enabled);
				this.onPrefixMayInvalidate(undefined, true);
				break;
			case "page.clear":
				this.applyPageClear(operation.pageId, operation.payload.before);
				break;
		}
	}

	private *replaceComponent(operation: Extract<SceneOperationEnvelopeV2, { kind: "component.replace" }>): Generator<void> {
		const previous = this.elements.get(operation.elementId);
		if (!previous?.descriptor.component || operation.payload.descriptor.elementKind !== "component") return;
		this.onPrefixMayInvalidate(previous.createOrder);
		this.elementBoundsCache.delete(previous.id);
		this.staleAtomCount += previous.atomRefs.length;
		if (this.isElementBaseVisible(previous)) this.visibleAtomCount -= previous.atomRefs.length;
		this.revisionSeed.set(previous.id, previous.revision + 1);
		this.elements.delete(previous.id);
		yield* this.applyCreate(previous.id, operation.pageId, { descriptor: operation.payload.descriptor, isComplete: true }, previous.createOrder);
		const next = this.elements.get(previous.id)!;
		next.deleted = previous.deleted;
		if (next.deleted && this.isElementBaseVisible({ ...next, deleted: false })) this.visibleAtomCount -= next.atomRefs.length;
		this.applyElementMatrix(previous.id, previous.matrix);
	}

	private *applyCreate(elementId: string, pageId: number, payload: ElementCreatePayload, order: RenderOrderKey): Generator<void> {
		this.quarantinedMissingElements.delete(elementId);
		const hydrated = this.elements.get(elementId);
		if (
			hydrated &&
			payload.descriptor.elementKind === "path" &&
			this.legacyElementIds.has(elementId)
		) {
			this.legacyElementIds.delete(elementId);
			this.hydratedThrough.set(elementId, hydrated.points.length);
			this.legacyDeleted.delete(elementId);
			hydrated.pageId = pageId;
			hydrated.descriptor = payload.descriptor;
			hydrated.createOrder = order;
			hydrated.deleted = false;
			this.maxStrokeWidth = Math.max(this.maxStrokeWidth, payload.descriptor.style.size);
			for (const ref of hydrated.atomRefs) {
				const atom = this.atoms[ref];
				if (!atom || atom.elementRevision !== hydrated.revision) continue;
				atom.toolId = payload.descriptor.toolId;
				atom.style = payload.descriptor.style;
			}
			this.onPrefixMayInvalidate({ ...order, subIndex: -1 });
			return;
		}
		if (hydrated) return;
		const element = this.createElement(elementId, pageId, payload.descriptor, order);
		if (payload.descriptor.elementKind !== "path") {
			this.pendingAppends.delete(elementId);
		}
		if (payload.descriptor.elementKind === "image" && payload.descriptor.asset && "kind" in payload.descriptor.asset) {
			const box = payload.descriptor.box ?? EMPTY_BOX;
			this.storeAtom(element, { atomId: `${elementId}:image:0`, elementId, elementRevision: element.revision, pageId, order,
				recipeId: "image", primitive: "image", toolId: payload.descriptor.toolId, style: payload.descriptor.style,
				asset: payload.descriptor.asset, box: { ...box }, bounds: { ...box } } as Omit<import("./sceneTypes").ImageAtom, "ref">);
			return;
		}
		if (payload.descriptor.elementKind === "component" && payload.descriptor.component) {
			const projection = new SceneCore(this.measureText);
			projection.pageId = pageId;
			for (let part = 0; part < payload.descriptor.component.fallback.length; part++) {
				const descriptor = payload.descriptor.component.fallback[part]!;
				const first = projection.atoms.length;
				yield* projection.applyCreate(`${elementId}:part:${part}`, pageId, { descriptor, isComplete: true }, order);
				for (let index = first; index < projection.atoms.length; index++) {
					const atom = projection.atoms[index]!;
					this.storeAtom(element, { ...atom, atomId: `${elementId}:part:${part}:${index-first}`, elementId,
						elementRevision: element.revision, order: { ...atom.order, sourceIndex: part * 10000 + atom.order.sourceIndex } });
					if (index % 128 === 127) yield;
				}
			}
			return;
		}
		if (payload.descriptor.elementKind === "path") {
			for (let sourceIndex = 0; sourceIndex < (payload.points?.length ?? 0); sourceIndex += 1) {
				const point = payload.points![sourceIndex]!;
				this.appendPoint(element, point, sourceIndex, { ...order, lamport: point.lamport, sourceIndex });
				if (sourceIndex % 128 === 127) yield;
			}
			if (payload.isComplete) this.finishElement(elementId);
			yield* this.drainPendingAppends(element);
			return;
		}
		if (payload.descriptor.elementKind === "shape") {
			this.storeShapeAtom(element, order);
			return;
		}
		if (payload.descriptor.elementKind === "sticker") {
			this.storeBitmapAtom(element, order);
			return;
		}
		if (payload.descriptor.elementKind === "text" || payload.descriptor.elementKind === "sticky") {
			splitGraphemes(payload.descriptor.text ?? "").forEach((grapheme, sourceIndex) => {
				const charId = `${elementId}:initial:${sourceIndex}`;
				element.characters.set(charId, { charId, afterId: sourceIndex === 0 ? null : `${elementId}:initial:${sourceIndex - 1}`, grapheme, deleted: false, order: { ...order, sourceIndex } });
			});
			const pending = this.pendingTextOperations.get(elementId) ?? [];
			this.pendingTextOperations.delete(elementId);
			for (let index = 0; index < pending.length; index++) {
				this.applyTextPatches(pending[index]!, true);
				if (index % 32 === 31) yield;
			}
			if (pending.length) this.finishTextPatches(element);
			else this.rebuildTextAtoms(element);
		}
	}

	private *appendOperationPoints(
		element: SceneElementState | undefined,
		operation: Extract<SceneOperationEnvelopeV2, { kind: "element.append" }>,
		drain = true
	): Generator<void> {
		if (element && element.descriptor.elementKind !== "path") {
			this.pendingAppends.delete(element.id);
			return;
		}
		if (!element || operation.payload.sourceStart > element.points.length) {
			const pending = this.pendingAppends.get(operation.elementId) ?? [];
			if (element && pending.length >= 1024) { this.needsResync = true; return; }
			pending.push(operation);
			this.pendingAppends.set(operation.elementId, pending);
			return;
		}
		for (let index = 0; index < operation.payload.points.length; index++) {
			const sourceIndex = operation.payload.sourceStart + index;
			const existing = element.points[sourceIndex];
			const point = operation.payload.points[index]!;
			const hydrated = sourceIndex < (this.hydratedThrough.get(element.id) ?? 0);
			const equal = (left: number, right: number) => left === right || (hydrated && left === Math.fround(right));
			if (existing && (!equal(existing.x, point.x) || !equal(existing.y, point.y) || !equal(existing.p, point.p) || existing.lamport !== point.lamport)) { this.needsResync = true; return; }
			if (index % 128 === 127) yield;
		}
		for (let index = 0; index < operation.payload.points.length; index += 1) {
			const point = operation.payload.points[index]!;
			const sourceIndex = operation.payload.sourceStart + index;
			if (sourceIndex >= element.points.length) this.appendPoint(element, point, sourceIndex, {
				...sceneOperationOrderKey(operation, sourceIndex),
				lamport: point.lamport,
			});
			if (index % 128 === 127) yield;
		}
		if (operation.payload.isComplete) this.finishElement(element.id);
		if (drain) yield* this.drainPendingAppends(element);
	}

	private *drainPendingAppends(element: SceneElementState): Generator<void> {
		const pending = this.pendingAppends.get(element.id);
		if (!pending) return;
		yield* sortInSteps(pending, (a, b) => a.payload.sourceStart - b.payload.sourceStart);
		let processed = 0;
		while (processed < pending.length && pending[processed]!.payload.sourceStart <= element.points.length) {
			yield* this.appendOperationPoints(element, pending[processed++]!, false);
			if (this.needsResync) break;
			if (processed % 32 === 0) yield;
		}
		if (processed > 0) pending.splice(0, processed);
		if (pending.length === 0) this.pendingAppends.delete(element.id);
	}

	private storeShapeAtom(element: SceneElementState, order: RenderOrderKey) {
		const box = element.descriptor.box ?? EMPTY_BOX;
		const atom: Omit<ShapeAtom, "ref"> = {
			atomId: `${element.id}:shape:0`, elementId: element.id, elementRevision: element.revision, pageId: element.pageId,
			order, recipeId: "shape", primitive: "shape", toolId: element.descriptor.toolId, style: element.descriptor.style,
			bounds: { ...box }, box: { ...box }, shapeKind: element.descriptor.shapeKind ?? "rectangle",
			shapeStart: element.descriptor.shapeStart,
			shapeEnd: element.descriptor.shapeEnd,
		};
		this.storeAtom(element, atom);
	}

	private storeBitmapAtom(element: SceneElementState, order: RenderOrderKey) {
		const box = element.descriptor.box ?? EMPTY_BOX;
		const atom: Omit<BitmapAtom, "ref"> = {
			atomId: `${element.id}:bitmap:0`, elementId: element.id, elementRevision: element.revision, pageId: element.pageId,
			order, recipeId: "bitmap", primitive: "bitmap", toolId: element.descriptor.toolId, style: element.descriptor.style,
			bounds: { ...box }, box: { ...box }, value: element.descriptor.asset && "key" in element.descriptor.asset ? resolveStickerAsset(element.descriptor.asset.key, element.descriptor.asset.version)?.value ?? "✨" : element.descriptor.sticker ?? "✨",
		};
		this.storeAtom(element, atom);
	}

	private applyTextPatches(operation: Extract<SceneOperationEnvelopeV2, { kind: "text.patch" }>, deferRender = false) {
		const element = this.elements.get(operation.elementId);
		if (!element) {
			const pending = this.pendingTextOperations.get(operation.elementId) ?? [];
			pending.push(operation);
			this.pendingTextOperations.set(operation.elementId, pending);
			return;
		}
		operation.payload.patches.forEach((patch, index) => {
			if (patch.type === "insert") {
				const deleted = this.pendingTextDeletes.get(element.id)?.delete(patch.charId) ?? false;
				element.characters.set(patch.charId, { charId: patch.charId, afterId: patch.afterId, grapheme: patch.grapheme, deleted, order: sceneOperationOrderKey(operation, index) });
			} else {
				const character = element.characters.get(patch.charId);
				if (character) character.deleted = true;
				else {
					const pending = this.pendingTextDeletes.get(element.id) ?? new Set<string>();
					if (pending.size >= 1024) this.needsResync = true;
					else { pending.add(patch.charId); this.pendingTextDeletes.set(element.id, pending); }
				}
			}
		});
		if (!deferRender) this.finishTextPatches(element);
	}

	private finishTextPatches(element: SceneElementState) {
		let missingParents = 0;
		for (const character of element.characters.values()) {
			if (character.afterId !== null && !element.characters.has(character.afterId)) missingParents += 1;
		}
		if (missingParents > 1024) this.needsResync = true;
		this.rebuildTextAtoms(element);
	}

	private rebuildTextAtoms(element: SceneElementState) {
		this.onPrefixMayInvalidate({ ...element.createOrder, subIndex: -1 });
		this.elementBoundsCache.delete(element.id);
		this.staleAtomCount += element.atomRefs.length;
		if (this.isElementBaseVisible(element)) this.visibleAtomCount -= element.atomRefs.length;
		element.revision += 1;
		element.atomRefs = [];
		const box = element.descriptor.box ?? { minX: 0.1, minY: 0.1, maxX: 0.5, maxY: 0.3, width: 0.4, height: 0.2 };
		if (element.descriptor.elementKind === "sticky") {
			const fillColor = element.descriptor.style.fillColor ?? "#fff7cc";
			const background: Omit<ShapeAtom, "ref"> = {
				atomId: `${element.id}:sticky-background`, elementId: element.id, elementRevision: element.revision, pageId: element.pageId,
				order: { ...element.createOrder, subIndex: -1 }, recipeId: "shape", primitive: "shape", toolId: "sticky",
				style: { ...element.descriptor.style, color: "#e7d58a", fillColor },
				bounds: { ...box }, box: { ...box }, shapeKind: "rounded-rectangle",
			};
			this.storeAtom(element, background);
		}
		const characters = this.orderedCharacters(element.characters).filter((character) => !character.deleted);
		const fontSize = element.descriptor.style.fontSize ?? DEFAULT_FONT_SIZE;
		const layout = element.descriptor.textLayout;
		const font = `${element.descriptor.style.fontWeight ?? 400} ${fontSize}px ${element.descriptor.style.fontFamily ?? "Aevia Sans, Inter, sans-serif"}`;
		const advance = Math.max(0.008, fontSize / 1200);
		const lineHeight = layout ? fontSize * 1.5 / layout.referenceWidth * layout.aspectRatio : advance * 1.5;
		const paddingX = layout ? fontSize * (element.descriptor.elementKind === "sticky" ? 0.85 : 0.4) / layout.referenceWidth : advance * (element.descriptor.elementKind === "sticky" ? 0.85 : 0.4);
		const paddingY = layout ? paddingX * layout.aspectRatio : paddingX;
		const widthOf = (character: TextCharacterState) => layout ? (layout.version === 1 ? this.measureText?.(character.grapheme, font) ?? fontSize : fontSize) / layout.referenceWidth : advance;
		const lines: TextCharacterState[][] = [[]];
		let currentWidth = 0;
		for (const character of characters) {
			if (character.grapheme === "\n") {
				lines.push([]);
				currentWidth = 0;
				continue;
			}
			let line = lines[lines.length - 1]!;
			const width = widthOf(character);
			if (line.length && currentWidth + width > Math.max(0, box.width - paddingX * 2)) {
				line = [];
				lines.push(line);
				currentWidth = 0;
			}
			line.push(character);
			currentWidth += width;
		}
		lines.forEach((line, lineIndex) => {
			const lineWidth = line.reduce((width, character) => width + widthOf(character), 0);
			let x = box.minX + paddingX;
			if (element.descriptor.style.textAlign === "center") x = box.minX + (box.width - lineWidth) / 2;
			if (element.descriptor.style.textAlign === "right") x = box.maxX - paddingX - lineWidth;
			const y = box.minY + paddingY + lineIndex * lineHeight + (layout ? lineHeight / 6 : 0);
			for (const character of line) {
				const width = widthOf(character);
				const bounds = { minX: x, minY: y, maxX: x + width, maxY: y + lineHeight, width, height: lineHeight };
				const atom: Omit<GlyphAtom, "ref"> = {
					atomId: `${element.id}:glyph:${character.charId}`, elementId: element.id, elementRevision: element.revision, pageId: element.pageId,
					order: character.order, recipeId: "glyph", primitive: "glyph", toolId: element.descriptor.toolId, style: element.descriptor.style,
					bounds, grapheme: character.grapheme, x, y, maxWidth: width * 1.5, referenceWidth: layout?.referenceWidth,
				};
				this.storeAtom(element, atom);
				x += width;
			}
		});
		this.maybeCompactIndexes();
	}

	private orderedCharacters(characters: Map<string, TextCharacterState>) {
		const children = new Map<string | null, TextCharacterState[]>();
		for (const character of characters.values()) {
			const bucket = children.get(character.afterId) ?? [];
			bucket.push(character);
			children.set(character.afterId, bucket);
		}
		for (const bucket of children.values()) bucket.sort((left, right) => compareRenderOrder(left.order, right.order));
		const ordered: TextCharacterState[] = [];
		const stack = [...(children.get(null) ?? [])].reverse();
		while (stack.length > 0) {
			const character = stack.pop()!;
			ordered.push(character);
			const nested = children.get(character.charId) ?? [];
			for (let index = nested.length - 1; index >= 0; index -= 1) stack.push(nested[index]!);
		}
		return ordered;
	}

	private shouldCompactIndexes() {
		if (this.bulkLoading || this.deferCompaction || this.staleAtomCount <= 4096) return false;
		const currentAtoms = this.atoms.length - this.staleAtomCount;
		return this.atoms.length > currentAtoms * 1.25;
	}

	private maybeCompactIndexes() {
		if (this.shouldCompactIndexes()) this.compactIndexes();
	}

	private applyElementMatrix(elementId: string, delta: AffineMatrix) {
		const element = this.elements.get(elementId);
		if (!element || delta.some((value) => !Number.isFinite(value))) return;
		this.onPrefixMayInvalidate({ ...element.createOrder, subIndex: -1 });
		this.elementBoundsCache.delete(elementId);
		element.matrix = multiplyMatrices(delta, element.matrix);
		element.isIdentityMatrix = isIdentityMatrix(element.matrix);
		this.maxStrokeWidth = Math.max(this.maxStrokeWidth, element.descriptor.style.size * matrixScale(element.matrix));
		this.spatial.reindexElement(elementId, (ref) => element.isIdentityMatrix ? this.atoms[ref]!.bounds : transformBounds(element.matrix, this.atoms[ref]!.bounds));
	}

	private applyElementStyle(elementId: string, style: Partial<SceneElementStyle>, textBox?: AabbBox) {
		this.elementBoundsCache.delete(elementId);
		const element = this.elements.get(elementId);
		if (!element) return;
		this.onPrefixMayInvalidate({ ...element.createOrder, subIndex: -1 });
		element.descriptor = {
			...element.descriptor,
			box: textBox && (element.descriptor.elementKind === "text" || element.descriptor.elementKind === "sticky") ? { ...textBox } : element.descriptor.box,
			style: { ...element.descriptor.style, ...style },
		};
		this.maxStrokeWidth = Math.max(this.maxStrokeWidth, element.descriptor.style.size * matrixScale(element.matrix));
		if (element.descriptor.elementKind === "text" || element.descriptor.elementKind === "sticky") {
			this.rebuildTextAtoms(element);
			return;
		}
		for (const ref of element.atomRefs) {
			const atom = this.atoms[ref];
			if (atom?.elementRevision === element.revision) atom.style = element.descriptor.style;
		}
	}

	private applyEraseTarget(target: EraseTarget) {
		const element = this.elements.get(target.elementId);
		if (!element) return;
		if (target.eraseWhole) {
			if (!element.deleted) {
				if (this.isElementBaseVisible(element)) this.visibleAtomCount -= element.atomRefs.length;
				element.deleted = true;
				this.onPrefixMayInvalidate({ ...element.createOrder, subIndex: -1 });
			}
			return;
		}
		if (target.mask) {
			element.eraseMasks.push(target.mask);
			this.onPrefixMayInvalidate({ ...element.createOrder, subIndex: -1 });
			return;
		}
		if (!target.atomId || !target.intervals) return;
		const current = element.erasedIntervals.get(target.atomId) ?? [];
		element.erasedIntervals.set(target.atomId, mergeQuantizedIntervals([...current, ...target.intervals]));
		this.onPrefixMayInvalidate({ ...element.createOrder, subIndex: -1 });
	}

	private applyPageClear(pageId: number, before: RenderOrderKey) {
		const current = this.pageClearBefore.get(pageId);
		if (current && compareRenderOrder(current, before) >= 0) return;
		this.onPrefixMayInvalidate(undefined, true);
		for (const element of this.elements.values()) {
			if (element.pageId !== pageId || element.deleted) continue;
			const wasVisible = !current || compareRenderOrder(element.createOrder, current) > 0;
			const isVisible = compareRenderOrder(element.createOrder, before) > 0;
			if (wasVisible && !isVisible) this.visibleAtomCount -= element.atomRefs.length;
		}
		this.pageClearBefore.set(pageId, before);
	}

	private *rebuildV2ElementsSteps(): Generator<void> {
		this.onPrefixMayInvalidate(undefined, true);
		this.elementCheckpoints.clear();
		this.elementBoundsCache.clear();
		let work = 0;
		const wasBulkLoading = this.bulkLoading;
		this.bulkLoading = true;
		this.pendingAppends.clear();
		this.pendingTextDeletes.clear();
		this.pendingTextOperations.clear();
		this.hydratedThrough.clear();
		for (const [elementId] of this.elements) {
			if (++work % 128 === 0) yield;
			if (!this.legacyElementIds.has(elementId)) {
				this.staleAtomCount += this.elements.get(elementId)!.atomRefs.length;
				this.elements.delete(elementId);
				this.compilerStates.delete(elementId);
				continue;
			}
			const element = this.elements.get(elementId)!;
			element.matrix = cloneMatrix(IDENTITY_MATRIX);
			element.isIdentityMatrix = true;
			element.deleted = this.legacyDeleted.get(elementId) ?? false;
			element.erasedIntervals.clear();
			element.eraseMasks = [];
		}
		this.historyEnabled.clear();
		this.pageClearBefore.clear();
		for (const [groupId, operation] of this.latestHistoryToggle) {
			this.historyEnabled.set(groupId, operation.payload.enabled);
			if (++work % 128 === 0) yield;
		}
		for (const operation of this.operations) {
			if (operation.kind !== "history.toggle") yield* this.applyOperationIncremental(operation);
			if (++work % 128 === 0) yield;
		}
		for (const id of this.quarantinedMissingElements) if (!this.pendingTextOperations.has(id) && !this.pendingAppends.has(id)) this.quarantinedMissingElements.delete(id);
		this.bulkLoading = wasBulkLoading;
		yield* this.compactIndexesSteps();
	}

	private rebuildLegacyElement(command: Command) {
		this.onPrefixMayInvalidate(undefined, true);
		this.elementBoundsCache.delete(command.id);
		const previous = this.elements.get(command.id);
		if (previous) {
			this.staleAtomCount += previous.atomRefs.length;
			previous.revision += 1;
		}
		this.elements.delete(command.id);
		this.compilerStates.delete(command.id);
		const points = command.points ?? [];
		if (points.length === 0) return;
		const element = this.createElement(command.id, command.pageId, commandDescriptor(command), pointOrder(command.id, points[0]!, 0));
		this.legacyElementIds.add(command.id);
		this.legacyDeleted.set(command.id, command.isDeleted);
		element.deleted = command.isDeleted;
		points.forEach((point, sourceIndex) => this.appendPoint(element, point, sourceIndex, pointOrder(command.id, point, sourceIndex)));
		this.finishElement(command.id);
	}

	private compactIndexes() {
		const steps = this.compactIndexesSteps();
		while (!steps.next().done) { /* synchronous caller */ }
	}

	private *compactIndexesSteps(): Generator<void> {
		this.onPrefixMayInvalidate(undefined, true);
		let work = 0;
		const activeAtoms: RenderAtom[] = [];
		for (const element of this.elements.values()) {
			const nextRefs: number[] = [];
			for (const oldRef of element.atomRefs) {
				const atom = this.atoms[oldRef];
				if (!atom || atom.elementRevision !== element.revision) continue;
				const ref = activeAtoms.length;
				activeAtoms.push({ ...atom, ref });
				nextRefs.push(ref);
				if (++work % 128 === 0) yield;
			}
			element.atomRefs = nextRefs;
		}
		this.atoms.length = 0;
		for (const atom of activeAtoms) {
			this.atoms.push(atom);
			if (++work % 128 === 0) yield;
		}
		this.staleAtomCount = 0;
		this.order.clear();
		this.spatial.clear();
		this.visibleAtomCount = 0;
		for (const atom of this.atoms) {
			const element = this.elements.get(atom.elementId)!;
			this.order.insert(atom.ref);
			this.spatial.addAtom(atom.elementId, atom.ref, element.isIdentityMatrix ? atom.bounds : transformBounds(element.matrix, atom.bounds));
			if (this.isElementBaseVisible(element)) this.visibleAtomCount += 1;
			if (++work % 128 === 0) yield;
		}
	}

	private isElementBaseVisible(element: SceneElementState) {
		if (element.pageId !== this.pageId || element.deleted) return false;
		const clearBefore = this.pageClearBefore.get(element.pageId);
		return !clearBefore || compareRenderOrder(element.createOrder, clearBefore) > 0;
	}

	private isOperationEnabled(operation: SceneOperationEnvelopeV2) {
		return this.historyEnabled.get(operation.historyGroupId) !== false;
	}

	protected isAtomVisible(atom: RenderAtom, element: SceneElementState | undefined, excluded: ReadonlySet<string>) {
		if (!element || element.pageId !== this.pageId || element.deleted || excluded.has(element.id) || atom.elementRevision !== element.revision) return false;
		const clearBefore = this.pageClearBefore.get(element.pageId);
		if (clearBefore && compareRenderOrder(element.createOrder, clearBefore) <= 0) return false;
		if (atom.primitive === "dot" && (atom.toolId === "pencil" || atom.toolId === "highlighter")) {
			if (element.points.length > 1 || !this.compilerStates.get(element.id)?.finished) return false;
		}
		return true;
	}

	private pixelRectToNormalized(rect: AabbBox, width: number, height: number) {
		const padding = DIRTY_PADDING + this.maxStrokeWidth * 2;
		const minX = Math.max(0, (rect.minX - padding) / Math.max(1, width));
		const minY = Math.max(0, (rect.minY - padding) / Math.max(1, height));
		const maxX = Math.min(1, (rect.maxX + padding) / Math.max(1, width));
		const maxY = Math.min(1, (rect.maxY + padding) / Math.max(1, height));
		return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
	}

	private eraserTouchesAtom(
		atom: RenderAtom,
		element: SceneElementState,
		eraser: Point[],
		eraserSize: number,
		width: number,
		height: number
	) {
		const radius = Math.max(0.5, eraserSize / 2);
		const pixelPoints = eraser.map((point) => ({ x: point.x * width, y: point.y * height }));
		for (let index = 0; index < pixelPoints.length; index += 1) {
			const from = pixelPoints[Math.max(0, index - 1)]!;
			const to = pixelPoints[index]!;
			const distance = Math.hypot(to.x - from.x, to.y - from.y);
			const steps = Math.max(1, Math.ceil(distance / Math.max(1, radius * 0.6)));
			for (let step = 0; step <= steps; step += 1) {
				const ratio = step / steps;
				const x = from.x + (to.x - from.x) * ratio;
				const y = from.y + (to.y - from.y) * ratio;
				if (this.hitAtom(atom, element, x, y, width, height, radius)) return true;
			}
		}
		return false;
	}

	private hitAtom(
		atom: RenderAtom,
		element: SceneElementState,
		x: number,
		y: number,
		width: number,
		height: number,
		tolerance = 6
	) {
		const inverse = invertMatrix(element.matrix);
		if (!inverse) return false;
		const local = transformPoint(inverse, x / width, y / height);
		if (atom.primitive === "dot") {
			const erased = element.erasedIntervals.get(atom.atomId);
			if (erased?.some((interval) => interval.start <= 0 && interval.end >= 0xffff)) return false;
			return Math.hypot((local.x - atom.x) * width, (local.y - atom.y) * height) <= atom.width / 2 + tolerance;
		}
		if (atom.primitive === "quadratic") {
			let traversed = atom.dashOffset * Math.max(width, height);
			let previous = { x: atom.fromX * width, y: atom.fromY * height };
			const erased = mergeQuantizedIntervals(element.erasedIntervals.get(atom.atomId) ?? []);
			for (let step = 0; step <= 16; step += 1) {
				const t = step / 16;
				const inverseT = 1 - t;
				const qx = inverseT * inverseT * atom.fromX + 2 * inverseT * t * atom.viaX + t * t * atom.toX;
				const qy = inverseT * inverseT * atom.fromY + 2 * inverseT * t * atom.viaY + t * t * atom.toY;
				const current = { x: qx * width, y: qy * height };
				if (step > 0) traversed += Math.hypot(current.x - previous.x, current.y - previous.y);
				previous = current;
				const quantized = Math.round(t * 0xffff);
				if (erased.some((interval) => quantized >= interval.start && quantized <= interval.end)) continue;
				if (!isDashPainted(atom.style.strokePattern, atom.width, traversed)) continue;
				if (Math.hypot((local.x - qx) * width, (local.y - qy) * height) <= atom.width / 2 + tolerance) return true;
			}
			return false;
		}
		if (atom.primitive === "shape") {
			const localPixel = { x: local.x * width, y: local.y * height };
			const scale = Math.max(1e-6, matrixScale(element.matrix));
			const shapeTolerance = atom.style.size / 2 + tolerance / scale;
			if (atom.shapeKind === "line" || atom.shapeKind === "arrow") {
				const from = atom.shapeStart ?? { x: atom.box.minX, y: atom.box.minY };
				const to = atom.shapeEnd ?? { x: atom.box.maxX, y: atom.box.maxY };
				const fromPixel = { x: from.x * width, y: from.y * height };
				const toPixel = { x: to.x * width, y: to.y * height };
				if (distanceToSegment(localPixel, fromPixel, toPixel) > shapeTolerance) return false;
				const dx = toPixel.x - fromPixel.x;
				const dy = toPixel.y - fromPixel.y;
				const lengthSquared = dx * dx + dy * dy;
				const parameter = lengthSquared === 0
					? 0
					: Math.max(0, Math.min(1, ((localPixel.x - fromPixel.x) * dx + (localPixel.y - fromPixel.y) * dy) / lengthSquared));
				return isDashPainted(atom.style.strokePattern, atom.style.size, Math.sqrt(lengthSquared) * parameter);
			}
			if (atom.shapeKind === "ellipse") {
			const rx = Math.max(1e-9, atom.box.width / 2);
			const ry = Math.max(1e-9, atom.box.height / 2);
			const cx = atom.box.minX + rx;
			const cy = atom.box.minY + ry;
			const normalizedRadius = Math.sqrt(((local.x - cx) / rx) ** 2 + ((local.y - cy) / ry) ** 2);
			if (atom.style.fillColor) return normalizedRadius <= 1;
			return Math.abs(normalizedRadius - 1) * Math.min(rx * width, ry * height) <= shapeTolerance;
			}
			const inside = pointInBox(local, atom.box);
			const edgeDistance = Math.min(
				Math.abs(local.x - atom.box.minX) * width,
				Math.abs(local.x - atom.box.maxX) * width,
				Math.abs(local.y - atom.box.minY) * height,
				Math.abs(local.y - atom.box.maxY) * height
			);
			if (inside) return atom.style.fillColor ? true : edgeDistance <= shapeTolerance;
			return local.x >= atom.box.minX - shapeTolerance / width &&
				local.x <= atom.box.maxX + shapeTolerance / width &&
				local.y >= atom.box.minY - shapeTolerance / height &&
				local.y <= atom.box.maxY + shapeTolerance / height &&
				edgeDistance <= shapeTolerance;
		}
		return local.x >= atom.bounds.minX - tolerance / width &&
			local.x <= atom.bounds.maxX + tolerance / width &&
			local.y >= atom.bounds.minY - tolerance / height &&
			local.y <= atom.bounds.maxY + tolerance / height;
	}

	private atomIntersectsBox(atom: RenderAtom, element: SceneElementState, box: AabbBox, width: number, height: number) {
		const matrix = element.matrix;
		if (atom.primitive === "dot") {
			const center = transformPoint(matrix, atom.x, atom.y);
			const paddingX = (atom.width * matrixScale(matrix)) / Math.max(1, width) / 2;
			const paddingY = (atom.width * matrixScale(matrix)) / Math.max(1, height) / 2;
			return pointInBox(center, {
				minX: box.minX - paddingX, minY: box.minY - paddingY,
				maxX: box.maxX + paddingX, maxY: box.maxY + paddingY,
				width: box.width + paddingX * 2, height: box.height + paddingY * 2,
			});
		}
		if (atom.primitive === "quadratic") {
			let previous = transformPoint(matrix, atom.fromX, atom.fromY);
			for (let step = 1; step <= 20; step += 1) {
				const t = step / 20;
				const inverse = 1 - t;
				const current = transformPoint(
					matrix,
					inverse * inverse * atom.fromX + 2 * inverse * t * atom.viaX + t * t * atom.toX,
					inverse * inverse * atom.fromY + 2 * inverse * t * atom.viaY + t * t * atom.toY
				);
				if (segmentIntersectsBox(previous, current, box)) return true;
				previous = current;
			}
			return false;
		}
		if (atom.primitive === "shape" && (atom.shapeKind === "line" || atom.shapeKind === "arrow")) {
			const from = atom.shapeStart ?? { x: atom.box.minX, y: atom.box.minY };
			const to = atom.shapeEnd ?? { x: atom.box.maxX, y: atom.box.maxY };
			return segmentIntersectsBox(transformPoint(matrix, from.x, from.y), transformPoint(matrix, to.x, to.y), box);
		}
		if (atom.primitive === "shape" && atom.shapeKind === "ellipse") {
			const points = Array.from({ length: 24 }, (_, index) => {
				const angle = (index / 24) * Math.PI * 2;
				return transformPoint(
					matrix,
					atom.box.minX + atom.box.width / 2 + Math.cos(angle) * atom.box.width / 2,
					atom.box.minY + atom.box.height / 2 + Math.sin(angle) * atom.box.height / 2
				);
			});
			if (atom.style.fillColor) return polygonIntersectsBox(points, box);
			return points.some((point, index) => segmentIntersectsBox(point, points[(index + 1) % points.length]!, box));
		}
		if (atom.primitive === "shape" && !atom.style.fillColor) {
			const bounds = atom.box;
			const corners = [
				transformPoint(matrix, bounds.minX, bounds.minY),
				transformPoint(matrix, bounds.maxX, bounds.minY),
				transformPoint(matrix, bounds.maxX, bounds.maxY),
				transformPoint(matrix, bounds.minX, bounds.maxY),
			];
			return corners.some((point, index) => segmentIntersectsBox(point, corners[(index + 1) % corners.length]!, box));
		}
		const bounds = "box" in atom ? atom.box : atom.bounds;
		return polygonIntersectsBox([
			transformPoint(matrix, bounds.minX, bounds.minY),
			transformPoint(matrix, bounds.maxX, bounds.minY),
			transformPoint(matrix, bounds.maxX, bounds.maxY),
			transformPoint(matrix, bounds.minX, bounds.maxY),
		], box);
	}

}
