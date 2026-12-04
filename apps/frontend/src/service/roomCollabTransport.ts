// File role: websocket transport for room collaboration, reconnection, and raw message intake.
import { ref, watch, type Ref } from "vue";
import { toast } from "vue-sonner";
import type { Command, EditorTool, FlatPoint, Point, RemoteCursor } from "@collaborative-whiteboard/shared";
import { createCollabMessageDispatcher } from "./collabMessageDispatcher";
import { useRoomSessionEmitHook } from "./roomSessionContext";
import { commandToProtocol, normalizeCommandFromProtocol, statePageToProtocol } from "@collaborative-whiteboard/shared";
import type {
	InitRenderChunkMetaPayload,
	PageChangeRenderChunkMetaPayload,
} from "./collabDispatcherTypes";
import {
	decodeRealtimeBinaryMessage,
	encodeCmdUpdateBinary,
	encodeSceneAppendBinary,
	encodeMouseMoveBinary,
	hasRealtimeBinaryMagic,
} from "./realtimeBinary";
import { applyServerPressurePolicy, resetCollabPressurePolicy } from "./collabPressurePolicy";
import { renewRoomSession as renewRoomSessionRequest, requestWebsocketTicket } from "./sessionApi";
import { wsBaseUrl } from "../config/endpoints";
import { PendingSceneStore } from "./pendingSceneStore";
import { PageHistoryCache } from "./pageHistoryCache";
import { yieldHistory } from "./historyScheduling";
import { labEnabled, labMark } from "../instrumentation/labMarks";
import {
	LAB_MARK_WS_MESSAGE,
	LAB_MARK_WS_OPEN,
	LAB_MARK_WS_SEND,
} from "../instrumentation/labMarkNames";

type OutgoingPayload = Record<string, unknown> & {
	commands?: Command[];
	batchId?: string;
	cmd?: Command;
	cmdId?: string;
	clientLoadedPageIds?: number[];
	nextPageId?: number;
	pageId?: number;
	points?: Point[];
	prevPageId?: number;
	x?: number;
	y?: number;
};

interface RoomCollabTransportOptions {
	onPluginDisabled?: () => void;
	mergePageHistory?: (pageId: number, commands: Command[], signal: AbortSignal) => Promise<boolean>;
	token: Ref<string>;
	sessionExpiresAt: Ref<number | null>;
	userId: Ref<string>;
	roomId: Ref<string>;
	username: Ref<string>;
	roomName: Ref<string>;
	onlineCount: Ref<number>;
	totalPages: Ref<number>;
	loadedPageIds: Ref<number[]>;
	currentPageId: Ref<number>;
	currentTool: Ref<EditorTool>;
	reconnectFailed: Ref<boolean>;
	reconnectFailureMessage: Ref<string>;
	commands: Ref<Command[]>;
	currentCommandIndex: Ref<number>;
	pendingUpdates: Ref<Map<string, Point[]>>;
	commandMap: Map<string, Command>;
	memberList: Ref<[string, string][]>;
	remoteCursors: Ref<Map<string, RemoteCursor>>;
	remoteSelectionRects: Ref<Map<string, { x: number; y: number; w: number; h: number }>>;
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
	removeCommandState?: (cmdId: string) => void;
	requestSceneRefresh?: () => void;
	renderIncrementalCommand?: (
		cmd: Command,
		points: Point[],
		source?: "local" | "remote"
	) => void;
	renderSinglePointCommand?: (cmd: Command, source?: "local" | "remote") => void;
	finishIncrementalCommand?: (cmd: Command) => void;
	isOffscreenMainCanvas?: () => boolean;
	batchSceneUpdates?: (apply: () => void) => void;
	beginInitRenderStream?: (pageId?: number) => void;
	appendInitRenderChunk?: (points: FlatPoint[]) => void;
	appendInitRenderBinaryChunk?: (
		meta: InitRenderChunkMetaPayload | PageChangeRenderChunkMetaPayload,
		buffer: ArrayBuffer
	) => void;
	finishInitRenderStream?: () => void;
	confirmInitScene?: () => Promise<boolean>;
	setInitSceneOperations?: (commands: Command[], pageId: number) => void;
	syncWorkerScene?: (commands: Command[], pageId: number, transformingCmdIds?: string[]) => void;
	renderSceneFromFlatPoints?: (points: FlatPoint[], pageId: number) => void;
	goToPage: (page: number) => void;
	applyRemotePageChange: (
		page: number,
		totalPages?: number,
		config?: { deferRender?: boolean; requestId?: number }
	) => void;
	getActivePageChangeRequestId?: () => number | null;
	getActivePageChangeTargetId?: () => number | null;
	clearActivePageChangeRequest?: (requestId?: number) => void;
	setTool: (tool: EditorTool) => void;
	insertCommand: (cmd: Command) => void;
	removeCommand: (cmdId: string) => Command | null;
	replaceLoadedPageWindow: (pageIds: number[], commands: Command[]) => void;
	applyLoadedPageDelta: (input: {
		loadedPageIds: number[];
		loadPageIds: number[];
		unloadPageIds: number[];
		commands: Command[];
		preservePoints?: boolean;
	}) => void;
	clearClearedCommands: (cmd: Command) => boolean;
	requestCurrentPageResync?: () => boolean;
	cancelRejectedLocalCommand?: (cmdId: string) => void;
	cancelRejectedOperation?: () => void;
	notifyRemoteTextPatch?: (elementId: string) => void;
	persistSessionAuth?: (payload: { sessionToken: string; expiresAt: number | null }) => void;
	onRoomRoleChanged?: (role: string) => void;
	onApgStateChanged?: (notice: unknown) => void;
	onApgEphemeral?: (payload: unknown) => void;
	onSessionExpired?: () => void;
	onInitialSceneReady?: () => void;
	isTransitionCurtainVisible?: () => boolean;
	recoverRenderer?: () => Promise<boolean>;
}

