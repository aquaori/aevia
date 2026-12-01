import type { EditorTool } from "@collaborative-whiteboard/shared";
import type { ApgCatalog } from "./apgCatalog";

export const nativeToolPlugin = (tool: EditorTool): string => {
	if (["pen", "pencil", "highlighter"].includes(tool)) return "aevia.native-brushes";
	if (["eraser", "object-eraser"].includes(tool)) return "aevia.native-eraser";
	if (["text", "sticky"].includes(tool)) return "aevia.native-text";
	if (tool === "sticker") return "aevia.native-stickers";
	return "aevia.native-shapes";
};

/** Only the deployment catalog enables native input. Personal settings cannot grant it. */
export const isNativeToolEnabled = (catalog: ApgCatalog, tool: EditorTool, sticker?: string): boolean =>
	tool === "cursor" || catalog.plugins.some(({ manifest }) => manifest.id === nativeToolPlugin(tool) && manifest.scope === "system" &&
		manifest.contributes.tools?.some(entry => entry.base === tool && (tool !== "sticker" || entry.sticker === sticker)));
