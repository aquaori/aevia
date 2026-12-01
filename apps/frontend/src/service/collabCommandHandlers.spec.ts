import { createPinia, setActivePinia } from "pinia";
import { ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Command, EditorTool, Point, RemoteCursor } from "@collaborative-whiteboard/shared";
import type { CollabIncomingMessage } from "./collabDispatcherTypes";

const toastMock = vi.hoisted(() => ({
	info: vi.fn(),
	success: vi.fn(),
	error: vi.fn(),
}));

vi.mock("vue-sonner", () => ({ toast: toastMock }));

import { createCollabCommandHandlers } from "./collabCommandHandlers";
import { useLamportStore } from "../store/lamportStore";
import { useCommandStore } from "../store/commandStore";

const message = (type: string, data: Record<string, unknown> = {}, pushType?: string) =>
	({ type, data, pushType } as unknown as CollabIncomingMessage);

const createIncomingCommand = (overrides: Partial<Command> = {}) =>
	({
		id: "cmd-1",
		type: "path",
		tool: "pen",
		color: "#000000",
		size: 4,
		points: [],
		timestamp: 1,
		userId: "u2",
		roomId: "r1",
		pageId: 0,
		isDeleted: false,
		lamport: 1,
		box: { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 },
		...overrides,
	}) as Command;

const createFixture = () => {
	const userId = ref("u1");
	const currentPageId = ref(0);
	const loadedPageIds = ref<number[]>([0]);
	const commands = ref<Command[]>([]);
	const currentCommandIndex = ref(-1);
	const getActivePageChangeRequestId = vi.fn<() => number | null>(() => null);
	const getActivePageChangeTargetId = vi.fn<() => number | null>(() => null);

	const options = {
		userId,
		roomId: ref("r1"),
		username: ref("alice"),
		roomName: ref("Room"),
		onlineCount: ref(1),
		totalPages: ref(2),
		loadedPageIds,
		currentPageId,
		currentTool: ref<EditorTool>("pen"),
		commands,
		currentCommandIndex,
		pendingUpdates: ref<Map<string, Point[]>>(new Map()),
		commandMap: new Map<string, Command>(),
		memberList: ref<[string, string][]>([]),
		remoteCursors: ref<Map<string, RemoteCursor>>(new Map()),
		remoteSelectionRects: ref<Map<string, { x: number; y: number; w: number; h: number }>>(new Map()),
		renderCanvas: vi.fn(),
		requestDirtyRender: vi.fn(),
		requestSceneRefresh: vi.fn(),
		syncCommandState: vi.fn(),
		removeCommandState: vi.fn(),
		renderIncrementalCommand: vi.fn(),
		renderSinglePointCommand: vi.fn(),
		finishIncrementalCommand: vi.fn(),
		isOffscreenMainCanvas: vi.fn(() => false),
		beginInitRenderStream: vi.fn(),
		appendInitRenderChunk: vi.fn(),
		appendInitRenderBinaryChunk: vi.fn(),
		finishInitRenderStream: vi.fn(),
		setInitSceneOperations: vi.fn(),
		syncWorkerScene: vi.fn(),
		renderSceneFromFlatPoints: vi.fn(),
		goToPage: vi.fn(),
		applyRemotePageChange: vi.fn(),
		getActivePageChangeRequestId,
		getActivePageChangeTargetId,
		clearActivePageChangeRequest: vi.fn(),
		setTool: vi.fn(),
		insertCommand: vi.fn(),
		removeCommand: vi.fn(() => null),
		replaceLoadedPageWindow: vi.fn(),
		applyLoadedPageDelta: vi.fn(),
		clearClearedCommands: vi.fn(() => false),
		requestCurrentPageResync: vi.fn(() => true),
		cancelRejectedLocalCommand: vi.fn(),
		cancelRejectedOperation: vi.fn(),
		notifyRemoteTextPatch: vi.fn(),
		onInitConnectionState: vi.fn(),
		onLegacyPageChangeCommitted: vi.fn(),
		onInitStreamInvalid: vi.fn(),
		emitHook: vi.fn(),
	};

	const handlers = createCollabCommandHandlers(options);

	return {
		handlers,
		options,
		userId,
		currentPageId,
		loadedPageIds,
		commands,
		getActivePageChangeRequestId,
		getActivePageChangeTargetId,
	};
};

