import { describe, expect, it } from "vitest";
import type { Command } from "@collaborative-whiteboard/shared";
import { sortHistory, yieldHistory } from "./historyScheduling";

describe("cooperative history preparation", () => {
	it("orders history without altering the input and lets timers run", async () => {
		const commands = Array.from({ length: 15000 }, (_, index) => ({ id: `op-${index}`, lamport: 15000-index }) as Command);
		let inputRan = false;
		setTimeout(() => { inputRan = true; }, 0);
		const sorted = await sortHistory(commands);
		expect(inputRan).toBe(true);
		expect(sorted[0]?.lamport).toBe(1);
		expect(sorted.at(-1)?.lamport).toBe(15000);
		expect(commands[0]?.lamport).toBe(15000);
	});
	it("does not resume a cancelled task", async () => {
		const controller = new AbortController();
		const pending = yieldHistory(controller.signal);
		controller.abort();
		await expect(pending).rejects.toThrow();
	});
});
