// File role: applies local command actions and coordinates local history with transport updates.
import { v4 as uuidv4 } from "uuid";
import type { Ref } from "vue";
import { useLamportStore } from "../store/lamportStore";
import { SCENE_SCHEMA_VERSION, type Command, type EditorTool } from "@collaborative-whiteboard/shared";

export interface CommandActionResult {
	ok: boolean;
	error?: string;
	command?: Command;
	notice?: string;
}

interface LocalCommandServiceOptions {
	commands: Ref<Command[]>;
	currentCommandIndex: Ref<number>;
	userId: Ref<string>;
	roomId: Ref<string>;
	currentPageId: Ref<number>;
	username: Ref<string>;
	currentTool: Ref<EditorTool>;
	isHistoryReady?: () => boolean;
	commandMap: Map<string, Command>;
	getCommandCount: () => number;
	insertCommand: (cmd: Command) => void;
	renderCanvas: () => void;
	requestDirtyRender?: (rect: {
		minX: number;
		minY: number;
		maxX: number;
		maxY: number;
		width: number;
		height: number;
		candidateCommandIds?: string[];
	}) => void;
	syncCommandState?: (command: Command) => void;
	batchSceneUpdates?: (apply: () => void) => void;
	isOffscreenMainCanvas?: () => boolean;
	requestSceneRefresh?: () => void;
	syncWorkerScene?: (commands: Command[], pageId: number, transformingCmdIds?: string[]) => void;
	setTool: (tool: EditorTool) => void;
	send: (type: string, data: unknown) => boolean;
}

