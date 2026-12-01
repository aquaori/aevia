// File role: page-facing command controller that wraps local command actions and user feedback.
import { toast } from "vue-sonner";
import type { Ref } from "vue";
import type { Command } from "@collaborative-whiteboard/shared";
import { useRoomSessionEmitHook } from "../service/roomSessionContext";

interface LocalCommandServiceLike {
	pushBatch?: (commands: Partial<Command>[]) => { ok: boolean; error?: string; command?: Command };
	pushCommand: (cmdPartial: Partial<Command>) => { ok: boolean; error?: string; command?: Command };
	undo: () => { ok: boolean; error?: string; command?: Command };
	redo: () => { ok: boolean; error?: string; command?: Command };
	clearCanvas: () => { ok: boolean; error?: string; notice?: string; command?: Command };
}

interface RoomCommandControllerOptions {
	localCommandService: LocalCommandServiceLike;
	activeMenu: Ref<"pen" | "eraser" | "color" | "more" | "plugins" | null>;
}

export const createRoomCommandController = (options: RoomCommandControllerOptions) => {
	const emitHook = useRoomSessionEmitHook();
	const pushCommand = (cmdPartial: Partial<Command>) => {
		emitHook("command:before-apply", {
			command: cmdPartial as Command,
			source: "local",
		});
		const result = options.localCommandService.pushCommand(cmdPartial);
		if (!result.ok && result.error) {
			toast.error(result.error);
			return result;
		}
		if (result.command) {
			emitHook("command:applied", {
				command: result.command,
				source: "local",
			});
		}
		return result;
	};

	const undo = () => {
		const result = options.localCommandService.undo();
		if (!result.ok && result.error) {
			toast.error(result.error);
		}
	};

	const redo = () => {
		const result = options.localCommandService.redo();
		if (!result.ok && result.error) {
			toast.error(result.error);
		}
	};

	const clearCanvas = () => {
		emitHook("command:before-apply", {
			command: {
				type: "clear",
			} as Command,
			source: "local",
		});
		const result = options.localCommandService.clearCanvas();
		if (!result.ok && result.error) {
			toast.error(result.error);
			return;
		}
		if (result.notice) {
			toast.info(result.notice);
		}
		if (result.command) {
			emitHook("command:applied", {
				command: result.command,
				source: "local",
			});
		}
		options.activeMenu.value = null;
	};

	return {
		pushCommand,
		pushBatch: (commands: Partial<Command>[]) => {
			for (const command of commands) emitHook("command:before-apply", { command: command as Command, source: "local" });
			const result = options.localCommandService.pushBatch?.(commands) ?? { ok: false, error: "批次提交不可用。" };
			if (result.ok) for (const command of commands) emitHook("command:applied", { command: command as Command, source: "local" });
			else if (result.error) toast.error(result.error);
			return result;
		},
		undo,
		redo,
		clearCanvas,
	};
};

