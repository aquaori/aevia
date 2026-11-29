// File role: remote collaboration handlers for presence, cursors, selections, and member state.
import { toast } from "vue-sonner";
import type { CollabIncomingMessage, CollabMessageDispatcherOptions } from "./collabDispatcherTypes";
import { protocolPageToState } from "@collaborative-whiteboard/shared";

export const createCollabPresenceHandlers = (options: CollabMessageDispatcherOptions) => {
	let cursorFlushFrameId: number | null = null;
	const pendingCursorUpdates = new Map<
		string,
		{
			userId: string;
			userName: string;
			x: number;
			y: number;
			pageId: number;
			color: string;
			lastUpdate: number;
		}
	>();

	const cursorColors = [
		"#ef4444",
		"#f97316",
		"#f59e0b",
		"#84cc16",
		"#10b981",
		"#06b6d4",
		"#3b82f6",
		"#6366f1",
		"#8b5cf6",
		"#d946ef",
		"#f43f5e",
	] as const;

	const getCursorColor = (value: string): string => {
		if (!value) return cursorColors[0] ?? "#ef4444";
		let hash = 0;
		for (let index = 0; index < value.length; index++) {
			hash = value.charCodeAt(index) + ((hash << 5) - hash);
		}
		const colorIndex = Math.abs(hash) % cursorColors.length;
		return cursorColors[colorIndex] ?? cursorColors[0] ?? "#ef4444";
	};

	const flushPendingCursorUpdates = () => {
		cursorFlushFrameId = null;
		if (pendingCursorUpdates.size === 0) return;

		pendingCursorUpdates.forEach((cursor, userId) => {
			options.remoteCursors.value.set(userId, cursor);
		});
		pendingCursorUpdates.clear();
	};

	const scheduleCursorFlush = () => {
		if (cursorFlushFrameId !== null) {
			return;
		}

		cursorFlushFrameId = window.requestAnimationFrame(() => {
			flushPendingCursorUpdates();
		});
	};

	const handleOnlineCountChange = (msg: CollabIncomingMessage) => {
		options.onlineCount.value = msg.data.onlineCount;
		if (msg.data.userId !== options.userId.value) {
			const action = msg.data.type === "join" ? "加入了房间" : "离开了房间";
			// A burst of joins/leaves updates one notice instead of mounting N toasts.
			toast.info(`${msg.data.userName} ${action}`, { id: "room-presence" });
		}

		const { userId: changedUserId, userName: changedUserName, type } = msg.data;
		if (type === "join") {
			const exists = options.memberList.value.some((member) => member[0] === changedUserId);
			if (!exists) {
				options.memberList.value.push([changedUserId, changedUserName]);
			}
			return;
		}

		if (type === "leave") {
			options.memberList.value = options.memberList.value.filter(
				(member) => member[0] !== changedUserId
			);
		}
	};

	const handleMouseMove = (msg: CollabIncomingMessage) => {
		const { userId, userName, x, y, pageId } = msg.data;
		const resolvedUserName =
			userName ||
			options.memberList.value.find((member) => member[0] === userId)?.[1] ||
			userId;
		pendingCursorUpdates.set(userId, {
			userId,
			userName: resolvedUserName,
			x,
			y,
			pageId: protocolPageToState(pageId),
			color: getCursorColor(userId),
			lastUpdate: Date.now(),
		});
		scheduleCursorFlush();
	};

	const handleMemberList = (msg: CollabIncomingMessage) => {
		options.memberList.value = msg.data.memberList || [];
	};

	const handleMouseLeave = (msg: CollabIncomingMessage) => {
		const { userId } = msg.data;
		pendingCursorUpdates.delete(userId);
		options.remoteCursors.value.delete(userId);
		options.remoteSelectionRects.value.delete(userId);
	};

	const handleBoxSelection = (msg: CollabIncomingMessage) => {
		const { userId, rect } = msg.data;
		if (rect) {
			options.remoteSelectionRects.value.set(userId, rect);
			return;
		}
		options.remoteSelectionRects.value.delete(userId);
	};

	return {
		handleOnlineCountChange,
		handleMouseMove,
		handleMemberList,
		handleMouseLeave,
		handleBoxSelection,
	};
};