export const createLocalCommandService = (options: LocalCommandServiceOptions) => {
	const sendFailedMessage = "连接已断开，操作未发送。";
	const pushBatch = (partials: Partial<Command>[]): CommandActionResult => {
		if (partials.length < 1 || partials.length > 8 || partials.some(command => command.type !== "scene-op" || !command.sceneOperation)) return { ok: false, error: "无效的操作批次。" };
		const commands = partials.map(partial => ({ points: [], tool: "pen", color: "#000000", size: 3, timestamp: Date.now(), isDeleted: false,
			userId: options.userId.value, roomId: options.roomId.value, pageId: options.currentPageId.value, ...partial }) as Command);
		const batchId = uuidv4();
		if (!options.send("scene-batch", { batchId, commands })) return { ok: false, error: sendFailedMessage };
		const apply = () => { for (const command of commands) { options.insertCommand(command); options.syncCommandState?.(command); } };
		if (options.batchSceneUpdates) options.batchSceneUpdates(apply); else apply();
		options.currentCommandIndex.value = options.getCommandCount() - 1;
		if (!options.isOffscreenMainCanvas?.()) options.renderCanvas();
		return { ok: true, command: commands[0] };
	};

	const pushCommand = (cmdPartial: Partial<Command>): CommandActionResult => {
		if (cmdPartial.type !== "scene-op" || !cmdPartial.sceneOperation) {
			return { ok: false, error: "新写入只允许使用 SceneOperation V2。" };
		}

		try {
			const command = {
					id: uuidv4(),
					type: cmdPartial.type || "path",
					tool: cmdPartial.tool || "pen",
					color: cmdPartial.color || "#000000",
					size: cmdPartial.size || 3,
					points: cmdPartial.points || [],
					timestamp: Date.now(),
					userId: options.userId.value,
					roomId: options.roomId.value,
					pageId: options.currentPageId.value,
					isDeleted: false,
					...cmdPartial,
			} as Command;

			const sent = options.send("push-cmd", {
				id: command.id,
				cmd: command,
				username: Array.isArray(options.username.value)
					? options.username.value[0]
					: options.username.value,
			});
			if (!sent) return { ok: false, error: sendFailedMessage };
			if (!options.commandMap.has(command.id)) {
				options.insertCommand(command);
			}
			options.currentCommandIndex.value = options.getCommandCount() - 1;
			options.syncCommandState?.(command);
			if (!options.isOffscreenMainCanvas?.()) {
				options.renderCanvas();
			}
			return { ok: true, command };
		} catch (error: unknown) {
			return {
				ok: false,
				error: error instanceof Error ? error.message : "Failed to create command",
			};
		}
	};

	const undo = (): CommandActionResult => {
		if (options.isHistoryReady && !options.isHistoryReady()) return { ok: false, error: "页面历史仍在加载，请稍后再撤回。" };
		const sceneResult = toggleSceneHistory(false);
		if (sceneResult) return sceneResult;
		for (let index = options.commands.value.length - 1; index >= 0; index -= 1) {
			const command = options.commands.value[index];
			if (!command) continue;
			if (
				command.userId === options.userId.value &&
				command.pageId === options.currentPageId.value &&
				!command.isDeleted &&
				command.type === "path"
			) {
				const opId = uuidv4();
				const lamport = useLamportStore().getNextLamport();
				const roomId = Array.isArray(options.roomId.value) ? options.roomId.value[0] ?? "" : options.roomId.value;
				return pushCommand({
					id: opId,
					type: "scene-op",
					userId: options.userId.value,
					roomId,
					pageId: command.pageId,
					lamport,
					timestamp: Date.now(),
					isDeleted: false,
					box: { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 },
					schemaVersion: SCENE_SCHEMA_VERSION,
					sceneOperation: {
						schemaVersion: SCENE_SCHEMA_VERSION,
						opId,
						elementId: command.id,
						actorId: options.userId.value,
						roomId,
						pageId: command.pageId,
						lamport,
						historyGroupId: `legacy-undo:${opId}`,
						kind: "element.delete",
						payload: { elementIds: [command.id] },
					},
				});
			}
		}

		return { ok: false };
	};

	const redo = (): CommandActionResult => {
		if (options.isHistoryReady && !options.isHistoryReady()) return { ok: false, error: "页面历史仍在加载，请稍后再重做。" };
		const historyState = new Map<string, boolean>();
		for (const command of options.commands.value) {
			const operation = command.sceneOperation;
			if (operation?.kind === "history.toggle") historyState.set(operation.payload.targetHistoryGroupId, operation.payload.enabled);
		}
		const legacyInverse = [...options.commands.value].reverse().find((command) => {
			const operation = command.sceneOperation;
			return Boolean(
				operation?.kind === "element.delete" &&
				operation.actorId === options.userId.value &&
				operation.pageId === options.currentPageId.value &&
				operation.historyGroupId.startsWith("legacy-undo:") &&
				(historyState.get(operation.historyGroupId) ?? true)
			);
		});
		if (legacyInverse?.sceneOperation) {
			return appendHistoryToggle(legacyInverse, legacyInverse.sceneOperation, false);
		}
		const sceneResult = toggleSceneHistory(true);
		if (sceneResult) return sceneResult;
		return { ok: false };
	};

	const appendHistoryToggle = (
		target: Command,
		targetOperation: NonNullable<Command["sceneOperation"]>,
		enabled: boolean
	): CommandActionResult => {
		const opId = uuidv4();
		const lamport = useLamportStore().getNextLamport();
		const roomId = Array.isArray(options.roomId.value)
			? options.roomId.value[0] ?? ""
			: options.roomId.value;
		const result = pushCommand({
			id: opId,
			type: "scene-op",
			userId: options.userId.value,
			roomId,
			pageId: targetOperation.pageId,
			lamport,
			timestamp: Date.now(),
			isDeleted: false,
			box: { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 },
			schemaVersion: SCENE_SCHEMA_VERSION,
			sceneOperation: {
				schemaVersion: SCENE_SCHEMA_VERSION,
				opId,
				elementId: targetOperation.elementId,
				actorId: options.userId.value,
				roomId,
				pageId: targetOperation.pageId,
				lamport,
				historyGroupId: opId,
				kind: "history.toggle",
				payload: {
					targetHistoryGroupId: targetOperation.historyGroupId,
					enabled,
				},
			},
		});
		if (result.ok && targetOperation.kind === "page.clear" && !enabled) {
			options.syncWorkerScene?.(options.commands.value, targetOperation.pageId, []);
			if (options.isOffscreenMainCanvas?.()) options.requestSceneRefresh?.();
			else options.renderCanvas();
		}
		return result.ok ? { ...result, command: target } : result;
	};

	const toggleSceneHistory = (enabled: boolean): CommandActionResult | null => {
		const historyState = new Map<string, boolean>();
		const groups = new Map<string, Command>();
		const redoGroups: string[] = [];
		for (const command of options.commands.value) {
			const operation = command.sceneOperation;
			if (!operation || operation.pageId !== options.currentPageId.value) continue;
			if (operation.kind === "history.toggle") {
				historyState.set(operation.payload.targetHistoryGroupId, operation.payload.enabled);
				if (operation.actorId !== options.userId.value) continue;
				const target = operation.payload.targetHistoryGroupId;
				const index = redoGroups.indexOf(target);
				if (index !== -1) redoGroups.splice(index, 1);
				if (!operation.payload.enabled && groups.has(target)) redoGroups.push(target);
			} else if (operation.actorId === options.userId.value && !groups.has(operation.historyGroupId)) {
				groups.set(operation.historyGroupId, command);
				historyState.set(operation.historyGroupId, true);
				redoGroups.length = 0;
			}
		}
		const eligibleRedo = redoGroups.filter((group) => historyState.get(group) === false);
		const target = enabled
			? groups.get(eligibleRedo[eligibleRedo.length - 1] ?? "")
			: [...groups.entries()].reverse().find(([group]) => historyState.get(group) !== false)?.[1];
		const targetOperation = target?.sceneOperation;
		if (!target || !targetOperation) return null;

		return appendHistoryToggle(target, targetOperation, enabled);
	};

	const clearCanvas = (): CommandActionResult => {
		const opId = uuidv4();
		const lamport = useLamportStore().getNextLamport();
		const normalizedRoomId = Array.isArray(options.roomId.value)
			? (options.roomId.value[0] ?? "")
			: options.roomId.value;
		const clearCommand: Command = {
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
				elementId: `page:${options.currentPageId.value}`,
				actorId: options.userId.value,
				roomId: normalizedRoomId,
				pageId: options.currentPageId.value,
				lamport,
				historyGroupId: opId,
				kind: "page.clear",
				payload: { before: { lamport, opId, sourceIndex: 0, subIndex: 0 } },
			},
		};

		const userName = Array.isArray(options.username.value)
			? options.username.value[0]
			: options.username.value;

		const sent = options.send("push-cmd", {
			id: clearCommand.id,
			cmd: clearCommand,
			username: userName,
		});
		if (!sent) return { ok: false, error: sendFailedMessage };

		options.insertCommand(clearCommand);
		options.currentCommandIndex.value = options.commands.value.length - 1;

		options.syncCommandState?.(clearCommand);
		if (!options.isOffscreenMainCanvas?.()) options.renderCanvas();
		options.currentCommandIndex.value =
			options.commands.value.length === 0 ? 0 : options.commands.value.length - 1;

		return {
			ok: true,
			command: clearCommand,
			notice: `${userName} 在页面 ${clearCommand.pageId + 1} 执行了清屏操作`,
		};
	};

	return {
		pushCommand,
		pushBatch,
		undo,
		redo,
		clearCanvas,
	};
};
