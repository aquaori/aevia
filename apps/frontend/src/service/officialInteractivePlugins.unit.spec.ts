// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseApgCatalog } from "./apgCatalog";
import { authorizeApgEffects } from "./apgRuntime";
import { createApgSandbox } from "./apgSandbox";

const ephemeral = (value: Record<string, unknown>) => ({ kind: "realtime.ephemeral", value });
const guide = (action: string, grid?: string) => ephemeral({ kind: "blueprint-guides", action, grid });
const snapshot = (action: string) => ephemeral({ kind: "snapshot-compare", action });
const mode = (mode: string) => ephemeral({ kind: "overlay-mode", mode });
const reaction = (emoji: string) => ephemeral({ kind: "reaction-brush", emoji });
const template = (count: number, text: string) => ({
	kind: "scene.write",
	value: expect.arrayContaining([expect.objectContaining({ kind: "text.create", text })]),
	count,
});

const contracts = {
	"blueprint-guides": {
		"toggle-thirds": guide("toggle-grid", "thirds"),
		"toggle-golden": guide("toggle-grid", "golden"),
		"toggle-ruler": guide("toggle-ruler"),
		"add-h-guide": guide("add-h"),
		"add-v-guide": guide("add-v"),
		"clear-guides": guide("clear"),
	},
	"board-templates": {
		swot: template(8, "S · 优势 Strengths"),
		kanban: template(8, "📋 待办 To Do"),
		kpt: template(8, "Keep · 值得保持"),
		architecture: template(8, "01 · 展示与交互层 (UI / Client)"),
	},
	"cursor-chat": { chat: mode("cursor-chat-input") },
	"cursor-reactions": {
		"burst-celebrate": reaction("🎉"),
		"burst-fire": reaction("🔥"),
		"burst-love": reaction("❤️"),
	},
	"dot-voting": { "vote-setup": ephemeral({ kind: "dot-vote", action: "setup" }) },
	"laser-pointer": { "toggle-laser": mode("laser"), clear: mode("none") },
	"poll-voting": { "poll-setup": ephemeral({ kind: "poll-vote", action: "setup" }) },
	"snapshot-compare": {
		capture: snapshot("capture"),
		"toggle-compare": snapshot("toggle"),
		clear: snapshot("clear"),
	},
	spotlight: { "toggle-spotlight": mode("spotlight"), clear: mode("none") },
	"studio-export": { "open-export-studio": { kind: "ui.export", value: { style: "studio-dialog" } } },
	"studio-timer": { "timer-setup": ephemeral({ kind: "studio-timer", action: "setup" }) },
};

describe("official interactive APG command contracts", () => {
	it.each(Object.entries(contracts))("%s implements every manifest command with the expected authorized effect", async (name, commands) => {
		const directory = new URL("../../../../plugins/official/" + name + "/", import.meta.url);
		const manifest = JSON.parse(readFileSync(new URL("manifest.json", directory), "utf8"));
		const program = readFileSync(new URL("main.js", directory), "utf8");
		const plugin = parseApgCatalog({ version: 1, plugins: [{ manifest, enabled: true, program }] })?.plugins[0];
		expect(plugin?.manifest.id).toBe("aevia." + name);
		expect(plugin!.manifest.contributes.commands?.map(command => command.id).sort()).toEqual(Object.keys(commands).sort());
		const sandbox = await createApgSandbox(program);
		try {
			expect(sandbox.invoke({ phase: "activate" })).toBe("[]");
			for (const [command, expected] of Object.entries(commands)) {
				const output = sandbox.invoke({ phase: "command", command, input: {} });
				const effects = authorizeApgEffects(plugin!, output, true).filter(effect => effect.kind !== "ui.preview");
				expect(effects, command).toEqual([{ kind: expected.kind, value: expected.value }]);
				if ("count" in expected) {
					expect(effects[0]?.value, command).toHaveLength(expected.count);
					expect(() => authorizeApgEffects(plugin!, output, false)).toThrow(/capability denied/i);
				}
				const unprivileged = { ...plugin!, manifest: { ...plugin!.manifest, permissions: [...plugin!.manifest.permissions.filter(permission => permission === "ui.preview")] } };
				expect(() => authorizeApgEffects(unprivileged, output, true)).toThrow(/capability denied/i);
			}
		} finally {
			sandbox.dispose();
		}
	});
});
