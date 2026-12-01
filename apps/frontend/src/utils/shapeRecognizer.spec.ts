import { describe, expect, it } from "vitest";
import { recognizeHandDrawnShape } from "./shapeRecognizer";

describe("recognizeHandDrawnShape", () => {
	it("recognizes a straight line stroke", () => {
		const pts = Array.from({ length: 12 }, (_, i) => ({
			x: 0.1 + i * 0.03,
			y: 0.2 + i * 0.01 + (i % 2 === 0 ? 0.001 : -0.001),
		}));
		const res = recognizeHandDrawnShape(pts, 16 / 9);
		expect(res?.kind).toBe("line");
	});

	it("recognizes a closed circle / ellipse stroke", () => {
		const pts = Array.from({ length: 32 }, (_, i) => {
			const a = (i / 31) * Math.PI * 2;
			return { x: 0.5 + Math.cos(a) * 0.08, y: 0.5 + Math.sin(a) * 0.14 };
		});
		const res = recognizeHandDrawnShape(pts, 16 / 9);
		expect(res?.kind).toBe("ellipse");
	});

	it("recognizes a closed rectangle stroke", () => {
		const pts: Array<{ x: number; y: number }> = [];
		for (let i = 0; i <= 8; i += 1) pts.push({ x: 0.2 + i * 0.03, y: 0.2 });
		for (let i = 1; i <= 8; i += 1) pts.push({ x: 0.44, y: 0.2 + i * 0.025 });
		for (let i = 1; i <= 8; i += 1) pts.push({ x: 0.44 - i * 0.03, y: 0.4 });
		for (let i = 1; i <= 8; i += 1) pts.push({ x: 0.2, y: 0.4 - i * 0.025 });
		const res = recognizeHandDrawnShape(pts, 16 / 9);
		expect(res?.kind).toBe("rectangle");
	});

	it("returns null for an open squiggle", () => {
		const pts = Array.from({ length: 16 }, (_, i) => ({
			x: 0.1 + i * 0.02,
			y: 0.4 + Math.sin(i * 1.1) * 0.08,
		}));
		expect(recognizeHandDrawnShape(pts, 16 / 9)).toBeNull();
	});
});
