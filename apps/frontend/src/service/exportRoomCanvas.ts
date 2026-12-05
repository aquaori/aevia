// File role: renders, crops, encodes (PNG/JPEG/WebP/Markdown), and optionally ZIP-archives whiteboard pages for APG export studio.
import type { Command } from "@collaborative-whiteboard/shared";
import { SceneEngine } from "../scene/sceneEngine";

export type ExportVisualStyle = "raw" | "transparent" | "studio-card" | "blueprint";
export type ExportImageFormat = "png" | "jpeg" | "webp";

export interface NormalizedCropRect {
	x: number;
	y: number;
	w: number;
	h: number;
}

export interface ExportRoomCanvasOptions {
	sourceCanvas: HTMLCanvasElement;
	style: ExportVisualStyle;
	roomId: string;
	roomName: string;
	pageNumber: number;
	crop?: NormalizedCropRect | null;
	scale?: 1 | 2 | 3;
	format?: ExportImageFormat;
	quality?: number;
}

const drawRoundedRect = (
	ctx: CanvasRenderingContext2D,
	x: number,
	y: number,
	w: number,
	h: number,
	r: number
) => {
	ctx.beginPath();
	ctx.moveTo(x + r, y);
	ctx.lineTo(x + w - r, y);
	ctx.quadraticCurveTo(x + w, y, x + w, y + r);
	ctx.lineTo(x + w, y + h - r);
	ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
	ctx.lineTo(x + r, y + h);
	ctx.quadraticCurveTo(x, y + h, x, y + h - r);
	ctx.lineTo(x, y + r);
	ctx.quadraticCurveTo(x, y, x + r, y);
	ctx.closePath();
};

export const renderPageToCanvas = (
	commands: Command[],
	pageId: number,
	logicalWidth: number,
	logicalHeight: number,
	scale: 1 | 2 | 3 = 1
): HTMLCanvasElement => {
	const canvas = document.createElement("canvas");
	canvas.width = Math.max(1, Math.round(logicalWidth * scale));
	canvas.height = Math.max(1, Math.round(logicalHeight * scale));
	const ctx = canvas.getContext("2d");
	if (!ctx) return canvas;
	ctx.save();
	ctx.setTransform(scale, 0, 0, scale, 0, 0);
	ctx.clearRect(0, 0, logicalWidth, logicalHeight);
	const engine = new SceneEngine();
	const pageCmds = commands.filter((c) => (c.pageId ?? 0) === pageId);
	engine.rebuildFromCommands(pageCmds, pageId);
	engine.renderFull(ctx, logicalWidth, logicalHeight);
	ctx.restore();
	return canvas;
};

