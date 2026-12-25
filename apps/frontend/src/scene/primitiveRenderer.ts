// File role: the single Canvas2D executor for all built-in primitive recipes.
import type { AffineMatrix, QuantizedInterval, StrokePattern } from "@collaborative-whiteboard/shared";
import { ERASE_PARAMETER_MAX, mergeQuantizedIntervals } from "./eraseGeometry";
import { matrixScale, transformPoint } from "./matrix";
import type { QuadraticAtom, RenderAtom } from "./sceneTypes";
import { sceneImage } from "./imageResources";

type DrawingContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const pencilPatterns = new WeakMap<DrawingContext, Map<string, CanvasPattern>>();
const pencilPattern = (ctx: DrawingContext, color: string) => {
	let patterns = pencilPatterns.get(ctx);
	if (!patterns) { patterns = new Map(); pencilPatterns.set(ctx, patterns); }
	const cached = patterns.get(color);
	if (cached) return cached;
	const canvas = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(32, 32) : document.createElement("canvas");
	canvas.width = 32;
	canvas.height = 32;
	const texture = canvas.getContext("2d") as DrawingContext | null;
	if (!texture) return null;
	texture.fillStyle = color;
	let seed = 1234567;
	for (let y = 0; y < 32; y += 1) for (let x = 0; x < 32; x += 1) {
		seed = Math.imul(seed ^ (seed >>> 13), 16777619);
		texture.globalAlpha = 0.35 + ((seed >>> 24) / 255) * 0.55;
		texture.fillRect(x, y, 1, 1);
	}
	const pattern = ctx.createPattern(canvas, "repeat");
	if (pattern) patterns.set(color, pattern);
	return pattern;
};

