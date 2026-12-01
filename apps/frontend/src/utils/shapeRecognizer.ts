// File role: lightweight geometric recognizer for Hold-to-Snap freehand strokes (line, ellipse/circle, rectangle).
import type { aabbBox } from "@collaborative-whiteboard/shared";

export interface RecognizedShape {
	kind: "line" | "ellipse" | "rectangle";
	box: aabbBox;
	start: { x: number; y: number };
	end: { x: number; y: number };
}

export const recognizeHandDrawnShape = (
	points: ReadonlyArray<{ x: number; y: number }>,
	aspectRatio = 16 / 9
): RecognizedShape | null => {
	if (points.length < 6) return null;
	const ar = Math.max(0.25, Math.min(4, aspectRatio || 1));

	// Convert to aspect-corrected isotropic coordinates so circles & distances are accurate
	const iso = points.map((p) => ({ x: p.x * ar, y: p.y }));
	const first = iso[0]!;
	const last = iso[iso.length - 1]!;

	let minX = Infinity;
	let maxX = -Infinity;
	let minY = Infinity;
	let maxY = -Infinity;
	let pathLen = 0;

	for (let i = 0; i < iso.length; i += 1) {
		const p = iso[i]!;
		if (p.x < minX) minX = p.x;
		if (p.x > maxX) maxX = p.x;
		if (p.y < minY) minY = p.y;
		if (p.y > maxY) maxY = p.y;
		if (i > 0) {
			const prev = iso[i - 1]!;
			pathLen += Math.hypot(p.x - prev.x, p.y - prev.y);
		}
	}

	const width = maxX - minX;
	const height = maxY - minY;
	const diag = Math.hypot(width, height);
	if (diag < 0.04 || pathLen < 0.04) return null;

	const rawMinX = minX / ar;
	const rawMaxX = maxX / ar;
	const rawBox: aabbBox = {
		minX: rawMinX,
		minY,
		maxX: rawMaxX,
		maxY,
		width: rawMaxX - rawMinX,
		height,
	};

	// 1. Check straight line
	const chord = Math.hypot(last.x - first.x, last.y - first.y);
	if (chord >= 0.04 && pathLen / chord < 1.16) {
		let maxPerp = 0;
		const dx = last.x - first.x;
		const dy = last.y - first.y;
		for (const p of iso) {
			const perp = Math.abs(dy * (p.x - first.x) - dx * (p.y - first.y)) / chord;
			if (perp > maxPerp) maxPerp = perp;
		}
		if (maxPerp <= Math.max(0.012, chord * 0.07)) {
			const startPt = points[0]!;
			const endPt = points[points.length - 1]!;
			const lMinX = Math.min(startPt.x, endPt.x);
			const lMaxX = Math.max(startPt.x, endPt.x);
			const lMinY = Math.min(startPt.y, endPt.y);
			const lMaxY = Math.max(startPt.y, endPt.y);
			return {
				kind: "line",
				box: {
					minX: lMinX,
					minY: lMinY,
					maxX: lMaxX,
					maxY: lMaxY,
					width: Math.max(0.002, lMaxX - lMinX),
					height: Math.max(0.002, lMaxY - lMinY),
				},
				start: { x: startPt.x, y: startPt.y },
				end: { x: endPt.x, y: endPt.y },
			};
		}
	}

	// 2. Closed-loop checks (Ellipse / Circle vs Rectangle)
	const closeDist = Math.hypot(last.x - first.x, last.y - first.y);
	if (closeDist > Math.max(0.06, diag * 0.36) || width < 0.025 || height < 0.025) {
		return null;
	}

	const cx = (minX + maxX) / 2;
	const cy = (minY + maxY) / 2;
	const rx = width / 2;
	const ry = height / 2;

	let ellipseErrorSum = 0;
	let rectEdgeHits = 0;
	const rectTol = Math.max(0.014, Math.min(width, height) * 0.16);
	let rectErrorSum = 0;

	for (const p of iso) {
		const normR = Math.hypot((p.x - cx) / rx, (p.y - cy) / ry);
		ellipseErrorSum += Math.abs(normR - 1);

		const dEdge = Math.min(
			Math.abs(p.x - minX),
			Math.abs(p.x - maxX),
			Math.abs(p.y - minY),
			Math.abs(p.y - maxY)
		);
		rectErrorSum += dEdge / Math.max(0.001, Math.min(width, height));
		if (dEdge <= rectTol) rectEdgeHits += 1;
	}

	const ellipseError = ellipseErrorSum / iso.length;
	const rectError = rectErrorSum / iso.length;
	const rectCoverage = rectEdgeHits / iso.length;

	// Compare fits cleanly: rectangles hug the 4 straight edges; ellipses have low radial error
	const looksRect = rectCoverage >= 0.8 && rectError < 0.12 && rectError < ellipseError * 0.82;
	if (looksRect) {
		return {
			kind: "rectangle",
			box: rawBox,
			start: { x: rawBox.minX, y: rawBox.minY },
			end: { x: rawBox.maxX, y: rawBox.maxY },
		};
	}

	if (ellipseError < 0.21) {
		// Snap near-circles to a crisp circle in pixel space
		const ratio = width / height;
		if (ratio >= 0.82 && ratio <= 1.22) {
			const side = (width + height) / 2;
			const halfW = side / (2 * ar);
			const halfH = side / 2;
			const cRawX = cx / ar;
			const circleBox: aabbBox = {
				minX: Math.max(0, cRawX - halfW),
				minY: Math.max(0, cy - halfH),
				maxX: Math.min(1, cRawX + halfW),
				maxY: Math.min(1, cy + halfH),
				width: Math.min(1, cRawX + halfW) - Math.max(0, cRawX - halfW),
				height: Math.min(1, cy + halfH) - Math.max(0, cy - halfH),
			};
			return {
				kind: "ellipse",
				box: circleBox,
				start: { x: circleBox.minX, y: circleBox.minY },
				end: { x: circleBox.maxX, y: circleBox.maxY },
			};
		}
		return {
			kind: "ellipse",
			box: rawBox,
			start: { x: rawBox.minX, y: rawBox.minY },
			end: { x: rawBox.maxX, y: rawBox.maxY },
		};
	}

	if (rectCoverage >= 0.78 && rectError < 0.15) {
		return {
			kind: "rectangle",
			box: rawBox,
			start: { x: rawBox.minX, y: rawBox.minY },
			end: { x: rawBox.maxX, y: rawBox.maxY },
		};
	}

	return null;
};
