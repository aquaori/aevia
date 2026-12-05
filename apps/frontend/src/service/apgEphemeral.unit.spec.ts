// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { authorizeApgEffects, createApgRuntime, type ApgEphemeralPayload } from "./apgRuntime";
import { createApgSandbox } from "./apgSandbox";
import { parseApgCatalog, type ApgCatalogPlugin } from "./apgCatalog";

const repoRoot = path.resolve(__dirname, "../../../..");

const loadOfficialPlugin = (dir: string): ApgCatalogPlugin => {
	const manifestRaw = JSON.parse(readFileSync(path.join(repoRoot, "plugins/official", dir, "manifest.json"), "utf8"));
	const program = readFileSync(path.join(repoRoot, "plugins/official", dir, "main.js"), "utf8");
	const catalog = parseApgCatalog({
		version: 1,
		plugins: [{ manifest: manifestRaw, enabled: true, program }],
	});
	expect(catalog).not.toBeNull();
	expect(catalog!.plugins).toHaveLength(1);
	return catalog!.plugins[0]!;
};

describe("APG realtime.ephemeral & official interactive plugins", () => {
	it("authorizes valid ephemeral effects and rejects missing permissions or invalid payloads", () => {
		const plugin = loadOfficialPlugin("cursor-reactions");
		const effects = authorizeApgEffects(
			plugin,
			JSON.stringify([{ kind: "realtime.ephemeral", value: { kind: "reaction-burst", emoji: "🎉", count: 8 } }]),
			false
		);
		expect(effects).toEqual([{ kind: "realtime.ephemeral", value: { kind: "reaction-burst", emoji: "🎉", count: 8 } }]);

		const noPermPlugin: ApgCatalogPlugin = {
			...plugin,
			manifest: { ...plugin.manifest, permissions: ["ui.preview"] },
		};
		expect(() =>
			authorizeApgEffects(
				noPermPlugin,
				JSON.stringify([{ kind: "realtime.ephemeral", value: { kind: "reaction-burst", emoji: "🎉" } }]),
				true
			)
		).toThrow(/capability denied/i);

		expect(() =>
			authorizeApgEffects(
				plugin,
				JSON.stringify([{ kind: "realtime.ephemeral", value: { kind: "overlay-mode", mode: "arbitrary-html" } }]),
				true
			)
		).toThrow(/invalid overlay mode/i);
	});

	it("runs official cursor-reactions and laser-pointer plugins inside real QuickJS sandbox", async () => {
		const cursorPlugin = loadOfficialPlugin("cursor-reactions");
		const chatPlugin = loadOfficialPlugin("cursor-chat");
		const laserPlugin = loadOfficialPlugin("laser-pointer");
		const spotlightPlugin = loadOfficialPlugin("spotlight");

		// Execute user-scope cursor-reactions & cursor-chat directly through QuickJS sandbox + authorizeApgEffects
		const cursorSandbox = await createApgSandbox(cursorPlugin.program!);
		expect(cursorSandbox.invoke({ phase: "activate" })).toBe("[]");
		const burstOut = cursorSandbox.invoke({ phase: "command", command: "burst-celebrate", input: {} });
		cursorSandbox.dispose();

		const chatSandbox = await createApgSandbox(chatPlugin.program!);
		expect(chatSandbox.invoke({ phase: "activate" })).toBe("[]");
		const chatOut = chatSandbox.invoke({ phase: "command", command: "chat", input: {} });
		chatSandbox.dispose();

		expect(authorizeApgEffects(cursorPlugin, burstOut, false)).toEqual([
			{ kind: "realtime.ephemeral", value: { kind: "reaction-brush", emoji: "🎉" } },
		]);
		expect(authorizeApgEffects(chatPlugin, chatOut, false)).toEqual([
			{ kind: "realtime.ephemeral", value: { kind: "overlay-mode", mode: "cursor-chat-input" } },
		]);

		// Execute system-scope laser-pointer & spotlight through full createApgRuntime host flow
		const broadcasted: Array<{ pluginId: string; payload: ApgEphemeralPayload }> = [];
		const previews: string[] = [];
		const runtime = createApgRuntime(
			{
				contextKey: () => "room-1",
				canEdit: () => true,
				readScene: async () => null,
				mutate: () => {},
				preview: (_id, text) => previews.push(text),
				download: () => {},
				broadcastEphemeral: (pluginId, payload) => broadcasted.push({ pluginId, payload }),
			},
			() => {
				let sandboxPromise: Promise<Awaited<ReturnType<typeof createApgSandbox>>> | null = null;
				return {
					async invoke(invocation, program) {
						if (program !== undefined) sandboxPromise = createApgSandbox(program);
						const sandbox = await sandboxPromise!;
						return sandbox.invoke(invocation);
					},
					dispose() {
						void sandboxPromise?.then((s) => s.dispose());
					},
				};
			}
		);

		runtime.reconcile({ version: 1, plugins: [laserPlugin, spotlightPlugin] });
		await runtime.run("aevia.laser-pointer", "toggle-laser");
		await runtime.run("aevia.spotlight", "toggle-spotlight");
		await runtime.run("aevia.spotlight", "clear");
		runtime.dispose();

		expect(broadcasted.map((e) => e.payload)).toEqual([
			{ kind: "overlay-mode", mode: "laser" },
			{ kind: "overlay-mode", mode: "spotlight" },
			{ kind: "overlay-mode", mode: "none" },
		]);
		expect(previews).toHaveLength(3);
	});
});