export const renderRoomCanvasExport = (options: ExportRoomCanvasOptions): HTMLCanvasElement => {
	const { sourceCanvas, style, roomId, roomName, pageNumber, crop } = options;
	const fullW = Math.max(1, sourceCanvas.width);
	const fullH = Math.max(1, sourceCanvas.height);

	const sx = crop ? Math.max(0, Math.min(fullW - 1, Math.round(crop.x * fullW))) : 0;
	const sy = crop ? Math.max(0, Math.min(fullH - 1, Math.round(crop.y * fullH))) : 0;
	const srcW = crop ? Math.max(16, Math.min(fullW - sx, Math.round(crop.w * fullW))) : fullW;
	const srcH = crop ? Math.max(16, Math.min(fullH - sy, Math.round(crop.h * fullH))) : fullH;

	if (style === "raw" || style === "transparent") {
		const out = document.createElement("canvas");
		out.width = srcW;
		out.height = srcH;
		const ctx = out.getContext("2d");
		if (ctx) {
			ctx.imageSmoothingEnabled = true;
			ctx.imageSmoothingQuality = "high";
			if (style === "raw" || options.format === "jpeg") {
				ctx.fillStyle = "#ffffff";
				ctx.fillRect(0, 0, srcW, srcH);
			}
			ctx.drawImage(sourceCanvas, sx, sy, srcW, srcH, 0, 0, srcW, srcH);
		}
		return out;
	}

	const pad = Math.round(Math.min(srcW, srcH) * 0.055);
	const footerH = Math.round(Math.max(44, srcH * 0.068));
	const out = document.createElement("canvas");
	out.width = srcW + pad * 2;
	out.height = srcH + pad * 2 + footerH;
	const ctx = out.getContext("2d");
	if (!ctx) return out;

	const dateLabel = new Date().toISOString().slice(0, 10);
	const titleText = `${roomName || "Aevia 画室"} · #${roomId} · 第 ${pageNumber} 页`;

	if (style === "studio-card") {
		ctx.fillStyle = "#f1f5f9";
		ctx.fillRect(0, 0, out.width, out.height);

		ctx.save();
		ctx.shadowColor = "rgba(15, 23, 42, 0.14)";
		ctx.shadowBlur = Math.round(pad * 0.85);
		ctx.shadowOffsetY = Math.round(pad * 0.28);
		drawRoundedRect(ctx, pad, pad, srcW, srcH + footerH, 22);
		ctx.fillStyle = "#fbfaf6";
		ctx.fill();
		ctx.restore();

		ctx.save();
		drawRoundedRect(ctx, pad, pad, srcW, srcH + footerH, 22);
		ctx.clip();

		ctx.fillStyle = "rgba(148, 163, 184, 0.35)";
		const step = Math.max(20, Math.round(srcW / 44));
		for (let y = pad + step; y < pad + srcH; y += step) {
			for (let x = pad + step; x < pad + srcW; x += step) {
				ctx.beginPath();
				ctx.arc(x, y, 1.35, 0, Math.PI * 2);
				ctx.fill();
			}
		}

		const ribbon = ctx.createLinearGradient(pad, pad, pad + srcW, pad);
		ribbon.addColorStop(0, "#2563eb");
		ribbon.addColorStop(0.38, "#7c3aed");
		ribbon.addColorStop(0.72, "#ec4899");
		ribbon.addColorStop(1, "#f59e0b");
		ctx.fillStyle = ribbon;
		ctx.fillRect(pad, pad, srcW, 6);

		ctx.drawImage(sourceCanvas, sx, sy, srcW, srcH, pad, pad, srcW, srcH);

		const footerY = pad + srcH;
		ctx.fillStyle = "rgba(255, 255, 255, 0.88)";
		ctx.fillRect(pad, footerY, srcW, footerH);
		ctx.strokeStyle = "rgba(226, 232, 240, 0.9)";
		ctx.lineWidth = 1;
		ctx.beginPath();
		ctx.moveTo(pad, footerY);
		ctx.lineTo(pad + srcW, footerY);
		ctx.stroke();

		const fontSize = Math.max(12, Math.round(footerH * 0.3));
		ctx.font = `700 ${fontSize}px system-ui, -apple-system, sans-serif`;
		ctx.fillStyle = "#334155";
		ctx.textBaseline = "middle";
		ctx.fillText(titleText, pad + 20, footerY + footerH / 2);

		ctx.font = `600 ${Math.round(fontSize * 0.85)}px ui-monospace, monospace`;
		ctx.fillStyle = "#94a3b8";
		ctx.textAlign = "right";
		ctx.fillText(`Aevia Studio · ${dateLabel}`, pad + srcW - 20, footerY + footerH / 2);
		ctx.restore();
		return out;
	}

	// Blueprint style
	ctx.fillStyle = "#0e2747";
	ctx.fillRect(0, 0, out.width, out.height);

	const minor = Math.max(20, Math.round(srcW / 40));
	ctx.strokeStyle = "rgba(125, 211, 252, 0.12)";
	ctx.lineWidth = 1;
	for (let x = pad; x <= pad + srcW; x += minor) {
		ctx.beginPath();
		ctx.moveTo(x, pad);
		ctx.lineTo(x, pad + srcH + footerH);
		ctx.stroke();
	}
	for (let y = pad; y <= pad + srcH + footerH; y += minor) {
		ctx.beginPath();
		ctx.moveTo(pad, y);
		ctx.lineTo(pad + srcW, y);
		ctx.stroke();
	}

	ctx.strokeStyle = "rgba(186, 230, 253, 0.55)";
	ctx.lineWidth = 2;
	ctx.strokeRect(pad, pad, srcW, srcH + footerH);

	ctx.save();
	if ("filter" in ctx) {
		ctx.filter = "invert(1) hue-rotate(180deg) brightness(1.18) contrast(1.15)";
	}
	ctx.drawImage(sourceCanvas, sx, sy, srcW, srcH, pad, pad, srcW, srcH);
	ctx.restore();

	const footerY = pad + srcH;
	ctx.strokeStyle = "rgba(186, 230, 253, 0.45)";
	ctx.lineWidth = 1.5;
	ctx.beginPath();
	ctx.moveTo(pad, footerY);
	ctx.lineTo(pad + srcW, footerY);
	ctx.stroke();

	const fontSize = Math.max(12, Math.round(footerH * 0.28));
	ctx.font = `700 ${fontSize}px ui-monospace, monospace`;
	ctx.fillStyle = "#bae6fd";
	ctx.textBaseline = "middle";
	ctx.fillText(`BLUEPRINT // ${titleText}`, pad + 18, footerY + footerH / 2);
	ctx.textAlign = "right";
	ctx.fillStyle = "rgba(186, 230, 253, 0.72)";
	ctx.fillText(`REV ${dateLabel} · AEVIA`, pad + srcW - 18, footerY + footerH / 2);

	return out;
};