const dashFor = (pattern: StrokePattern | undefined, width: number) => {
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

const styleContext = (ctx: DrawingContext, atom: RenderAtom, matrix: AffineMatrix) => {
	ctx.globalCompositeOperation =
		atom.toolId === "eraser"
			? "destination-out"
			: atom.toolId === "highlighter"
				? "multiply"
				: "source-over";
	ctx.globalAlpha =
		atom.style.opacity ??
		(atom.toolId === "highlighter" ? 0.32 : atom.toolId === "pencil" ? 0.78 : 1);
	ctx.strokeStyle = atom.style.color;
	ctx.fillStyle = atom.style.fillColor ?? atom.style.color;
	ctx.lineCap = atom.toolId === "highlighter" ? "butt" : "round";
	ctx.lineJoin = "round";
	ctx.lineWidth = (atom.toolId === "sticky" ? 1.25 : "width" in atom ? atom.width : atom.style.size) * matrixScale(matrix);
	ctx.setLineDash(atom.toolId === "sticky" ? [] : dashFor(atom.style.strokePattern, ctx.lineWidth));
};

const splitQuadratic = (atom: QuadraticAtom, start: number, end: number) => {
	const point = (t: number) => {
		const inverse = 1 - t;
		return {
			x: inverse * inverse * atom.fromX + 2 * inverse * t * atom.viaX + t * t * atom.toX,
			y: inverse * inverse * atom.fromY + 2 * inverse * t * atom.viaY + t * t * atom.toY,
		};
	};
	const derivative = (t: number) => ({
		x: 2 * (1 - t) * (atom.viaX - atom.fromX) + 2 * t * (atom.toX - atom.viaX),
		y: 2 * (1 - t) * (atom.viaY - atom.fromY) + 2 * t * (atom.toY - atom.viaY),
	});
	const from = point(start);
	const to = point(end);
	const tangent = derivative(start);
	const control = {
		x: from.x + (tangent.x * (end - start)) / 2,
		y: from.y + (tangent.y * (end - start)) / 2,
	};
	return { from, control, to };
};

const visibleIntervals = (erased: QuantizedInterval[] | undefined) => {
	if (!erased || erased.length === 0) return [{ start: 0, end: 1 }];
	const merged = mergeQuantizedIntervals(erased);
	const visible: Array<{ start: number; end: number }> = [];
	let cursor = 0;
	for (const interval of merged) {
		const start = interval.start / ERASE_PARAMETER_MAX;
		const end = interval.end / ERASE_PARAMETER_MAX;
		if (start > cursor) visible.push({ start: cursor, end: start });
		cursor = Math.max(cursor, end);
	}
	if (cursor < 1) visible.push({ start: cursor, end: 1 });
	return visible.filter((interval) => interval.end - interval.start > 1 / ERASE_PARAMETER_MAX);
};

const drawQuadratic = (
	ctx: DrawingContext,
	atom: QuadraticAtom,
	matrix: AffineMatrix,
	width: number,
	offset: number,
	erased?: QuantizedInterval[]
) => {
	ctx.lineWidth = width;
	const previousLineCap = ctx.lineCap;
	if (erased && erased.length > 0) ctx.lineCap = "butt";
	for (const interval of visibleIntervals(erased)) {
		const curve = splitQuadratic(atom, interval.start, interval.end);
		const from = transformPoint(matrix, curve.from.x, curve.from.y);
		const control = transformPoint(matrix, curve.control.x, curve.control.y);
		const to = transformPoint(matrix, curve.to.x, curve.to.y);
		if (offset !== 0) {
			const dx = to.x - from.x;
			const dy = to.y - from.y;
			const length = Math.max(1e-9, Math.hypot(dx, dy));
			const ox = (-dy / length) * offset;
			const oy = (dx / length) * offset;
			from.x += ox;
			from.y += oy;
			control.x += ox;
			control.y += oy;
			to.x += ox;
			to.y += oy;
		}
		ctx.beginPath();
		ctx.moveTo(from.x, from.y);
		ctx.quadraticCurveTo(control.x, control.y, to.x, to.y);
		ctx.stroke();
	}
	ctx.lineCap = previousLineCap;
};

export interface StickyPaperTheme {
	id: string;
	label: string;
	fillColor: string;
	bgStart: string;
	bgEnd: string;
	border: string;
	shadow: string;
	swatch: string;
}

export const STICKY_THEMES: readonly StickyPaperTheme[] = [
	{
		id: "yellow",
		label: "暖阳黄",
		fillColor: "#fff7cc",
		bgStart: "#fefce8",
		bgEnd: "#fef08a",
		border: "rgba(234, 179, 8, 0.48)",
		shadow: "rgba(180, 130, 15, 0.15)",
		swatch: "#fef08a",
	},
	{
		id: "pink",
		label: "樱花粉",
		fillColor: "#fce7f3",
		bgStart: "#fdf2f8",
		bgEnd: "#fbcfe8",
		border: "rgba(244, 114, 182, 0.45)",
		shadow: "rgba(190, 24, 93, 0.12)",
		swatch: "#fbcfe8",
	},
	{
		id: "indigo",
		label: "靛蓝纸",
		fillColor: "#eef2ff",
		bgStart: "#f5f7ff",
		bgEnd: "#e0e7ff",
		border: "rgba(129, 140, 248, 0.48)",
		shadow: "rgba(79, 70, 229, 0.14)",
		swatch: "#c7d2fe",
	},
	{
		id: "mint",
		label: "薄荷绿",
		fillColor: "#dcfce7",
		bgStart: "#f0fdf4",
		bgEnd: "#bbf7d0",
		border: "rgba(52, 211, 153, 0.48)",
		shadow: "rgba(5, 150, 105, 0.12)",
		swatch: "#bbf7d0",
	},
] as const;

export const resolveStickyTheme = (fillColor?: string): StickyPaperTheme => {
	const normalized = (fillColor || "").trim().toLowerCase();
	return STICKY_THEMES.find((theme) => theme.fillColor.toLowerCase() === normalized) ?? STICKY_THEMES[0]!;
};

const drawRoundedQuad = (
	ctx: DrawingContext,
	pts: { x: number; y: number }[],
	radii: [number, number, number, number]
) => {
	const [p0, p1, p2, p3] = pts as [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }, { x: number; y: number }];
	const lerpPt = (a: { x: number; y: number }, b: { x: number; y: number }, dist: number) => {
		const len = Math.max(1e-6, Math.hypot(b.x - a.x, b.y - a.y));
		const t = Math.min(0.45, dist / len);
		return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
	};
	const c0End = lerpPt(p0, p1, radii[0]);
	const c1Start = lerpPt(p1, p0, radii[1]);
	const c1End = lerpPt(p1, p2, radii[1]);
	const c2Start = lerpPt(p2, p1, radii[2]);
	const c2End = lerpPt(p2, p3, radii[2]);
	const c3Start = lerpPt(p3, p2, radii[3]);
	const c3End = lerpPt(p3, p0, radii[3]);
	const c0Start = lerpPt(p0, p3, radii[0]);

	ctx.beginPath();
	ctx.moveTo(c0End.x, c0End.y);
	ctx.lineTo(c1Start.x, c1Start.y);
	ctx.quadraticCurveTo(p1.x, p1.y, c1End.x, c1End.y);
	ctx.lineTo(c2Start.x, c2Start.y);
	ctx.quadraticCurveTo(p2.x, p2.y, c2End.x, c2End.y);
	ctx.lineTo(c3Start.x, c3Start.y);
	ctx.quadraticCurveTo(p3.x, p3.y, c3End.x, c3End.y);
	ctx.lineTo(c0Start.x, c0Start.y);
	ctx.quadraticCurveTo(p0.x, p0.y, c0End.x, c0End.y);
	ctx.closePath();
};

