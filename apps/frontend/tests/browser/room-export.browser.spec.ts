import { describe, expect, it, vi } from "vitest";
import type { Command } from "@collaborative-whiteboard/shared";
import { exportPagesBundle, renderRoomCanvasExport } from "../../src/service/exportRoomCanvas";

const readPixel = (canvas: HTMLCanvasElement, x: number, y: number) =>
	Array.from(canvas.getContext("2d")!.getImageData(x, y, 1, 1).data);

describe("canvas export in a real browser", () => {
	it("crops the intended pixels and preserves PNG transparency", async () => {
		const source = document.createElement("canvas");
		source.width = 80;
		source.height = 60;
		const context = source.getContext("2d")!;
		context.fillStyle = "#ff0000";
		context.fillRect(0, 0, 16, 16);
		context.fillStyle = "#0000ff";
		context.fillRect(40, 20, 12, 12);

		const cropped = renderRoomCanvasExport({
			sourceCanvas: source,
			style: "transparent",
			roomId: "fixture",
			roomName: "Export",
			pageNumber: 1,
			crop: { x: 0.5, y: 0.25, w: 0.5, h: 0.5 },
		});
		expect([cropped.width, cropped.height]).toEqual([40, 30]);
		const encoded = await new Promise<Blob | null>(resolve => cropped.toBlob(resolve, "image/png"));
		expect(encoded?.type).toBe("image/png");
		const decoded = await createImageBitmap(encoded!);
		try {
			const copy = document.createElement("canvas");
			copy.width = decoded.width;
			copy.height = decoded.height;
			copy.getContext("2d")!.drawImage(decoded, 0, 0);
			expect(readPixel(copy, 4, 9)).toEqual([0, 0, 255, 255]);
			expect(readPixel(copy, 25, 15)).toEqual([0, 0, 0, 0]);
		} finally {
			decoded.close();
		}
	});

	it("puts each page's own pixels in the corresponding ZIP entry", async () => {
		const commands = ["#ff0000", "#0000ff"].map((color, pageId): Command => {
			const id = "shape-" + pageId;
			return {
				id, type: "scene-op", schemaVersion: 2, timestamp: pageId, isDeleted: false,
				pageId, roomId: "fixture", userId: "author", lamport: pageId + 1,
				box: { minX: 0.2, minY: 0.2, maxX: 0.8, maxY: 0.8, width: 0.6, height: 0.6 },
				sceneOperation: {
					schemaVersion: 2,
					opId: id,
					elementId: id,
					actorId: "author",
					roomId: "fixture",
					pageId,
					lamport: pageId + 1,
					historyGroupId: id,
					kind: "element.create",
					payload: { descriptor: {
						elementKind: "shape", toolId: "rectangle", recipeId: "shape", shapeKind: "rectangle",
						style: { color, fillColor: color, size: 1 },
						box: { minX: 0.2, minY: 0.2, maxX: 0.8, maxY: 0.8, width: 0.6, height: 0.6 },
					} },
				},
			};
		});
		const objectUrl = vi.spyOn(URL, "createObjectURL");
		const clickLink = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
		try {
			await expect(exportPagesBundle({
				commands, pageIds: [0, 1], logicalWidth: 80, logicalHeight: 60,
				style: "raw", format: "png", quality: 1, scale: 1, roomId: "fixture", roomName: "Export",
			})).resolves.toEqual({ filename: "aevia-fixture-2pages-raw.zip", count: 2 });
			const blob = objectUrl.mock.calls[0]![0] as Blob;
			expect(blob.type).toBe("application/zip");
			const zip = await blob.arrayBuffer();
			const reader = new DataView(zip);
			let cursor = 0;
			for (const [index, rgba] of [[255, 0, 0, 255], [0, 0, 255, 255]].entries()) {
				expect(reader.getUint32(cursor, true)).toBe(0x04034b50);
				expect(reader.getUint16(cursor + 8, true)).toBe(0);
				const nameLength = reader.getUint16(cursor + 26, true);
				const size = reader.getUint32(cursor + 18, true);
				const name = new TextDecoder().decode(zip.slice(cursor + 30, cursor + 30 + nameLength));
				expect(name).toBe("aevia-fixture-p" + (index + 1) + "-raw.png");
				const start = cursor + 30 + nameLength + reader.getUint16(cursor + 28, true);
				cursor = start + size;
				const bitmap = await createImageBitmap(new Blob([zip.slice(start, cursor)], { type: "image/png" }));
				try {
					expect([bitmap.width, bitmap.height]).toEqual([80, 60]);
					const canvas = document.createElement("canvas");
					canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
					expect(readPixel(canvas, 40, 30)).toEqual(rgba);
					expect(readPixel(canvas, 5, 5)).toEqual([255, 255, 255, 255]);
				} finally {
					bitmap.close();
				}
			}
			expect(reader.getUint32(cursor, true)).toBe(0x02014b50);
		} finally {
			objectUrl.mockRestore();
			clickLink.mockRestore();
		}
	});
});