export const createRoomCollabTransport = (options: RoomCollabTransportOptions) => {
	const emitHook = useRoomSessionEmitHook();
	const roomStartedAt = performance.now();
	const showHistoryToast = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("historyToast") === "1";
	const socket = ref<WebSocket | null>(null);
	const historyReadyPages = ref<Set<number>>(new Set());
	let historyRequestSequence = 0;
	let historyHydration: AbortController | undefined;
	let historyFlow = false;
	let stopHistoryWatch: (() => void) | undefined;
	let pageHistoryCache: PageHistoryCache | null = null;
	let pageHistoryCachePromise: Promise<void> | null = null;
	const historyFragments = new Map<number, { commands: Command[]; cursor?: string; snapshotVersion?: number }>();
	const historyRequests = new Map<string, { pageId: number; fragment: { commands: Command[]; cursor?: string; snapshotVersion?: number }; startedAt: number; controller: AbortController; pending: Promise<void>; nextChunk: number; cacheEnabled: boolean }>();
	const cancelHistory = () => {
		historyHydration?.abort();
		historyHydration = undefined;
		historyReadyPages.value = new Set();
		for (const [requestId, request] of historyRequests) {
			request.controller.abort();
			if (historyFlow && socket.value?.readyState === WebSocket.OPEN) socket.value.send(JSON.stringify({ type: "page-history-cancel", data: { requestId } }));
		}
		historyRequests.clear();
		historyFragments.clear();
	};
	const sendPageHistoryRequest = (connection: WebSocket, pageId: number, fragment: { commands: Command[]; cursor?: string; snapshotVersion?: number }) => {
		if (connection.readyState !== WebSocket.OPEN || socket.value !== connection) return;
		cancelHistory();
		const requestId = String(++historyRequestSequence);
		historyFragments.set(pageId, fragment);
		historyRequests.set(requestId, { pageId, fragment, startedAt: performance.now(), controller: new AbortController(), pending: Promise.resolve(), nextChunk: 0, cacheEnabled: true });
		connection.send(JSON.stringify({ type: "load-page-history", data: { requestId, pageId: statePageToProtocol(pageId), cursor: fragment.cursor, snapshotVersion: fragment.snapshotVersion, ...(historyFlow ? { flowControl: "page-history-flow-v1" } : {}) } }));
	};
	const requestPageHistory = (connection: WebSocket, pageId: number) => {
		if (connection.readyState !== WebSocket.OPEN) return;
		historyReadyPages.value = new Set([...historyReadyPages.value].filter((page) => page !== pageId));
		const existing = historyFragments.get(pageId);
		if (existing) {
			sendPageHistoryRequest(connection, pageId, existing);
			return;
		}
		if (!pageHistoryCache && !pageHistoryCachePromise) {
			sendPageHistoryRequest(connection, pageId, { commands: [] });
			return;
		}
		historyHydration?.abort();
		const hydration = historyHydration = new AbortController();
		const stillCurrent = () => !hydration.signal.aborted && socket.value === connection && options.currentPageId.value === pageId;
		void (pageHistoryCachePromise ?? Promise.resolve()).then(async () => {
			if (!stillCurrent()) return;
			if (connection.readyState !== WebSocket.OPEN || socket.value !== connection) return;
			const hydrated = historyFragments.get(pageId) ?? (pageHistoryCache ? await pageHistoryCache.load(pageId, hydration.signal) : null);
			if (!stillCurrent()) return;
			if (connection.readyState !== WebSocket.OPEN || socket.value !== connection) return;
			sendPageHistoryRequest(
				connection,
				pageId,
				hydrated ? { snapshotVersion: hydrated.snapshotVersion, cursor: hydrated.cursor, commands: hydrated.commands } : { commands: [] }
			);
		});
	};
	const isIntentionalClose = ref(false);
	const isReconnecting = ref(false);
	const reconnectCount = ref(0);
	const MAX_RECONNECT = 5;
	const RECONNECT_BASE_DELAY_MS = 1000;
	const RECONNECT_BACKOFF_FACTOR = 2;
	const RECONNECT_MAX_DELAY_MS = 15000;
	const RECONNECT_JITTER_RATIO = 0.35;
	const RECONNECT_JITTER_MAX_MS = 2500;
	const SESSION_RENEWAL_LEEWAY_MS = 2 * 60 * 1000;
	const SESSION_RENEW_RETRY_DELAY_MS = 30 * 1000;
	const DEFAULT_RECONNECT_FAILURE_MESSAGE = "服务器连接超时，请返回首页或重新尝试连接。";
	const SESSION_EXPIRED_FAILURE_MESSAGE = "签名已过期，请返回首页重新加入房间。";
	const SERVER_DRAINING_FAILURE_MESSAGE = "服务器正在维护并保存数据，请稍后刷新或重新进入房间。";
	let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
	let sessionRenewTimer: ReturnType<typeof setTimeout> | null = null;
	let sessionRenewInFlight: Promise<boolean> | null = null;
	let isBrowserOffline = typeof navigator !== "undefined" ? !navigator.onLine : false;
	let browserConnectivityListenersBound = false;
	// Delta replay lets a reconnect resume from the last applied roomSeq instead of
	// re-downloading the whole page. On by default now that the backend implements
	// it and the client handles the replay envelopes; set
	// VITE_ENABLE_DELTA_REPLAY=0 to force full re-init (e.g. against a backend
	// that ignores lastRoomSeq).
	const enableDeltaReplay = import.meta.env.VITE_ENABLE_DELTA_REPLAY !== "0";
	let lastRoomSeq = 0;
	let snapshotPending = false;
	let snapshotGeneration = 0;
	let renderWorkerFailed = false;
	let rendererRecoveryGeneration = 0;
	let rendererRecoveryInFlight = false;
	let sceneAppendBinary = false;
	let sceneTextBoxV1 = false;
	let sceneBatchV1 = false;
	const appliedSequences = new Set<number>();
	const pendingSceneOperations = new Map<string, unknown>();
	let pendingStore: PendingSceneStore | null = null;
	let pendingStoreLoaded = false;
	let pendingStoreFailed = false;
	let pendingStoreTail: Promise<void> = Promise.resolve();
	const warnPendingStore = () => {
		if (pendingStoreFailed) return;
		pendingStoreFailed = true;
		toast.error("本地操作恢复记录不可用，刷新或关闭页面可能丢失尚未确认的操作。");
	};
	const queuePendingStore = (action: () => Promise<void>) => {
		const current = Promise.resolve().then(action).catch(warnPendingStore);
		pendingStoreTail = Promise.all([pendingStoreTail, current]).then(() => {});
		return current;
	};
	let initLocalCommands: Command[] = [];
	const retryPendingSceneOperations = () => {
		void pendingStoreTail.then(() => {
			if (socket.value?.readyState !== WebSocket.OPEN) return;
			for (const data of pendingSceneOperations.values()) socket.value.send(JSON.stringify({ type: (data as OutgoingPayload).batchId ? "scene-batch" : "push-cmd", data }));
		});
	};
	const advanceRoomSeq = () => {
		while (appliedSequences.delete(lastRoomSeq + 1)) lastRoomSeq += 1;
	};
	let pendingRenderBinaryChunk:
		| {
				kind: "init";
				meta: InitRenderChunkMetaPayload;
		  }
		| {
				kind: "page-change";
				meta: PageChangeRenderChunkMetaPayload;
		  }
		| null = null;

	const clearReconnectTimer = () => {
		if (reconnectTimer) {
			clearTimeout(reconnectTimer);
			reconnectTimer = null;
		}
	};

	const clearSessionRenewTimer = () => {
		if (sessionRenewTimer) {
			clearTimeout(sessionRenewTimer);
			sessionRenewTimer = null;
		}
	};

	const hasActiveSocketConnection = () => {
		return (
			socket.value?.readyState === WebSocket.OPEN ||
			socket.value?.readyState === WebSocket.CONNECTING
		);
	};

	const updateReconnectFailureMessage = (message = DEFAULT_RECONNECT_FAILURE_MESSAGE) => {
		options.reconnectFailureMessage.value = message;
	};

	const clearReconnectState = () => {
		clearReconnectTimer();
		isReconnecting.value = false;
		reconnectCount.value = 0;
		options.reconnectFailed.value = false;
		updateReconnectFailureMessage();
	};

	const persistSessionAuth = (sessionToken: string, expiresAt: number | null) => {
		options.token.value = sessionToken;
		options.sessionExpiresAt.value = expiresAt;
		options.persistSessionAuth?.({ sessionToken, expiresAt });
	};

	const markReconnectFailed = (message = DEFAULT_RECONNECT_FAILURE_MESSAGE) => {
		clearReconnectTimer();
		clearSessionRenewTimer();
		isReconnecting.value = false;
		options.reconnectFailed.value = true;
		updateReconnectFailureMessage(message);
	};

	const getReconnectDelay = (attempt: number) => {
		const exponent = Math.max(0, attempt - 1);
		const backoffDelay = Math.min(
			RECONNECT_BASE_DELAY_MS * RECONNECT_BACKOFF_FACTOR ** exponent,
			RECONNECT_MAX_DELAY_MS
		);
		const jitterWindow = Math.min(
			Math.round(backoffDelay * RECONNECT_JITTER_RATIO),
			RECONNECT_JITTER_MAX_MS
		);
		const jitter = jitterWindow > 0 ? Math.floor(Math.random() * (jitterWindow + 1)) : 0;
		return backoffDelay + jitter;
	};

	const handleBrowserOnline = () => {
		isBrowserOffline = false;
		if (isIntentionalClose.value || options.reconnectFailed.value || hasActiveSocketConnection()) {
			return;
		}
		scheduleReconnect(0);
	};

	const handleBrowserOffline = () => {
		isBrowserOffline = true;
		if (isIntentionalClose.value || hasActiveSocketConnection()) return;
		isReconnecting.value = true;
		clearReconnectTimer();
	};

	const bindBrowserConnectivityListeners = () => {
		if (browserConnectivityListenersBound || typeof window === "undefined") return;
		window.addEventListener("online", handleBrowserOnline);
		window.addEventListener("offline", handleBrowserOffline);
		browserConnectivityListenersBound = true;
	};

	const unbindBrowserConnectivityListeners = () => {
		if (!browserConnectivityListenersBound || typeof window === "undefined") return;
		window.removeEventListener("online", handleBrowserOnline);
		window.removeEventListener("offline", handleBrowserOffline);
		browserConnectivityListenersBound = false;
	};

	const scheduleSessionRenewal = () => {
		clearSessionRenewTimer();
		const expiresAt = options.sessionExpiresAt.value;
		if (!expiresAt || !options.token.value) return;

		const renewDelay = Math.max(expiresAt - Date.now() - SESSION_RENEWAL_LEEWAY_MS, 0);
		sessionRenewTimer = setTimeout(() => {
			sessionRenewTimer = null;
			void renewSessionToken("background");
		}, renewDelay);
	};

	const handleSessionExpired = () => {
		if (isIntentionalClose.value && !options.token.value) {
			return;
		}

		isIntentionalClose.value = true;
		clearReconnectTimer();
		clearSessionRenewTimer();
		isReconnecting.value = false;
		reconnectCount.value = 0;
		options.reconnectFailed.value = true;
		updateReconnectFailureMessage(SESSION_EXPIRED_FAILURE_MESSAGE);
		pendingRenderBinaryChunk = null;
		if (socket.value) {
			socket.value.onclose = null;
			socket.value.onerror = null;
			socket.value.onmessage = null;
			socket.value.close();
			socket.value = null;
		}
		persistSessionAuth("", null);
		options.onSessionExpired?.();
		toast.error("签名已过期，请重新加入房间。");
	};

	const handleServerDraining = () => {
		isIntentionalClose.value = true;
		clearReconnectTimer();
		clearSessionRenewTimer();
		isReconnecting.value = false;
		reconnectCount.value = 0;
		options.reconnectFailed.value = true;
		updateReconnectFailureMessage(SERVER_DRAINING_FAILURE_MESSAGE);
		pendingRenderBinaryChunk = null;
		if (socket.value) {
			socket.value.onclose = null;
			socket.value.onerror = null;
			socket.value.onmessage = null;
			socket.value.close();
			socket.value = null;
		}
		toast.info("服务器正在维护，已暂停重连。");
	};

	/**
	 * Handles `resync.required`, which the server sends when it can no longer
	 * guarantee our view matches the room: a slow-client eviction, a render chunk
	 * it refused to encode, or the database dropping to read-only.
	 *
	 * This message previously had no handler at all, so a degraded room silently
	 * rejected every subsequent edit. Two things have to happen: discard the delta
	 * cursor (the incremental chain is broken, so any reconnect must do a full
	 * init) and re-pull the current page.
	 */
	const handleResyncRequired = (payload: unknown) => {
		const reason = String((payload as { reason?: unknown } | undefined)?.reason ?? "");
		lastRoomSeq = 0;
		if (reason === "degraded-read-only") {
			toast.error("服务器存储异常，白板暂时只读，正在重新同步。");
		} else {
			toast.info("正在与服务器重新同步…");
		}
		options.requestCurrentPageResync?.();
	};

	const renewSessionToken = async (reason: "background" | "connect" = "background") => {
		if (!options.token.value) {
			handleSessionExpired();
			return false;
		}
		if (sessionRenewInFlight) {
			return sessionRenewInFlight;
		}

		sessionRenewInFlight = (async () => {
			try {
				const payload = await renewRoomSessionRequest(options.token.value);
				const nextToken = payload.sessionToken || payload.token || "";
				if (!nextToken) {
					handleSessionExpired();
					return false;
				}
				persistSessionAuth(nextToken, payload.expiresAt ?? null);
				scheduleSessionRenewal();
				return true;
			} catch (error: unknown) {
				const status = (error as { response?: { status?: number } }).response?.status;
				if (status === 401 || status === 403) {
					handleSessionExpired();
					return false;
				}
				if (reason === "background") {
					clearSessionRenewTimer();
					sessionRenewTimer = setTimeout(() => {
						sessionRenewTimer = null;
						void renewSessionToken("background");
					}, SESSION_RENEW_RETRY_DELAY_MS);
					return false;
				}

				const expiresAt = options.sessionExpiresAt.value;
				if (expiresAt && expiresAt <= Date.now()) {
					handleSessionExpired();
					return false;
				}
				return true;
			} finally {
				sessionRenewInFlight = null;
			}
		})();

		return sessionRenewInFlight;
	};

	const ensureSessionFreshForConnection = async () => {
		const tokenValue = Array.isArray(options.token.value)
			? (options.token.value[0] ?? "")
			: options.token.value || "";
		if (!tokenValue) {
			handleSessionExpired();
			return false;
		}

		const expiresAt = options.sessionExpiresAt.value;
		if (!expiresAt) {
			return renewSessionToken("connect");
		}
		const remainingMs = expiresAt - Date.now();
		if (remainingMs <= 0) {
			handleSessionExpired();
			return false;
		}

		if (remainingMs <= SESSION_RENEWAL_LEEWAY_MS) {
			return renewSessionToken("connect");
		}

		return true;
	};

	const scheduleReconnect = (delayOverride?: number) => {
		if (isIntentionalClose.value || options.reconnectFailed.value || hasActiveSocketConnection()) {
			return;
		}
		if (reconnectCount.value >= MAX_RECONNECT) {
			markReconnectFailed();
			return;
		}

		isReconnecting.value = true;
		if (isBrowserOffline) {
			clearReconnectTimer();
			return;
		}
		if (reconnectTimer) return;

		const nextAttempt = reconnectCount.value + 1;
		const reconnectDelay =
			typeof delayOverride === "number" ? delayOverride : getReconnectDelay(nextAttempt);
		reconnectTimer = setTimeout(() => {
			reconnectTimer = null;
			doReconnect();
		}, reconnectDelay);
	};

	const dispatcher = createCollabMessageDispatcher({
		userId: options.userId,
		roomId: options.roomId,
		username: options.username,
		roomName: options.roomName,
		onlineCount: options.onlineCount,
		totalPages: options.totalPages,
		loadedPageIds: options.loadedPageIds,
		currentPageId: options.currentPageId,
		currentTool: options.currentTool,
		commands: options.commands,
		currentCommandIndex: options.currentCommandIndex,
		pendingUpdates: options.pendingUpdates,
		commandMap: options.commandMap,
		memberList: options.memberList,
		remoteCursors: options.remoteCursors,
		remoteSelectionRects: options.remoteSelectionRects,
		renderCanvas: options.renderCanvas,
		requestDirtyRender: options.requestDirtyRender,
		syncCommandState: options.syncCommandState,
		removeCommandState: options.removeCommandState,
		requestSceneRefresh: options.requestSceneRefresh,
		renderIncrementalCommand: options.renderIncrementalCommand,
		renderSinglePointCommand: options.renderSinglePointCommand,
		finishIncrementalCommand: options.finishIncrementalCommand,
		isOffscreenMainCanvas: options.isOffscreenMainCanvas,
		beginInitRenderStream: options.beginInitRenderStream,
		appendInitRenderChunk: options.appendInitRenderChunk,
		appendInitRenderBinaryChunk: options.appendInitRenderBinaryChunk,
		finishInitRenderStream: options.finishInitRenderStream,
		setInitSceneOperations: options.setInitSceneOperations,
		syncWorkerScene: options.syncWorkerScene,
		renderSceneFromFlatPoints: options.renderSceneFromFlatPoints,
		goToPage: options.goToPage,
		applyRemotePageChange: options.applyRemotePageChange,
		getActivePageChangeRequestId: options.getActivePageChangeRequestId,
		getActivePageChangeTargetId: options.getActivePageChangeTargetId,
		clearActivePageChangeRequest: options.clearActivePageChangeRequest,
		onLegacyPageChangeCommitted: () => { void options.confirmInitScene?.(); },
		setTool: options.setTool,
		insertCommand: options.insertCommand,
		removeCommand: options.removeCommand,
		replaceLoadedPageWindow: options.replaceLoadedPageWindow,
		applyLoadedPageDelta: options.applyLoadedPageDelta,
		clearClearedCommands: options.clearClearedCommands,
		requestCurrentPageResync: options.requestCurrentPageResync,
		cancelRejectedLocalCommand: options.cancelRejectedLocalCommand,
		cancelRejectedOperation: options.cancelRejectedOperation,
		notifyRemoteTextPatch: options.notifyRemoteTextPatch,
		emitHook,
		onInitConnectionState: () => {
			if (isReconnecting.value) {
				toast.success("重连成功");
				clearReconnectState();
			} else {
				clearReconnectState();
				if (!options.isTransitionCurtainVisible?.()) {
					toast.success("已加入房间");
				}
			}
			scheduleSessionRenewal();
		},
		onInitSnapshotCommitted: (snapshotVersion) => {
			const connection = socket.value;
			const generation = snapshotGeneration;
			void (options.confirmInitScene?.() ?? Promise.resolve(true)).then((valid) => {
				if (!connection || socket.value !== connection || generation !== snapshotGeneration) return;
				if (!valid) { lastRoomSeq = 0; appliedSequences.clear(); connection.close(); return; }
				options.onInitialSceneReady?.();
				lastRoomSeq = snapshotVersion;
				snapshotPending = false;
				for (const seq of appliedSequences) if (seq <= lastRoomSeq) appliedSequences.delete(seq);
				advanceRoomSeq();
				if (appliedSequences.size > 0) connection.close();
				retryPendingSceneOperations();
				initLocalCommands = [];
				requestPageHistory(connection, options.currentPageId.value);
			});
		},
		getInitLocalCommands: () => initLocalCommands,
		onInitStreamInvalid: () => {
			lastRoomSeq = 0;
			appliedSequences.clear();
			socket.value?.close();
		},
	});

	const updateLastRoomSeq = (payload: unknown) => {
		const roomSeq = Number((payload as { roomSeq?: unknown } | undefined)?.roomSeq ?? NaN);
		if (Number.isSafeInteger(roomSeq) && roomSeq > lastRoomSeq) {
			appliedSequences.add(roomSeq);
			if (!snapshotPending) advanceRoomSeq();
			if (appliedSequences.size > 4096 || (!snapshotPending && appliedSequences.size > 0)) socket.value?.close();
		}
	};

	const doReconnect = () => {
		if (isIntentionalClose.value || options.reconnectFailed.value || hasActiveSocketConnection()) {
			return;
		}
		if (reconnectCount.value >= MAX_RECONNECT) {
			markReconnectFailed();
			return;
		}
		if (typeof navigator !== "undefined") {
			isBrowserOffline = !navigator.onLine;
		}
		if (isBrowserOffline) {
			isReconnecting.value = true;
			return;
		}

		isReconnecting.value = true;
		reconnectCount.value += 1;
		connect();
	};

	const handleRenderWorkerFailure = () => {
		if (renderWorkerFailed) return;
		renderWorkerFailed = true;
		lastRoomSeq = 0;
		appliedSequences.clear();
		snapshotGeneration += 1;
		isIntentionalClose.value = true;
		markReconnectFailed("画布渲染进程异常，正在尝试恢复连接。");
		if (socket.value) {
			socket.value.onclose = null;
			socket.value.close();
			socket.value = null;
		}
		void recoverRenderer();
	};

	const recoverRenderer = async () => {
		if (rendererRecoveryInFlight) return;
		if (!options.recoverRenderer) {
			updateReconnectFailureMessage("画布渲染进程异常，请刷新页面重新加载；尚未确认的操作可能未保存。");
			return;
		}
		rendererRecoveryInFlight = true;
		const generation = ++rendererRecoveryGeneration;
		let recovered: boolean;
		try { recovered = await options.recoverRenderer(); } catch { recovered = false; }
		rendererRecoveryInFlight = false;
		if (generation !== rendererRecoveryGeneration) return;
		if (!recovered) {
			updateReconnectFailureMessage("画布恢复失败，请重试或刷新页面；尚未确认的操作可能未保存。");
			return;
		}
		renderWorkerFailed = false;
		isIntentionalClose.value = false;
		clearReconnectState();
		doReconnect();
	};

	const retryReconnect = () => {
		if (renderWorkerFailed) { void recoverRenderer(); return; }
		isIntentionalClose.value = false;
		clearReconnectState();
		if (typeof navigator !== "undefined") {
			isBrowserOffline = !navigator.onLine;
		}
		if (isBrowserOffline) {
			isReconnecting.value = true;
			return;
		}
		doReconnect();
	};

	const openMemberList = () => {
		send("get-member-list", { roomId: options.roomId.value });
	};

	const send = (type: string, data: unknown) => {
		if (type === "scene-batch" && !sceneBatchV1) { toast.error("当前服务器不支持原子提交，请更新服务器。"); return false; }
		if (type === "page-change") cancelHistory();
		if (socket.value?.readyState !== WebSocket.OPEN) {
			return false;
		}

		if (labEnabled()) {
			labMark(LAB_MARK_WS_SEND, { type });
		}

		let outgoing = data as OutgoingPayload;
		if (type === "push-cmd" && outgoing?.cmd?.sceneOperation?.kind === "element.style" &&
			outgoing.cmd.sceneOperation.payload.textBox && !sceneTextBoxV1) {
			toast.error("当前服务器不支持调整已创建的文本框，请更新服务器后重试。");
			return false;
		}
		if (outgoing && typeof outgoing === "object") {
			outgoing = { ...outgoing };
		}

		if (type === "page-change" && outgoing) {
			if (typeof outgoing.pageId === "number") {
				outgoing.pageId = statePageToProtocol(outgoing.pageId);
			}
			if (typeof outgoing.prevPageId === "number") {
				outgoing.prevPageId = statePageToProtocol(outgoing.prevPageId);
			}
			if (typeof outgoing.nextPageId === "number") {
				outgoing.nextPageId = statePageToProtocol(outgoing.nextPageId);
			}
			if (Array.isArray(outgoing.clientLoadedPageIds)) {
				outgoing.clientLoadedPageIds = outgoing.clientLoadedPageIds.map((pageId: number) =>
					statePageToProtocol(pageId)
				);
			}
		}

		if (type === "mouseMove" && outgoing && typeof outgoing.pageId === "number") {
			outgoing.pageId = statePageToProtocol(outgoing.pageId);
		}

		if ((type === "push-cmd" || type === "cmd-start" || type === "cmd-stop") && outgoing) {
			if (outgoing.cmd && typeof outgoing.cmd === "object") {
				outgoing.cmd = commandToProtocol(outgoing.cmd);
			} else if (typeof outgoing.pageId === "number") {
				outgoing = commandToProtocol(outgoing);
			}
		}

		if (type === "mouseMove" && outgoing) {
			socket.value.send(
				encodeMouseMoveBinary({
					pageId: outgoing.pageId ?? 0,
					x: outgoing.x ?? 0,
					y: outgoing.y ?? 0,
				})
			);
			return true;
		}

		if (type === "cmd-update" && outgoing) {
			socket.value.send(
				encodeCmdUpdateBinary({
					cmdId: outgoing.cmdId ?? "",
					points: Array.isArray(outgoing.points) ? outgoing.points : [],
				})
			);
			return true;
		}

		if ((type === "scene-batch" && outgoing?.batchId && outgoing.commands) || (type === "push-cmd" && outgoing?.cmd?.type === "scene-op" && outgoing.cmd.id)) {
			const id = outgoing.batchId ?? outgoing.cmd!.id;
			const operation = JSON.parse(JSON.stringify(outgoing)) as OutgoingPayload;
			const connection = socket.value;
			const binary = sceneAppendBinary && outgoing.cmd?.sceneOperation?.kind === "element.append";
			pendingSceneOperations.set(id, operation);
			void queuePendingStore(async () => { if (pendingStore) await pendingStore.put(id, operation); }).then(() => {
				if (socket.value !== connection || connection?.readyState !== WebSocket.OPEN || !pendingSceneOperations.has(id)) return;
				connection.send(binary ? encodeSceneAppendBinary(operation) : JSON.stringify({ type, data: operation }));
			});
			const localCmd = (data as OutgoingPayload)?.cmd;
			for (const command of outgoing.commands ?? []) {
				dispatcher.recordPageChangeLocalCommand(command);
				if (snapshotPending) initLocalCommands.push(command);
			}
			if (localCmd) {
				dispatcher.recordPageChangeLocalCommand(localCmd);
				if (snapshotPending) initLocalCommands.push(localCmd);
			}
		} else socket.value.send(JSON.stringify({ type, data: outgoing }));
		return true;
	};

	const disconnect = () => {
		cancelHistory();
		stopHistoryWatch?.();
		stopHistoryWatch = undefined;
		rendererRecoveryGeneration += 1;
		isIntentionalClose.value = true;
		clearReconnectTimer();
		clearSessionRenewTimer();
		unbindBrowserConnectivityListeners();
		socket.value?.close();
	};

	let connectionPending = false;
	const connect = async () => {
		stopHistoryWatch ??= watch(options.currentPageId, () => { cancelHistory(); historyReadyPages.value = new Set(); }, { flush: "sync" });
		if (connectionPending) return;
		connectionPending = true;
		try {
			if (isIntentionalClose.value || hasActiveSocketConnection()) return;
			bindBrowserConnectivityListeners();
			if (typeof navigator !== "undefined") {
				isBrowserOffline = !navigator.onLine;
			}
			if (isBrowserOffline) {
				scheduleReconnect();
				return;
			}
			const sessionReady = await ensureSessionFreshForConnection();
			if (!sessionReady || isIntentionalClose.value) {
				return;
			}
			clearReconnectTimer();
			if (socket.value) {
				socket.value.onclose = null;
				socket.value.onerror = null;
				socket.value.onmessage = null;
				socket.value.close();
			}

			const tokenStr = Array.isArray(options.token.value)
				? (options.token.value[0] ?? "")
				: options.token.value || "";
			// The room metadata arrives only after connecting, so use the room ID
			// in the signed grant for the initial ticket request.
			const roomId = options.roomId.value || JSON.parse(atob(tokenStr.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/"))).roomId;
			if (!pendingStoreLoaded) {
				try {
					const claims = JSON.parse(atob(tokenStr.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/"))) as { roomId: string; roomCreatedAt: number; userId: string };
					pendingStore = await PendingSceneStore.open(claims.roomId, claims.roomCreatedAt, claims.userId);
					for (const [id, operation] of await pendingStore.load()) pendingSceneOperations.set(id, operation);
					pageHistoryCachePromise = PageHistoryCache.open(claims.roomId, claims.roomCreatedAt, claims.userId).then((opened) => {
						pageHistoryCache = opened;
					}).catch(() => {}).finally(() => {
						pageHistoryCachePromise = null;
					});
					await pageHistoryCachePromise;
				} catch {
					warnPendingStore();
				}
				pendingStoreLoaded = true;
			}
			const ticket = await requestWebsocketTicket(roomId, tokenStr);
			if (isIntentionalClose.value) return;
			const wsUrl = `${wsBaseUrl}?pageId=${statePageToProtocol(options.currentPageId.value)}${
				enableDeltaReplay && lastRoomSeq > 0 ? `&lastRoomSeq=${lastRoomSeq}` : ""
			}`;
			const connection = new WebSocket(`${wsUrl}&capabilities=scene-batch-v1,scene-image-v1,scene-component-v1`, [ticket]);
			socket.value = connection;
			connection.binaryType = "arraybuffer";

			connection.onopen = () => {
				if (socket.value !== connection) return;
				if (labEnabled()) {
					labMark(LAB_MARK_WS_OPEN);
				}
				emitHook("collab:connected", undefined);
				scheduleSessionRenewal();
			};

			connection.onmessage = (event) => {
				if (socket.value !== connection) return;
				try {
					if (typeof event.data === "string") {
						const msg = JSON.parse(event.data);
						if (msg.type === "page-history-meta" || msg.type === "page-history-chunk" || msg.type === "page-history-complete" || msg.type === "page-history-failed") {
							const requestId = String(msg.data?.requestId ?? "");
							const request = historyRequests.get(requestId);
							if (!request || request.pageId !== Number(msg.data?.pageId)) return;
                            const signal = request.controller.signal;
                            const active = () => !signal.aborted && socket.value === connection && historyRequests.get(requestId) === request && options.currentPageId.value === request.pageId;
                            request.pending = request.pending.then(async () => {
                                if (!active()) return;
                                await yieldHistory(signal);
                                if (!active()) return;
                                if (msg.type === "page-history-meta") {
                                    if (!msg.data?.resumed) {
                                        request.fragment.commands = [];
                                        request.fragment.cursor = undefined;
                                        await pageHistoryCache?.delete(request.pageId);
                                    }
                                    request.fragment.snapshotVersion = Number(msg.data?.snapshotVersion);
                                } else if (msg.type === "page-history-chunk") {
                                    const chunkIndex = Number(msg.data?.chunkIndex);
                                    if (historyFlow && chunkIndex !== request.nextChunk) {
                                        if (chunkIndex < request.nextChunk) {
                                            connection.send(JSON.stringify({ type: "page-history-ack", data: { requestId, chunkIndex } }));
                                            return;
                                        }
                                        throw new Error("History chunk sequence gap");
                                    }
                                    const commands: Command[] = Array.isArray(msg.data?.commands) ? msg.data.commands.map(normalizeCommandFromProtocol) : [];
                                    for (const command of commands) request.fragment.commands.push(command);
                                    if (typeof msg.data?.cursor === "string") request.fragment.cursor = msg.data.cursor;
                                    if (request.cacheEnabled && typeof request.fragment.snapshotVersion === "number" && request.fragment.cursor && pageHistoryCache) {
                                        request.cacheEnabled = await pageHistoryCache.save(request.pageId, {
                                            snapshotVersion: request.fragment.snapshotVersion, cursor: request.fragment.cursor, commands,
                                        });
                                    }
                                    if (!active()) return;
                                    request.nextChunk++;
                                    if (historyFlow) connection.send(JSON.stringify({ type: "page-history-ack", data: { requestId, chunkIndex } }));
                                } else if (msg.type === "page-history-complete") {
                                    if (!options.loadedPageIds.value.includes(request.pageId)) return;
                                    let applied = true;
                                    if (options.mergePageHistory) applied = await options.mergePageHistory(request.pageId, request.fragment.commands, signal);
                                    else options.applyLoadedPageDelta({ loadedPageIds: options.loadedPageIds.value, loadPageIds: [request.pageId], unloadPageIds: [], commands: request.fragment.commands, preservePoints: true });
                                    if (!active()) return;
                                    historyRequests.delete(requestId);
                                    if (!applied) { historyFragments.delete(request.pageId); requestPageHistory(connection, request.pageId); return; }
                                    historyReadyPages.value = new Set([...historyReadyPages.value, request.pageId]);
                                    await pageHistoryCache?.delete(request.pageId);
                                    if (historyFragments.get(request.pageId) !== request.fragment) return;
                                    historyFragments.delete(request.pageId);
                                    if (showHistoryToast) toast.success(`第 ${request.pageId + 1} 页历史已补齐（${request.fragment.commands.length} 条），补载 ${(performance.now() - request.startedAt).toFixed(0)} ms，进入房间后 ${(performance.now() - roomStartedAt).toFixed(0)} ms`);
                                } else {
                                    historyRequests.delete(requestId);
                                    setTimeout(() => { if (socket.value === connection && options.currentPageId.value === request.pageId) requestPageHistory(connection, request.pageId); }, 2000);
                                }
                            }).catch(() => {
                                if (!active()) return;
                                cancelHistory();
                                setTimeout(() => { if (socket.value === connection && options.currentPageId.value === request.pageId) requestPageHistory(connection, request.pageId); }, 2000);
                            });
							return;
						}
                        if (msg.type === "init-meta" || msg.type === "delta-replay-meta") {
                            cancelHistory();
                            historyFlow = Array.isArray(msg.data?.capabilities) && msg.data.capabilities.includes("page-history-flow-v1");
                            sceneAppendBinary = import.meta.env.VITE_SCENE_APPEND_BINARY !== "0" && Array.isArray(msg.data?.capabilities) && msg.data.capabilities.includes("scene-append-v2-binary");
							sceneBatchV1 = Array.isArray(msg.data?.capabilities) && msg.data.capabilities.includes("scene-batch-v1");
							sceneTextBoxV1 = Array.isArray(msg.data?.capabilities) && msg.data.capabilities.includes("scene-text-box-v1");
                        }

						if (labEnabled()) {
							labMark(LAB_MARK_WS_MESSAGE, {
								type: typeof msg?.type === "string" ? msg.type : "unknown",
							});
						}

						if (msg.type === "init-meta" && typeof window !== "undefined") {
							snapshotPending = true;
							snapshotGeneration += 1;
							initLocalCommands = Array.from(pendingSceneOperations.values()).flatMap(data => (data as OutgoingPayload).commands ?? ((data as OutgoingPayload).cmd ? [(data as OutgoingPayload).cmd!] : [])).map(normalizeCommandFromProtocol);
							lastRoomSeq = 0;
							appliedSequences.clear();
							(window as Window & { __aeviaInitStreamStartedAt?: number }).__aeviaInitStreamStartedAt =
								performance.now();
						}

						if (msg.type === "init-render-chunk-meta") {
							pendingRenderBinaryChunk = {
								kind: "init",
								meta: (msg.data ?? {}) as InitRenderChunkMetaPayload,
							};
						} else if (msg.type === "page-change-render-chunk-meta") {
							pendingRenderBinaryChunk = {
								kind: "page-change",
								meta: (msg.data ?? {}) as PageChangeRenderChunkMetaPayload,
							};
						}

						emitHook("collab:message", { type: msg.type, payload: msg.data });
						if (msg.type === "server-pressure") {
							applyServerPressurePolicy(msg.data);
							return;
						}
							if (msg.type === "apg.state.changed") {
								options.onApgStateChanged?.(msg.data);
								return;
							}
							if (msg.type === "apg-ephemeral") {
								options.onApgEphemeral?.(msg.data);
								return;
							}
						if (msg.type === "server.draining") {
							handleServerDraining();
							return;
						}
						if (msg.type === "session.replaced") {
							isIntentionalClose.value = true;
							markReconnectFailed("此账号已在其他设备进入房间，请返回首页重新进入。");
							connection.close();
							return;
						}
						if (msg.type === "access.revoked") {
							isIntentionalClose.value = true;
							markReconnectFailed("你已离开房间或访问权限已被房主移除。");
							connection.close();
							return;
						}
						if (msg.type === "role.current" && typeof msg.data?.role === "string") {
							options.onRoomRoleChanged?.(msg.data.role);
							return;
						}
						if (msg.type === "role.changed" && typeof msg.data?.role === "string") {
							options.onRoomRoleChanged?.(msg.data.role);
							toast.info(msg.data.role === "owner" ? "你已成为房主" : msg.data.role === "viewer" ? "房主已将你设为只读者" : "房间角色已更新为编辑者");
							return;
						}
						if (msg.type === "scene-batch" && Array.isArray(msg.data?.commands)) {
							const apply = () => { for (const cmd of msg.data.commands) dispatcher.handleMessage({ type: "push-cmd", pushType: "normal", data: { ...msg.data, cmd } }); };
							if (options.batchSceneUpdates) options.batchSceneUpdates(apply); else apply();
							if (enableDeltaReplay) updateLastRoomSeq(msg.data);
							return;
						}
						if (msg.type === "resync.required") {
							handleResyncRequired(msg.data);
							return;
						}
						const completesActivePage = msg.type === "page-change-complete" && Number(msg.data?.requestId) === options.getActivePageChangeRequestId?.();
						dispatcher.handleMessage(msg);
						if (completesActivePage) void options.confirmInitScene?.();
						if (msg.type === "page-change-complete" || msg.type === "delta-replay-complete") requestPageHistory(connection, options.currentPageId.value);
						if (msg.type === "ack.accepted" || msg.type === "op-rejected") {
							if (msg.type === "op-rejected" && msg.data?.code === "PLUGIN_DISABLED") options.onPluginDisabled?.();
							const id = msg.data?.opId ?? msg.data?.cmdId;
							const pending = typeof id === "string" ? pendingSceneOperations.get(id) as OutgoingPayload | undefined : undefined;
							if (msg.type === "op-rejected" && pending?.commands) {
								for (const command of pending.commands) options.cancelRejectedLocalCommand?.(command.id);
								const rejected = new Set(pending.commands.map(command => command.id));
								initLocalCommands = initLocalCommands.filter(command => !rejected.has(command.id));
							}
							if (typeof id === "string" && pendingSceneOperations.delete(id)) void queuePendingStore(async () => { if (pendingStore) await pendingStore.delete(id); });
							if (msg.type === "op-rejected" && typeof id === "string") initLocalCommands = initLocalCommands.filter((command) => command.id !== id);
						}
						if (msg.type === "delta-replay-complete") {
							options.onInitialSceneReady?.();
							retryPendingSceneOperations();
						}
						if (enableDeltaReplay && (msg.type === "push-cmd" || msg.type === "ack.accepted" || msg.type === "ack.committed" || msg.type === "cmd-page-add" || msg.type === "delete-cmd" || msg.type === "undo-cmd" || msg.type === "redo-cmd")) updateLastRoomSeq(msg.data);
						return;
					}

					if (event.data instanceof ArrayBuffer) {
						if (hasRealtimeBinaryMagic(event.data)) {
							const msg = decodeRealtimeBinaryMessage(event.data);
							if (labEnabled()) {
								labMark(LAB_MARK_WS_MESSAGE, { type: msg.type });
							}
							emitHook("collab:message", { type: msg.type, payload: msg.data });
							dispatcher.handleMessage(msg);
							if (enableDeltaReplay) updateLastRoomSeq(msg.data);
							return;
						}

						if (!pendingRenderBinaryChunk) {
							console.error(
								"[WebSocket Message Error]: Received render binary frame without pending meta."
							);
							return;
						}

						const pendingChunk = pendingRenderBinaryChunk;
						pendingRenderBinaryChunk = null;
						if (labEnabled()) {
							labMark(LAB_MARK_WS_MESSAGE, {
								type: pendingChunk.kind === "init"
									? "init-render-binary-chunk"
									: "page-change-render-binary-chunk",
							});
						}
						options.appendInitRenderBinaryChunk?.(pendingChunk.meta, event.data);
						if (pendingChunk.kind === "init") {
							dispatcher.handleInitRenderChunkBinary(pendingChunk.meta);
							return;
						}
						dispatcher.handlePageChangeRenderChunkBinary(pendingChunk.meta);
						return;
					}

					console.error(
						"[WebSocket Message Error]: Unsupported WebSocket payload type.",
						event.data
					);
				} catch (error) {
					lastRoomSeq = 0;
					appliedSequences.clear();
					socket.value?.close();
					console.error(
						"[WebSocket Message Error]: Failed to parse or process message.",
						error,
						event.data
					);
				}
			};

			connection.onclose = () => {
				if (socket.value !== connection) return;
				dispatcher.clearInitCompletionTimer();
				pendingRenderBinaryChunk = null;
                sceneAppendBinary = false;
				sceneTextBoxV1 = false;
				resetCollabPressurePolicy();
				clearSessionRenewTimer();
				socket.value = null;
				cancelHistory();
				if (isIntentionalClose.value) return;
				scheduleReconnect();
			};

			connection.onerror = (error) => {
				if (socket.value !== connection) return;
				console.error("WebSocket error:", error);
			};
		} catch (error) {
			console.error("Failed to connect to WebSocket:", error);
			if (!options.reconnectFailed.value) {
				toast.error("服务器连接失败");
			}
			socket.value = null;
			scheduleReconnect();
		} finally {
			connectionPending = false;
		}
	};

	return {
		socket,
		isIntentionalClose,
		isReconnecting,
		reconnectCount,
		MAX_RECONNECT,
		getRecoveryRoomSeq: () => lastRoomSeq,
		isPageHistoryReady: (pageId: number) => historyReadyPages.value.has(pageId),
		send,
		openMemberList,
		connect,
		disconnect,
		retryReconnect,
		handleRenderWorkerFailure,
		doReconnect,
	};
};