const drawStickyWashiTape = (
	ctx: DrawingContext,
	corners: { x: number; y: number }[]
) => {
	const topLeft = corners[0]!;
	const topRight = corners[1]!;
	const bottomLeft = corners[3]!;
	const edgeX = topRight.x - topLeft.x;
	const edgeY = topRight.y - topLeft.y;
	const widthPx = Math.hypot(edgeX, edgeY);
	const downX = bottomLeft.x - topLeft.x;
	const downY = bottomLeft.y - topLeft.y;
	const heightPx = Math.hypot(downX, downY);
	if (widthPx < 24 || heightPx < 24) return;

	const ux = edgeX / widthPx;
	const uy = edgeY / widthPx;
	const vx = downX / heightPx;
	const vy = downY / heightPx;

	// Subtle hand-taped tilt (-1.6deg) along the paper's local top edge
	const tilt = -0.028;
	const cosT = Math.cos(tilt);
	const sinT = Math.sin(tilt);
	const tx = ux * cosT - uy * sinT;
	const ty = ux * sinT + uy * cosT;
	const nx = vx * cosT - vy * sinT;
	const ny = vx * sinT + vy * cosT;

	const centerX = (topLeft.x + topRight.x) / 2;
	const centerY = (topLeft.y + topRight.y) / 2;
	const tapeW = Math.max(42, Math.min(76, widthPx * 0.28));
	const tapeH = Math.max(14, Math.min(20, heightPx * 0.12));
	const hw = tapeW / 2;
	const hh = tapeH / 2;

	const tapePts = [
		{ x: centerX - tx * hw - nx * hh, y: centerY - ty * hw - ny * hh },
		{ x: centerX + tx * hw - nx * hh, y: centerY + ty * hw - ny * hh },
		{ x: centerX + tx * hw + nx * hh, y: centerY + ty * hw + ny * hh },
		{ x: centerX - tx * hw + nx * hh, y: centerY - ty * hw + ny * hh },
	];

	ctx.save();
	ctx.shadowColor = "rgba(15, 23, 42, 0.11)";
	ctx.shadowBlur = 6;
	ctx.shadowOffsetX = 0;
	ctx.shadowOffsetY = 2;
	drawRoundedQuad(ctx, tapePts, [4, 4, 4, 4]);
	const tapeGrad = ctx.createLinearGradient(tapePts[0]!.x, tapePts[0]!.y, tapePts[2]!.x, tapePts[2]!.y);
	tapeGrad.addColorStop(0, "rgba(255, 255, 255, 0.88)");
	tapeGrad.addColorStop(1, "rgba(248, 250, 252, 0.72)");
	ctx.fillStyle = tapeGrad;
	ctx.fill();

	ctx.shadowColor = "transparent";
	ctx.lineWidth = 1;
	ctx.strokeStyle = "rgba(15, 23, 42, 0.08)";
	ctx.stroke();
	ctx.restore();
};