const canvasToUint8Array = async (
	canvas: HTMLCanvasElement,
	format: ExportImageFormat,
	quality: number
): Promise<Uint8Array> => {
	const mime = format === "jpeg" ? "image/jpeg" : format === "webp" ? "image/webp" : "image/png";
	const dataUrl = canvas.toDataURL(mime, quality);
	const base64 = dataUrl.split(",")[1] ?? "";
	const bin = atob(base64);
	const bytes = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
	return bytes;
};

// Minimal, standard zero-dependency store-mode PKZIP builder for multi-page export.
const CRC_TABLE = (() => {
	const table = new Uint32Array(256);
	for (let i = 0; i < 256; i += 1) {
		let c = i;
		for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
		table[i] = c >>> 0;
	}
	return table;
})();

const crc32 = (bytes: Uint8Array): number => {
	let crc = 0xffffffff;
	for (let i = 0; i < bytes.length; i += 1) {
		crc = CRC_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
	}
	return (crc ^ 0xffffffff) >>> 0;
};

export const buildZipArchive = (files: { name: string; data: Uint8Array }[]): Blob => {
	const enc = new TextEncoder();
	const localChunks: Uint8Array[] = [];
	const centralChunks: Uint8Array[] = [];
	let offset = 0;

	for (const file of files) {
		const nameBytes = enc.encode(file.name);
		const crc = crc32(file.data);
		const size = file.data.length;

		const localHeader = new Uint8Array(30 + nameBytes.length);
		const lv = new DataView(localHeader.buffer);
		lv.setUint32(0, 0x04034b50, true);
		lv.setUint16(4, 20, true);
		lv.setUint16(6, 0x0800, true);
		lv.setUint16(8, 0, true);
		lv.setUint32(14, crc, true);
		lv.setUint32(18, size, true);
		lv.setUint32(22, size, true);
		lv.setUint16(26, nameBytes.length, true);
		localHeader.set(nameBytes, 30);
		localChunks.push(localHeader, file.data);

		const centralHeader = new Uint8Array(46 + nameBytes.length);
		const cv = new DataView(centralHeader.buffer);
		cv.setUint32(0, 0x02014b50, true);
		cv.setUint16(4, 20, true);
		cv.setUint16(6, 20, true);
		cv.setUint16(8, 0x0800, true);
		cv.setUint16(10, 0, true);
		cv.setUint32(16, crc, true);
		cv.setUint32(20, size, true);
		cv.setUint32(24, size, true);
		cv.setUint16(28, nameBytes.length, true);
		cv.setUint32(42, offset, true);
		centralHeader.set(nameBytes, 46);
		centralChunks.push(centralHeader);

		offset += localHeader.length + size;
	}

	const centralSize = centralChunks.reduce((sum, c) => sum + c.length, 0);
	const eocd = new Uint8Array(22);
	const ev = new DataView(eocd.buffer);
	ev.setUint32(0, 0x06054b50, true);
	ev.setUint16(8, files.length, true);
	ev.setUint16(10, files.length, true);
	ev.setUint32(12, centralSize, true);
	ev.setUint32(16, offset, true);

	return new Blob([...localChunks, ...centralChunks, eocd] as BlobPart[], { type: "application/zip" });
};

export const triggerBlobDownload = (blob: Blob, filename: string) => {
	const url = URL.createObjectURL(blob);
	const link = document.createElement("a");
	link.href = url;
	link.download = filename;
	link.click();
	setTimeout(() => URL.revokeObjectURL(url), 1500);
};