const startInitStream = (fixture: ReturnType<typeof createFixture>, renderChunks = 1) => {
	fixture.handlers.handleInitMeta(
		message("init-meta", {
			pageId: 0,
			loadedPageIds: [0],
			totalPage: 1,
			maxLamport: 5,
			snapshotVersion: 1,
			chunkSummary: { totalRenderChunks: renderChunks, totalCommandChunks: 1 },
		})
	);
};

const finishInitRenderStream = (fixture: ReturnType<typeof createFixture>, lamportEnd = 6) => {
	fixture.handlers.handleInitRenderChunkBinary({
		snapshotVersion: 1,
		chunkIndex: 0,
		isLastChunk: true,
		pointCount: 0,
		commands: [],
		lamportStart: 4,
		lamportEnd,
	});
	fixture.handlers.handleInitRenderDone(
		message("init-render-done", { snapshotVersion: 1, totalChunks: 1 })
	);
};

const finishInitCommandsStream = (fixture: ReturnType<typeof createFixture>) => {
	fixture.handlers.handleInitCommandsMeta(
		message("init-commands-meta", { snapshotVersion: 1, loadedPageIds: [0], totalChunks: 1 })
	);
	fixture.handlers.handleInitCommandsChunk(
		message("init-commands-chunk", {
			snapshotVersion: 1,
			chunkIndex: 0,
			isLastChunk: true,
			commands: [createIncomingCommand()],
		})
	);
	fixture.handlers.handleInitCommandsDone(
		message("init-commands-done", { snapshotVersion: 1, totalChunks: 1 })
	);
};

