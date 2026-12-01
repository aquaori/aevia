// File role: top-level editor controller for tool switching, color changes, and transform finalization.
import type { Ref } from "vue";
import type { EditorTool } from "@collaborative-whiteboard/shared";
import type { InteractionMode, TransformAnimState } from "../states/roomInteractionState";
import { useRoomSessionEmitHook } from "../service/roomSessionContext";

type Tool = EditorTool;
type ActiveMenu = "pen" | "eraser" | "color" | "more" | "plugins" | null;

interface PointerControllerLike {
	setTool: (tool: Tool) => void;
	setColor: (color: string) => void;
	finalizeDrop: () => void;
}

interface RoomEditorControllerOptions {
	canSelectTool?: (tool: Tool) => boolean;
	pointerController: Ref<PointerControllerLike | null>;
	currentTool: Ref<Tool>;
	currentColor: Ref<string>;
	currentBrushOpacity: Ref<number | undefined>;
	activeMenu: Ref<ActiveMenu>;
	transformingCmdIds: Ref<Set<string>>;
	transformAnim: Ref<TransformAnimState | null>;
	renderCanvas: () => void;
	selectionRect: Ref<{ x: number; y: number; w: number; h: number } | null>;
	interactionMode: Ref<InteractionMode>;
}

export const createRoomEditorController = (options: RoomEditorControllerOptions) => {
	const emitHook = useRoomSessionEmitHook();
	const setTool = (tool: Tool) => {
		if (options.canSelectTool && !options.canSelectTool(tool)) return;
		if (tool === "pen" || tool === "pencil" || tool === "highlighter") {
			options.currentBrushOpacity.value = undefined;
		}
		if (options.pointerController.value) {
			options.pointerController.value.setTool(tool);
			emitHook("tool:changed", { tool });
			return;
		}
		options.currentTool.value = tool;
		options.activeMenu.value = null;
		if (tool !== "cursor") {
			options.selectionRect.value = null;
			options.interactionMode.value = "none";
		}
		emitHook("tool:changed", { tool });
	};

	const setColor = (color: string) => {
		if (options.pointerController.value) {
			options.pointerController.value.setColor(color);
			return;
		}
		options.currentColor.value = color;
		options.activeMenu.value = null;
	};

	const finalizeDrop = () => {
		if (options.pointerController.value) {
			options.pointerController.value.finalizeDrop();
			return;
		}
		options.transformingCmdIds.value.clear();
		options.transformAnim.value = null;
		options.renderCanvas();
	};

	return {
		setTool,
		setColor,
		finalizeDrop,
	};
};