export const exportRoomCanvasPng = (options: ExportRoomCanvasOptions): { filename: string; width: number; height: number } => {
	const format = options.format ?? "png";
	const quality = options.quality ?? 0.92;
	const rendered = renderRoomCanvasExport(options);
	const suffix = options.style === "raw" ? "raw" : options.style;
	const ext = format === "jpeg" ? "jpg" : format;
	const filename = `aevia-${options.roomId || "board"}-p${options.pageNumber}-${suffix}.${ext}`;
	const mime = format === "jpeg" ? "image/jpeg" : format === "webp" ? "image/webp" : "image/png";
	const link = document.createElement("a");
	link.download = filename;
	link.href = rendered.toDataURL(mime, quality);
	link.click();
	return { filename, width: rendered.width, height: rendered.height };
};

export const exportPagesBundle = async (params: {
	commands: Command[];
	pageIds: number[];
	logicalWidth: number;
	logicalHeight: number;
	style: ExportVisualStyle;
	format: ExportImageFormat;
	quality: number;
	scale: 1 | 2 | 3;
	crop?: NormalizedCropRect | null;
	roomId: string;
	roomName: string;
}): Promise<{ filename: string; count: number }> => {
	const ext = params.format === "jpeg" ? "jpg" : params.format;
	const suffix = params.style === "raw" ? "raw" : params.style;
	const files: { name: string; data: Uint8Array }[] = [];

	for (const pageId of params.pageIds) {
		const base = renderPageToCanvas(params.commands, pageId, params.logicalWidth, params.logicalHeight, params.scale);
		const styled = renderRoomCanvasExport({
			sourceCanvas: base,
			style: params.style,
			roomId: params.roomId,
			roomName: params.roomName,
			pageNumber: pageId + 1,
			crop: params.crop,
			format: params.format,
			quality: params.quality,
		});
		const data = await canvasToUint8Array(styled, params.format, params.quality);
		files.push({ name: `aevia-${params.roomId || "board"}-p${pageId + 1}-${suffix}.${ext}`, data });
	}

	if (files.length === 1) {
		const mime = params.format === "jpeg" ? "image/jpeg" : params.format === "webp" ? "image/webp" : "image/png";
		triggerBlobDownload(new Blob([files[0]!.data as BlobPart], { type: mime }), files[0]!.name);
		return { filename: files[0]!.name, count: 1 };
	}

	const zipName = `aevia-${params.roomId || "board"}-${files.length}pages-${suffix}.zip`;
	triggerBlobDownload(buildZipArchive(files), zipName);
	return { filename: zipName, count: files.length };
};

export const buildPagesMarkdownSummary = (commands: Command[], pageIds: number[], roomName: string, roomId: string): string => {
	const lines: string[] = [`# ${roomName || "Aevia 白板"} (#${roomId}) 文字与便签纪要`, ""];
	let total = 0;
	for (const pageId of pageIds) {
		const engine = new SceneEngine();
		engine.rebuildFromCommands(commands.filter((c) => (c.pageId ?? 0) === pageId), pageId);
		const seenIds = new Set<string>();
		const pageItems: { kind: "text" | "sticky"; text: string }[] = [];
		for (const item of engine.getRenderIR().items) {
			const elId = item.atom.elementId;
			if (seenIds.has(elId)) continue;
			seenIds.add(elId);
			const editorState = engine.getTextEditorState(elId);
			if (!editorState) continue;
			const text = editorState.characters.map((c) => c.grapheme).join("").trim();
			if (!text) continue;
			const kind = editorState.descriptor.elementKind === "sticky" ? "sticky" : "text";
			pageItems.push({ kind, text });
		}
		if (pageItems.length === 0) continue;
		lines.push(`## 第 ${pageId + 1} 页`, "");
		for (const entry of pageItems) {
			total += 1;
			const tag = entry.kind === "sticky" ? "📝 [便签]" : "🔤 [文字]";
			lines.push(`- ${tag} ${entry.text.replace(/\r?\n/g, " / ")}`);
		}
		lines.push("");
	}
	if (total === 0) {
		lines.push("> 所选页面暂无文字或便签内容。", "");
	}
	return lines.join("\n");
};
