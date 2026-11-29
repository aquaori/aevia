import { describe, expect, it, vi } from "vitest";
import type { Command } from "@collaborative-whiteboard/shared";
import { PageHistoryCache } from "../../src/service/pageHistoryCache";

describe("durable background history", () => {
	it("writes each command once and restores the committed prefix in order", async () => {
		const cache = await PageHistoryCache.open(`cache-${crypto.randomUUID()}`, 1, "user");
		expect(cache).not.toBeNull();
		let copied = 0;
		const original = IDBObjectStore.prototype.put;
		const spy = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function(this: IDBObjectStore, value, key) {
			if (this.name === "blocks") copied += (value as Command[]).length;
			return original.call(this, value, key);
		});
		try {
			for (let block = 0; block < 20; block++) {
				const commands = Array.from({ length: 32 }, (_, index) => ({ id: `${block}-${index}`, pageId: 0 }) as Command);
				expect(await cache!.save(0, { commands, cursor: `${block}`, snapshotVersion: 7 })).toBe(true);
			}
			expect(copied).toBe(640);
			const restored = await cache!.load(0);
			expect(restored?.cursor).toBe("19");
			expect(restored?.commands.map(command => command.id)).toEqual(Array.from({ length: 640 }, (_, index) => `${Math.floor(index/32)}-${index%32}`));
			expect(await cache!.save(0, { commands: [], cursor: "bad", snapshotVersion: 8 })).toBe(false);
			expect((await cache!.load(0))?.cursor).toBe("19");
			await cache!.delete(0);
			expect(await cache!.load(0)).toBeNull();
		} finally { spy.mockRestore(); }
	});
});