describe("collab command handlers", () => {
	beforeEach(() => {
		setActivePinia(createPinia());
		vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 1);
		vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => undefined);
		toastMock.info.mockReset();
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("confirms a legacy page snapshot only after its last chunk arrives", () => {
		const fixture = createFixture();
		fixture.getActivePageChangeRequestId.mockReturnValue(7);
		fixture.handlers.handlePageChangeMeta(message("page-change-meta", {
			requestId: 7, pageId: 1, loadedPageIds: [1], loadPageIds: [1], snapshotVersion: 2,
			chunkSummary: { totalChunks: 1 },
		}));
		fixture.handlers.handlePageChangeDone(message("page-change-done", { requestId: 7, snapshotVersion: 2 }));
		expect(fixture.options.onLegacyPageChangeCommitted).not.toHaveBeenCalled();
		fixture.handlers.handlePageChangeChunk(message("page-change-chunk", { requestId: 7, snapshotVersion: 2, chunkIndex: 0, commands: [] }));
		expect(fixture.options.onLegacyPageChangeCommitted).toHaveBeenCalledOnce();
		expect(fixture.options.finishInitRenderStream).toHaveBeenCalledBefore(fixture.options.onLegacyPageChangeCommitted);
	});

	it("advances the clock from a remote command when the envelope has no lamport", () => {
		const fixture = createFixture();
		fixture.handlers.handlePushCommand(message("push-cmd", { cmd: createIncomingCommand({ lamport: 42 }) }, "normal"));
		expect(useLamportStore().getNextLamport()).toBe(43);
	});

	it("notifies remote V2 clears using the member name, without duplicating local or repeated clears", () => {
		const fixture = createFixture();
		fixture.options.memberList.value = [["u2", "Bob"]];
		fixture.options.insertCommand.mockImplementation(command => { fixture.options.commandMap.set(command.id, command); });
		const clear = createIncomingCommand({ id: "v2-clear", type: "scene-op", pageId: 1, sceneOperation: {
			schemaVersion: 2, opId: "v2-clear", elementId: "page:1", actorId: "u2", roomId: "r1", pageId: 1, lamport: 2,
			historyGroupId: "v2-clear", kind: "page.clear", payload: { before: { lamport: 2, opId: "v2-clear", sourceIndex: 0, subIndex: 0 } },
		} });
		fixture.handlers.handlePushCommand(message("push-cmd", { cmd: clear }, "normal"));
		fixture.handlers.handlePushCommand(message("push-cmd", { cmd: clear }, "normal"));
		fixture.handlers.handlePushCommand(message("push-cmd", { cmd: { ...clear, id: "local-clear", userId: "u1" } }, "normal"));
		expect(toastMock.info).toHaveBeenCalledExactlyOnceWith("Bob 在页面 2 执行了清屏操作");
		expect(fixture.options.syncCommandState).toHaveBeenCalledWith(expect.objectContaining({ id: "v2-clear" }));
	});

	it("does not announce delta-replayed clears and resumes notices for live clears", () => {
		const fixture = createFixture();
		const clear = (id: string) => createIncomingCommand({ id, type: "scene-op", sceneOperation: {
			schemaVersion: 2, opId: id, elementId: "page:0", actorId: "u2", roomId: "r1", pageId: 0, lamport: 2,
			historyGroupId: id, kind: "page.clear", payload: { before: { lamport: 2, opId: id, sourceIndex: 0, subIndex: 0 } },
		} });
		fixture.handlers.handleDeltaReplayMeta(message("delta-replay-meta"));
		fixture.handlers.handlePushCommand(message("push-cmd", { cmd: clear("replayed") }, "normal"));
		expect(toastMock.info).not.toHaveBeenCalled();
		fixture.handlers.handleDeltaReplayComplete(message("delta-replay-complete"));
		fixture.handlers.handlePushCommand(message("push-cmd", { cmd: clear("live") }, "normal"));
		expect(toastMock.info).toHaveBeenCalledExactlyOnceWith("有用户 在页面 1 执行了清屏操作");
	});

	it("deduplicates clear notices independently of the loaded command window", () => {
		const fixture = createFixture();
		const store = useCommandStore();
		store.replaceLoadedPageWindow([0], []);
		fixture.options.commandMap = store.commandMap;
		fixture.options.insertCommand.mockImplementation(command => store.insertCommand(command));
		const clear = createIncomingCommand({ id: "off-page-clear", pageId: 2, type: "scene-op", sceneOperation: {
			schemaVersion: 2, opId: "off-page-clear", elementId: "page:2", actorId: "u2", roomId: "r1", pageId: 2, lamport: 2,
			historyGroupId: "off-page-clear", kind: "page.clear", payload: { before: { lamport: 2, opId: "off-page-clear", sourceIndex: 0, subIndex: 0 } },
		} });
		fixture.handlers.handlePushCommand(message("push-cmd", { cmd: clear }, "normal"));
		fixture.handlers.handlePushCommand(message("push-cmd", { cmd: clear }, "normal"));
		expect(store.commandMap.has(clear.id)).toBe(false);
		expect(toastMock.info).toHaveBeenCalledExactlyOnceWith("有用户 在页面 3 执行了清屏操作");
	});

	it("updates replayed page counts without a notice or navigation, then resumes live notices", () => {
		const fixture = createFixture();
		fixture.handlers.handleDeltaReplayMeta(message("delta-replay-meta"));
		fixture.handlers.handlePageAdd(message("cmd-page-add", { totalPages: 3, userId: "u1", username: "Alice" }));
		expect(fixture.options.totalPages.value).toBe(3);
		expect(toastMock.info).not.toHaveBeenCalled();
		expect(fixture.options.goToPage).not.toHaveBeenCalled();
		fixture.handlers.handleDeltaReplayComplete(message("delta-replay-complete"));
		fixture.handlers.handlePageAdd(message("cmd-page-add", { totalPages: 4, userId: "u1", username: "Alice" }));
		expect(toastMock.info).toHaveBeenCalledOnce();
		expect(fixture.options.goToPage).toHaveBeenCalledExactlyOnceWith(3);
	});

	it("notifies the editor when a remote history toggle changes text", () => {
		const fixture = createFixture();
		const common = { schemaVersion: 2 as const, roomId: "r1", pageId: 0, actorId: "u2", elementId: "text", lamport: 1 };
		fixture.commands.value = [createIncomingCommand({ id: "patch", type: "scene-op", sceneOperation: {
			...common, opId: "patch", kind: "text.patch", historyGroupId: "group", payload: { patches: [] },
		} })];
		const toggle = createIncomingCommand({ id: "toggle", type: "scene-op", sceneOperation: {
			...common, opId: "toggle", kind: "history.toggle", historyGroupId: "toggle", payload: { targetHistoryGroupId: "group", enabled: false },
		} });
		fixture.handlers.handlePushCommand(message("push-cmd", { cmd: toggle }, "normal"));
		expect(fixture.options.notifyRemoteTextPatch).toHaveBeenCalledExactlyOnceWith("text");
	});

	it("advances init-meta -> render chunks -> commands -> complete in order", () => {
		const fixture = createFixture();

		startInitStream(fixture);
		expect(fixture.options.onInitConnectionState).toHaveBeenCalledOnce();
		expect(fixture.options.applyRemotePageChange).toHaveBeenCalledWith(0, 1, {
			deferRender: true,
		});
		expect(fixture.options.beginInitRenderStream).toHaveBeenCalledWith(0);
		expect(useLamportStore().lamport).toBe(5);

		finishInitRenderStream(fixture);
		expect(fixture.options.finishInitRenderStream).toHaveBeenCalledOnce();
		expect(useLamportStore().lamport).toBe(6);

		finishInitCommandsStream(fixture);
		expect(fixture.options.renderCanvas).not.toHaveBeenCalled();
		expect(fixture.options.setInitSceneOperations).not.toHaveBeenCalled();
		fixture.handlers.handleInitComplete(message("init-complete", { snapshotVersion: 1 }));
		expect(fixture.options.replaceLoadedPageWindow).toHaveBeenCalledWith(
			[0],
			expect.arrayContaining([expect.objectContaining({ id: "cmd-1" })])
		);
		expect(fixture.options.setInitSceneOperations).toHaveBeenCalledOnce();
		expect(fixture.options.renderCanvas).toHaveBeenCalledOnce();

		fixture.handlers.handlePushCommand(
			message("push-cmd", { cmd: createIncomingCommand({ id: "cmd-after-init" }), lamport: 7 }, "normal")
		);
		expect(fixture.options.insertCommand).toHaveBeenCalledWith(
			expect.objectContaining({ id: "cmd-after-init" })
		);
		expect(fixture.options.emitHook).toHaveBeenCalledWith("command:applied", {
			command: expect.objectContaining({ id: "cmd-after-init" }),
			source: "remote",
		});
	});

	it("accepts the command chunk count after the render stream", () => {
		const fixture = createFixture();
		fixture.handlers.handleInitMeta(message("init-meta", {
			snapshotVersion: 1, pageId: 0, totalPage: 1, loadedPageIds: [0],
			chunkSummary: { totalRenderChunks: 0 },
		}));
		fixture.handlers.handleInitRenderDone(message("init-render-done", { snapshotVersion: 1, totalChunks: 0 }));
		fixture.handlers.handleInitCommandsMeta(message("init-commands-meta", { snapshotVersion: 1, loadedPageIds: [0], totalChunks: 0 }));
		fixture.handlers.handleInitCommandsDone(message("init-commands-done", { snapshotVersion: 1, totalChunks: 0 }));
		fixture.handlers.handleInitComplete(message("init-complete", { snapshotVersion: 1 }));
		expect(fixture.options.onInitStreamInvalid).not.toHaveBeenCalled();
		expect(fixture.options.replaceLoadedPageWindow).toHaveBeenLastCalledWith([0], []);
	});

	it("keeps an early init-complete pending and buffers live commands until chunks settle", () => {
		const fixture = createFixture();
		startInitStream(fixture);

		fixture.handlers.handleInitComplete(message("init-complete", { snapshotVersion: 1 }));
		const liveCommand = createIncomingCommand({ id: "live-remote" });
		fixture.handlers.handlePushCommand(
			message("push-cmd", { cmd: liveCommand, lamport: 9 }, "normal")
		);

		expect(fixture.options.emitHook).not.toHaveBeenCalled();
		expect(fixture.options.replaceLoadedPageWindow).toHaveBeenCalledTimes(1);

		finishInitRenderStream(fixture);
		finishInitCommandsStream(fixture);

		expect(fixture.options.emitHook).toHaveBeenCalledWith("command:before-apply", {
			command: expect.objectContaining({ id: "live-remote" }),
			source: "remote",
		});
		expect(fixture.options.emitHook).toHaveBeenCalledWith("command:applied", {
			command: expect.objectContaining({ id: "live-remote" }),
			source: "remote",
		});
	});

	it("does not finalize the render stream until the first chunk index arrives", () => {
		const fixture = createFixture();
		startInitStream(fixture, 2);

		fixture.handlers.handleInitRenderChunkBinary({
			snapshotVersion: 1,
			chunkIndex: 1,
			isLastChunk: true,
			pointCount: 0,
			commands: [],
			lamportEnd: 8,
		});
		fixture.handlers.handleInitRenderDone(
			message("init-render-done", { snapshotVersion: 1, totalChunks: 2 })
		);
		expect(fixture.options.finishInitRenderStream).not.toHaveBeenCalled();

		fixture.handlers.handleInitRenderChunkBinary({
			snapshotVersion: 1,
			chunkIndex: 0,
			isLastChunk: true,
			pointCount: 0,
			commands: [],
			lamportEnd: 9,
		});
		expect(fixture.options.finishInitRenderStream).toHaveBeenCalledOnce();
	});

	it("ignores render chunks from another snapshot version", () => {
		const fixture = createFixture();
		startInitStream(fixture);

		fixture.handlers.handleInitRenderChunkBinary({
			snapshotVersion: 99,
			chunkIndex: 0,
			isLastChunk: true,
			pointCount: 0,
			commands: [],
		});
		fixture.handlers.handleInitRenderDone(
			message("init-render-done", { snapshotVersion: 1, totalChunks: 1 })
		);

		expect(fixture.options.finishInitRenderStream).not.toHaveBeenCalled();
	});

	it("rejects a stream whose completion count differs from its snapshot metadata", () => {
		const fixture = createFixture();
		startInitStream(fixture);
		fixture.handlers.handleInitRenderDone(message("init-render-done", { snapshotVersion: 1, totalChunks: 0 }));
		expect(fixture.options.onInitStreamInvalid).toHaveBeenCalledOnce();
		expect(fixture.options.finishInitRenderStream).not.toHaveBeenCalled();
	});

	it("recovers if an init stream completes while chunks remain missing", () => {
		vi.useFakeTimers();
		try {
			const fixture = createFixture();
			startInitStream(fixture);
			fixture.handlers.handleInitComplete(message("init-complete", { snapshotVersion: 1 }));
			vi.advanceTimersByTime(10000);
			expect(fixture.options.onInitStreamInvalid).toHaveBeenCalledOnce();
		} finally { vi.useRealTimers(); }
	});

	it("normalizes the init loaded-page window on init-meta", () => {
		const fixture = createFixture();

		fixture.handlers.handleInitMeta(
			message("init-meta", {
				pageId: 0,
				loadedPageIds: [2, "1", 2, -1],
				totalPage: 3,
				snapshotVersion: 1,
			})
		);

		// protocolPageToState clamps negatives to 0 (existing normalization), then
		// the window is deduplicated and sorted.
		expect(fixture.options.replaceLoadedPageWindow).toHaveBeenCalledWith([0, 1, 2], []);
		expect(fixture.loadedPageIds.value).toEqual([0, 1, 2]);
	});

	it("applies a page-change stream matching the active request and normalizes loaded ids", () => {
		const fixture = createFixture();
		fixture.getActivePageChangeRequestId.mockReturnValue(7);
		fixture.getActivePageChangeTargetId.mockReturnValue(3);

		fixture.handlers.handlePageChangeMeta(
			message("page-change-meta", {
				requestId: 7,
				pageId: 0,
				loadedPageIds: [3, 2],
				loadPageIds: [2],
				unloadPageIds: [0],
				totalPages: 5,
				snapshotVersion: 2,
				chunkSummary: { totalRenderChunks: 1, totalCommandChunks: 1 },
			})
		);

		expect(fixture.options.applyRemotePageChange).toHaveBeenCalledWith(3, 5, {
			deferRender: true,
			requestId: 7,
		});
		expect(fixture.options.beginInitRenderStream).toHaveBeenCalledWith(3);

		fixture.handlers.handlePageChangeRenderChunkBinary({
			requestId: 7,
			snapshotVersion: 2,
			chunkIndex: 0,
			isLastChunk: true,
			pointCount: 0,
			commands: [],
			lamportEnd: 6,
		});
		fixture.handlers.handlePageChangeRenderDone(
			message("page-change-render-done", { requestId: 7, snapshotVersion: 2, totalChunks: 1 })
		);
		expect(fixture.options.finishInitRenderStream).toHaveBeenCalledOnce();

		fixture.handlers.handlePageChangeCommandsMeta(
			message("page-change-commands-meta", {
				requestId: 7,
				snapshotVersion: 2,
				loadedPageIds: [3, 2],
				loadPageIds: [2],
				unloadPageIds: [0],
				totalChunks: 1,
			})
		);
		fixture.handlers.handlePageChangeCommandsChunk(
			message("page-change-commands-chunk", {
				requestId: 7,
				snapshotVersion: 2,
				chunkIndex: 0,
				isLastChunk: true,
				commands: [createIncomingCommand({ lamport: 42 })],
			})
		);
		fixture.handlers.handlePageChangeCommandsDone(
			message("page-change-commands-done", { requestId: 7, snapshotVersion: 2, totalChunks: 1 })
		);
		expect(useLamportStore().lamport).toBe(42);

		expect(fixture.options.applyLoadedPageDelta).toHaveBeenCalledWith({
			loadedPageIds: [2, 3],
			loadPageIds: [2],
			unloadPageIds: [0],
			commands: [expect.objectContaining({ id: "cmd-1" })],
		});
		expect(fixture.loadedPageIds.value).toEqual([2, 3]);
		expect(fixture.options.clearActivePageChangeRequest).not.toHaveBeenCalled();

		fixture.handlers.handlePageChangeComplete(
			message("page-change-complete", { requestId: 7, snapshotVersion: 2 })
		);
		expect(fixture.options.clearActivePageChangeRequest).toHaveBeenCalledWith(7);
	});

	it("keeps live operations for a page while its snapshot is loading", () => {
		const fixture = createFixture();
		fixture.getActivePageChangeRequestId.mockReturnValue(7);
		fixture.getActivePageChangeTargetId.mockReturnValue(2);
		fixture.handlers.handlePageChangeMeta(message("page-change-meta", {
			requestId: 7, pageId: 2, loadedPageIds: [1, 2], loadPageIds: [2], unloadPageIds: [0], snapshotVersion: 2,
			chunkSummary: { totalRenderChunks: 0, totalCommandChunks: 1 },
		}));
		const snapshot = createIncomingCommand({ id: "snapshot", pageId: 2 });
		const live = createIncomingCommand({ id: "live", pageId: 2, lamport: 3 });
		fixture.handlers.handlePushCommand(message("push-cmd", { cmd: live, lamport: 3 }, "normal"));
		fixture.handlers.handlePageChangeCommandsChunk(message("page-change-commands-chunk", {
			requestId: 7, snapshotVersion: 2, chunkIndex: 0, commands: [snapshot, live],
		}));
		fixture.handlers.handlePageChangeCommandsDone(message("page-change-commands-done", { requestId: 7, snapshotVersion: 2, totalChunks: 1 }));
		expect(fixture.options.applyLoadedPageDelta).toHaveBeenCalledWith(expect.objectContaining({
			commands: [expect.objectContaining({ id: "snapshot" }), expect.objectContaining({ id: "live" })],
		}));
		expect(fixture.options.setInitSceneOperations).toHaveBeenLastCalledWith(expect.arrayContaining([expect.objectContaining({ id: "live" })]), 2);
	});

	it("keeps local page writes during loading and removes rejected writes", () => {
		const fixture = createFixture();
		fixture.getActivePageChangeRequestId.mockReturnValue(7);
		fixture.handlers.handlePageChangeMeta(message("page-change-meta", {
			requestId: 7, pageId: 2, loadedPageIds: [2], loadPageIds: [2], snapshotVersion: 2,
			chunkSummary: { totalRenderChunks: 0, totalCommandChunks: 0 },
		}));
		fixture.handlers.recordPageChangeLocalCommand(createIncomingCommand({ id: "local-write", pageId: 2, userId: "u1" }));
		fixture.handlers.recordPageChangeLocalCommand(createIncomingCommand({ id: "rejected", pageId: 2, userId: "u1" }));
		fixture.handlers.handleOperationRejected(message("op-rejected", { opType: "push-cmd", cmdId: "rejected" }));
		fixture.handlers.handlePageChangeCommandsDone(message("page-change-commands-done", { requestId: 7, snapshotVersion: 2, totalChunks: 0 }));
		expect(fixture.options.applyLoadedPageDelta).toHaveBeenCalledWith(expect.objectContaining({
			commands: [expect.objectContaining({ id: "local-write" })],
		}));
	});

	it("rejects an incomplete or inconsistent page-change stream", () => {
		const fixture = createFixture();
		fixture.getActivePageChangeRequestId.mockReturnValue(7);
		fixture.handlers.handlePageChangeMeta(message("page-change-meta", {
			requestId: 7, pageId: 1, loadedPageIds: [1], loadPageIds: [1], snapshotVersion: 2,
			chunkSummary: { totalRenderChunks: 1, totalCommandChunks: 0 },
		}));
		fixture.handlers.handlePageChangeRenderDone(message("page-change-render-done", { requestId: 7, snapshotVersion: 2, totalChunks: 0 }));
		expect(fixture.options.onInitStreamInvalid).toHaveBeenCalledOnce();
		expect(fixture.options.finishInitRenderStream).not.toHaveBeenCalled();
	});

	it("reconnects instead of silently waiting when a completed page stream is missing chunks", () => {
		const fixture = createFixture();
		fixture.getActivePageChangeRequestId.mockReturnValue(7);
		fixture.handlers.handlePageChangeMeta(message("page-change-meta", {
			requestId: 7, pageId: 1, loadedPageIds: [1], loadPageIds: [1], snapshotVersion: 2,
			chunkSummary: { totalRenderChunks: 1, totalCommandChunks: 0 },
		}));
		fixture.handlers.handlePageChangeRenderDone(message("page-change-render-done", { requestId: 7, snapshotVersion: 2, totalChunks: 1 }));
		fixture.handlers.handlePageChangeCommandsDone(message("page-change-commands-done", { requestId: 7, snapshotVersion: 2, totalChunks: 0 }));
		fixture.handlers.handlePageChangeComplete(message("page-change-complete", { requestId: 7, snapshotVersion: 2 }));
		expect(fixture.options.onInitStreamInvalid).toHaveBeenCalledOnce();
		expect(fixture.options.clearActivePageChangeRequest).not.toHaveBeenCalled();
	});

	it("replays cached scene history when returning to a loaded page", () => {
		const fixture = createFixture();
		fixture.getActivePageChangeRequestId.mockReturnValue(7);
		fixture.getActivePageChangeTargetId.mockReturnValue(1);
		const cached = createIncomingCommand({ id: "cached-scene-operation", type: "scene-op", pageId: 1 });
		fixture.commands.value = [cached];
		fixture.handlers.handlePageChangeMeta(message("page-change-meta", {
			requestId: 7, pageId: 1, mode: "flat-only", loadedPageIds: [0, 1], loadPageIds: [], unloadPageIds: [], snapshotVersion: 2,
			chunkSummary: { totalRenderChunks: 0, totalCommandChunks: 0 },
		}));
		fixture.handlers.handlePageChangeCommandsDone(message("page-change-commands-done", { requestId: 7, snapshotVersion: 2, totalChunks: 0 }));
		expect(fixture.options.setInitSceneOperations).toHaveBeenLastCalledWith([cached], 1);
	});

	it("ignores page-change frames for a stale or missing request id", () => {
		const fixture = createFixture();
		fixture.getActivePageChangeRequestId.mockReturnValue(7);

		fixture.handlers.handlePageChangeMeta(
			message("page-change-meta", { requestId: 8, pageId: 0, snapshotVersion: 2 })
		);
		expect(fixture.options.applyRemotePageChange).not.toHaveBeenCalled();

		fixture.handlers.handlePageChangeMeta(
			message("page-change-meta", { requestId: "not-a-number", pageId: 0, snapshotVersion: 2 })
		);
		expect(fixture.options.applyRemotePageChange).not.toHaveBeenCalled();

		fixture.handlers.handlePageChangeMeta(
			message("page-change-meta", { requestId: 7, pageId: 0, snapshotVersion: 2 })
		);
		fixture.handlers.handlePageChangeRenderChunkBinary({
			requestId: 8,
			snapshotVersion: 2,
			chunkIndex: 0,
			isLastChunk: true,
			pointCount: 0,
			commands: [],
		});
		fixture.handlers.handlePageChangeRenderDone(
			message("page-change-render-done", { requestId: 8, snapshotVersion: 2, totalChunks: 1 })
		);
		expect(fixture.options.finishInitRenderStream).not.toHaveBeenCalled();
	});

	it("handles delta replay meta/complete and tolerates a complete without meta", () => {
		const fixture = createFixture();

		fixture.handlers.handleDeltaReplayMeta(message("delta-replay-meta"));
		expect(fixture.options.onInitConnectionState).toHaveBeenCalledOnce();

		fixture.handlers.handleDeltaReplayComplete(message("delta-replay-complete"));
		expect(fixture.options.requestSceneRefresh).toHaveBeenCalledOnce();

		expect(() =>
			fixture.handlers.handleDeltaReplayComplete(message("delta-replay-complete"))
		).not.toThrow();
		expect(fixture.options.requestSceneRefresh).toHaveBeenCalledTimes(2);
	});

	it("replaces an in-flight init stream when a new init-meta arrives", () => {
		const fixture = createFixture();
		startInitStream(fixture);

		fixture.handlers.handleInitMeta(
			message("init-meta", { pageId: 1, loadedPageIds: [1], totalPage: 2, snapshotVersion: 2 })
		);

		expect(fixture.options.applyRemotePageChange).toHaveBeenCalledTimes(2);
		expect(fixture.options.beginInitRenderStream).toHaveBeenLastCalledWith(1);
	});

	it("handles push update/stop, clear, page-add, undo/redo, delete, and operation rejections", () => {
		vi.useFakeTimers();
		const fixture = createFixture();

		// Push update -> buffered -> stop flushes
		const startCmd = createIncomingCommand({ id: "stroke-r1", type: "path", lamport: 10 });
		fixture.options.pendingUpdates.value.set("stroke-r1", [{ x: 0.1, y: 0.1, p: 0.5, lamport: 10 }]);
		fixture.handlers.handlePushCommand(message("push-cmd", { cmd: startCmd, lamport: 10 }, "start"));
		fixture.options.commandMap.set("stroke-r1", startCmd);

		fixture.handlers.handlePushCommand(
			message("push-cmd", { cmdId: "stroke-r1", lamport: 11, points: [{ x: 0.2, y: 0.2, p: 0.6, lamport: 11 }] }, "update"),
		);
		vi.advanceTimersByTime(32);
		fixture.handlers.handlePushCommand(
			message("push-cmd", { cmdId: "stroke-r1", lamport: 12, points: [{ x: 0.3, y: 0.3, p: 0.7, lamport: 12 }] }, "stop"),
		);
		expect(fixture.options.finishIncrementalCommand).toHaveBeenCalled();

		// Clear command
		fixture.options.clearClearedCommands.mockReturnValue(true);
		fixture.handlers.handlePushCommand(
			message("push-cmd", { cmd: createIncomingCommand({ id: "clr-1", type: "clear", pageId: 0 }), username: "Bob", lamport: 13 }, "normal"),
		);
		expect(toastMock.info).toHaveBeenCalled();

		// Page add
		fixture.handlers.handlePageAdd(message("cmd-page-add", { totalPages: 4, userId: "u1", username: "Alice" }));
		expect(fixture.options.totalPages.value).toBe(4);
		expect(fixture.options.goToPage).toHaveBeenCalledWith(3);

		// Undo & redo existing command
		fixture.handlers.handleUndoRedo(message("undo-cmd", { cmdId: "stroke-r1" }));
		expect(startCmd.isDeleted).toBe(true);
		fixture.handlers.handleUndoRedo(message("redo-cmd", { cmd: { ...startCmd, isDeleted: false } }));
		expect(startCmd.isDeleted).toBe(false);

		// Delete command
		fixture.options.removeCommand.mockReturnValueOnce(startCmd);
		fixture.handlers.handleDeleteCommand(message("delete-cmd", { cmdId: "stroke-r1" }));
		expect(fixture.options.removeCommandState).toHaveBeenCalledWith("stroke-r1");

		// Operation rejections
		fixture.options.removeCommand.mockReturnValueOnce(startCmd);
		fixture.handlers.handleOperationRejected(message("op-rejected", { opType: "cmd-start", cmdId: "stroke-r1", reason: "Forbidden", code: "FORBIDDEN" }));
		fixture.handlers.handleOperationRejected(message("op-rejected", { opType: "undo-cmd", cmdId: "stroke-r1", reason: "Bad undo" }));
		expect(toastMock.error).toHaveBeenCalled();
		vi.useRealTimers();
	});
});
