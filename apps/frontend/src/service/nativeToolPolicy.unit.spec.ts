import { describe, expect, it } from "vitest";
import { nativeCatalog } from "../../tests/fixtures/nativePlugins";
import { isNativeToolEnabled } from "./nativeToolPolicy";

describe("deployment-owned native input", () => {
	it("requires the system brush package even for the default pen", () => {
		expect(isNativeToolEnabled(nativeCatalog, "pen")).toBe(true);
		const disabled = { ...nativeCatalog, plugins: nativeCatalog.plugins.filter(plugin => plugin.manifest.id !== "aevia.native-brushes") };
		for (const tool of ["pen", "pencil", "highlighter"] as const) expect(isNativeToolEnabled(disabled, tool)).toBe(false);
		expect(isNativeToolEnabled(disabled, "cursor")).toBe(true);
		expect(isNativeToolEnabled(disabled, "rectangle")).toBe(true);
	});
	it("does not let a preset, a user package, or an unavailable catalog restore disabled input", () => {
		expect(isNativeToolEnabled({version:1,plugins:[]}, "pen")).toBe(false);
		const forged = structuredClone(nativeCatalog);
		forged.plugins[0]!.manifest.scope = "user";
		expect(isNativeToolEnabled(forged,"pen")).toBe(false);
	});
	it("keeps only versioned stickers declared by the enabled system package", () => {
		expect(isNativeToolEnabled(nativeCatalog, "sticker", "emoji/idea")).toBe(true);
		expect(isNativeToolEnabled(nativeCatalog, "sticker", "emoji/unknown")).toBe(false);
	});
});