export const drawPrimitive = (
	ctx: DrawingContext,
	atom: RenderAtom,
	matrix: AffineMatrix,
	logicalWidth: number,
	logicalHeight: number,
	erased?: QuantizedInterval[]
) => {
	ctx.save();
	styleContext(ctx, atom, matrix);
	const pixelMatrix: AffineMatrix = [
		matrix[0],
		(matrix[1] * logicalHeight) / logicalWidth,
		(matrix[2] * logicalWidth) / logicalHeight,
		matrix[3],
		matrix[4] * logicalWidth,
		matrix[5] * logicalHeight,
	];

	if (atom.primitive === "dot") {
		if (erased?.some((interval) => interval.start === 0 && interval.end === ERASE_PARAMETER_MAX)) {
			ctx.restore();
			return;
		}
		const point = transformPoint(matrix, atom.x, atom.y);
		const radius = (atom.width * matrixScale(matrix)) / 2;
		ctx.beginPath();
		ctx.arc(point.x * logicalWidth, point.y * logicalHeight, radius, 0, Math.PI * 2);
		ctx.fill();
	} else if (atom.primitive === "quadratic") {
		const pixelAtom: QuadraticAtom = {
			...atom,
			fromX: atom.fromX * logicalWidth,
			fromY: atom.fromY * logicalHeight,
			viaX: atom.viaX * logicalWidth,
			viaY: atom.viaY * logicalHeight,
			toX: atom.toX * logicalWidth,
			toY: atom.toY * logicalHeight,
		};
		ctx.lineDashOffset = -atom.dashOffset * Math.max(logicalWidth, logicalHeight);
		if (atom.style.strokePattern === "double") {
			const lineWidth = Math.max(0.5, (atom.width * matrixScale(matrix)) / 3);
			const offset = atom.width * matrixScale(matrix) * 0.35;
			drawQuadratic(ctx, pixelAtom, pixelMatrix, lineWidth, offset, erased);
			drawQuadratic(ctx, pixelAtom, pixelMatrix, lineWidth, -offset, erased);
		} else if (atom.toolId === "pencil") {
			ctx.strokeStyle = pencilPattern(ctx, atom.style.color) ?? atom.style.color;
			drawQuadratic(ctx, pixelAtom, pixelMatrix, atom.width * matrixScale(matrix), 0, erased);
		} else {
			drawQuadratic(ctx, pixelAtom, pixelMatrix, atom.width * matrixScale(matrix), 0, erased);
		}
	} else if (atom.primitive === "shape") {
		if (atom.style.strokePattern === "double" && atom.toolId !== "sticky") {
			const width = Math.max(1, atom.style.size / 3);
			const offset = Math.max(1.5, atom.style.size * 0.35);
			const style = { ...atom.style, strokePattern: "solid" as const, size: width };
			if (atom.style.fillColor) {
				drawPrimitive(ctx, { ...atom, style: { ...style, color: "rgba(0,0,0,0)", fillColor: atom.style.fillColor } }, matrix, logicalWidth, logicalHeight);
			}
			if (atom.shapeKind === "line" || atom.shapeKind === "arrow") {
				const start = atom.shapeStart ?? { x: atom.box.minX, y: atom.box.minY };
				const end = atom.shapeEnd ?? { x: atom.box.maxX, y: atom.box.maxY };
				const a = transformPoint(matrix, start.x, start.y);
				const b = transformPoint(matrix, end.x, end.y);
				const dx = (b.x - a.x) * logicalWidth;
				const dy = (b.y - a.y) * logicalHeight;
				const length = Math.max(1e-9, Math.hypot(dx, dy));
				for (const direction of [-1, 1]) {
					ctx.save();
					ctx.translate(direction * -dy / length * offset, direction * dx / length * offset);
					drawPrimitive(ctx, { ...atom, style: { ...style, fillColor: undefined } }, matrix, logicalWidth, logicalHeight);
					ctx.restore();
				}
			} else {
				const scale = Math.max(1e-9, matrixScale(matrix));
				for (const direction of [-1, 1]) {
					const dx = direction * offset / (logicalWidth * scale);
					const dy = direction * offset / (logicalHeight * scale);
					const minX = atom.box.minX - dx;
					const minY = atom.box.minY - dy;
					const maxX = atom.box.maxX + dx;
					const maxY = atom.box.maxY + dy;
					if (minX >= maxX || minY >= maxY) continue;
					const box = { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
					drawPrimitive(ctx, { ...atom, box, style: { ...style, fillColor: undefined } }, matrix, logicalWidth, logicalHeight);
				}
			}
			ctx.restore();
			return;
		}
		const stickyTheme = atom.toolId === "sticky" ? resolveStickyTheme(atom.style.fillColor) : null;
		if (stickyTheme) {
			ctx.lineWidth = Math.max(1, 1.25 * matrixScale(matrix));
			ctx.strokeStyle = stickyTheme.border;
			ctx.setLineDash([]);
			ctx.shadowColor = stickyTheme.shadow;
			ctx.shadowBlur = 20;
			ctx.shadowOffsetX = 0;
			ctx.shadowOffsetY = 10;
		}
		const box = atom.box;
		const corners = [
			transformPoint(matrix, box.minX, box.minY),
			transformPoint(matrix, box.maxX, box.minY),
			transformPoint(matrix, box.maxX, box.maxY),
			transformPoint(matrix, box.minX, box.maxY),
		].map((point) => ({ x: point.x * logicalWidth, y: point.y * logicalHeight }));
		ctx.beginPath();
		if (atom.shapeKind === "ellipse") {
			const center = transformPoint(matrix, (box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2);
			ctx.ellipse(
				center.x * logicalWidth,
				center.y * logicalHeight,
				(box.width * logicalWidth * matrixScale(matrix)) / 2,
				(box.height * logicalHeight * matrixScale(matrix)) / 2,
				Math.atan2(matrix[1], matrix[0]),
				0,
				Math.PI * 2
			);
		} else if (atom.shapeKind === "line" || atom.shapeKind === "arrow") {
			const startPoint = atom.shapeStart ? transformPoint(matrix, atom.shapeStart.x, atom.shapeStart.y) : null;
			const endPoint = atom.shapeEnd ? transformPoint(matrix, atom.shapeEnd.x, atom.shapeEnd.y) : null;
			const start = startPoint ? { x: startPoint.x * logicalWidth, y: startPoint.y * logicalHeight } : corners[0]!;
			const end = endPoint ? { x: endPoint.x * logicalWidth, y: endPoint.y * logicalHeight } : corners[2]!;
			ctx.moveTo(start.x, start.y);
			ctx.lineTo(end.x, end.y);
			if (atom.shapeKind === "arrow") {
				const angle = Math.atan2(end.y - start.y, end.x - start.x);
				const head = Math.max(8, atom.style.size * 3);
				ctx.moveTo(end.x, end.y);
				ctx.lineTo(end.x - head * Math.cos(angle - Math.PI / 6), end.y - head * Math.sin(angle - Math.PI / 6));
				ctx.moveTo(end.x, end.y);
				ctx.lineTo(end.x - head * Math.cos(angle + Math.PI / 6), end.y - head * Math.sin(angle + Math.PI / 6));
			}
		} else if (atom.shapeKind === "rounded-rectangle" && stickyTheme) {
			const s = Math.max(0.5, matrixScale(matrix));
			drawRoundedQuad(ctx, corners, [4 * s, 12 * s, 16 * s, 16 * s]);
		} else if (atom.shapeKind === "rounded-rectangle") {
			const radius = Math.min(box.width, box.height) * 0.12;
			const pixel = (x: number, y: number) => {
				const point = transformPoint(matrix, x, y);
				return { x: point.x * logicalWidth, y: point.y * logicalHeight };
			};
			const start = pixel(box.minX + radius, box.minY);
			ctx.moveTo(start.x, start.y);
			const topRightStart = pixel(box.maxX - radius, box.minY);
			const topRightCorner = pixel(box.maxX, box.minY);
			const topRightEnd = pixel(box.maxX, box.minY + radius);
			ctx.lineTo(topRightStart.x, topRightStart.y);
			ctx.quadraticCurveTo(topRightCorner.x, topRightCorner.y, topRightEnd.x, topRightEnd.y);
			const bottomRightStart = pixel(box.maxX, box.maxY - radius);
			const bottomRightCorner = pixel(box.maxX, box.maxY);
			const bottomRightEnd = pixel(box.maxX - radius, box.maxY);
			ctx.lineTo(bottomRightStart.x, bottomRightStart.y);
			ctx.quadraticCurveTo(bottomRightCorner.x, bottomRightCorner.y, bottomRightEnd.x, bottomRightEnd.y);
			const bottomLeftStart = pixel(box.minX + radius, box.maxY);
			const bottomLeftCorner = pixel(box.minX, box.maxY);
			const bottomLeftEnd = pixel(box.minX, box.maxY - radius);
			ctx.lineTo(bottomLeftStart.x, bottomLeftStart.y);
			ctx.quadraticCurveTo(bottomLeftCorner.x, bottomLeftCorner.y, bottomLeftEnd.x, bottomLeftEnd.y);
			const topLeftStart = pixel(box.minX, box.minY + radius);
			const topLeftCorner = pixel(box.minX, box.minY);
			ctx.lineTo(topLeftStart.x, topLeftStart.y);
			ctx.quadraticCurveTo(topLeftCorner.x, topLeftCorner.y, start.x, start.y);
			ctx.closePath();
		} else {
			ctx.moveTo(corners[0]!.x, corners[0]!.y);
			for (let index = 1; index < corners.length; index += 1) ctx.lineTo(corners[index]!.x, corners[index]!.y);
			ctx.closePath();
		}
		if (stickyTheme) {
			const gradient = ctx.createLinearGradient(corners[0]!.x, corners[0]!.y, corners[2]!.x, corners[2]!.y);
			gradient.addColorStop(0, stickyTheme.bgStart);
			gradient.addColorStop(1, stickyTheme.bgEnd);
			ctx.fillStyle = gradient;
			ctx.fill();
		} else if (atom.style.fillColor) ctx.fill();
		ctx.stroke();
		if (stickyTheme) {
			drawStickyWashiTape(ctx, corners);
		}
	} else if (atom.primitive === "glyph") {
		ctx.fillStyle = atom.style.color;
		ctx.textBaseline = "top";
		if (atom.referenceWidth) {
			const [a, b, c, d, x, y] = matrix;
			ctx.transform(a, b * logicalHeight / logicalWidth, c * logicalWidth / logicalHeight, d, x * logicalWidth, y * logicalHeight);
			ctx.font = `${atom.style.fontWeight ?? 400} ${(atom.style.fontSize ?? 20) * logicalWidth / atom.referenceWidth}px ${atom.style.fontFamily ?? "Aevia Sans, Inter, sans-serif"}`;
			ctx.textAlign = "left";
			ctx.fillText(atom.grapheme, atom.x * logicalWidth, atom.y * logicalHeight);
		} else {
			const point = transformPoint(matrix, atom.x, atom.y);
			ctx.font = `${atom.style.fontWeight ?? 400} ${(atom.style.fontSize ?? 20) * matrixScale(matrix)}px ${atom.style.fontFamily ?? "Aevia Sans, Inter, sans-serif"}`;
			ctx.textAlign = atom.style.textAlign ?? "left";
			ctx.fillText(atom.grapheme, point.x * logicalWidth, point.y * logicalHeight, atom.maxWidth * logicalWidth);
		}
	} else if (atom.primitive === "image") {
		const image = sceneImage(atom.asset);
		ctx.transform(matrix[0], matrix[1] * logicalHeight / logicalWidth, matrix[2] * logicalWidth / logicalHeight, matrix[3], matrix[4] * logicalWidth, matrix[5] * logicalHeight);
		const x = atom.box.minX * logicalWidth, y = atom.box.minY * logicalHeight;
		const width = atom.box.width * logicalWidth, height = atom.box.height * logicalHeight;
		if (image) ctx.drawImage(image, x, y, width, height);
		else {
			ctx.fillStyle = "#e2e8f0"; ctx.fillRect(x, y, width, height);
			ctx.strokeStyle = "#64748b"; ctx.lineWidth = 1;
			ctx.strokeRect(x, y, width, height);
		}
	} else if (atom.primitive === "bitmap") {
		const center = transformPoint(matrix, atom.box.minX + atom.box.width / 2, atom.box.minY + atom.box.height / 2);
		ctx.font = `${Math.max(12, atom.box.height * logicalHeight * matrixScale(matrix))}px Aevia Sans, Inter, sans-serif`;
		ctx.textAlign = "center";
		ctx.textBaseline = "middle";
		ctx.fillText(atom.value, center.x * logicalWidth, center.y * logicalHeight);
	}
	ctx.restore();
};
