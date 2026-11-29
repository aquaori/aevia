import { afterEach, describe, expect, it, vi } from "vitest";

const asset = { kind: "apg-image" as const, pluginId: "aevia.test", packageDigest: "a".repeat(64), path: "assets/test.png", contentHash: "00".repeat(32), mime: "image/png" as const, width: 32, height: 32 };
const settle = async () => { for (let i = 0; i < 12; i++) await new Promise(resolve => setTimeout(resolve, 0)); };
afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

describe("scene image resources", () => {
 it("verifies bytes, decodes once and notifies the renderer", async () => {
  const fetcher = vi.fn(async () => ({ ok: true, blob: async () => new Blob(["image"]) }));
  const bitmap = { width: 32, height: 32, close: vi.fn() };
  vi.stubGlobal("fetch", fetcher); vi.stubGlobal("crypto", { subtle: { digest: async () => new Uint8Array(32).buffer } });
  vi.stubGlobal("createImageBitmap", vi.fn(async () => bitmap));
  const { sceneImage, onSceneImageReady } = await import("./imageResources");
  const ready = vi.fn(); const unsubscribe = onSceneImageReady(ready);
  expect(sceneImage(asset)).toBeUndefined(); await settle();
  expect(sceneImage(asset)).toBe(bitmap); expect(ready).toHaveBeenCalledWith(asset);
  expect(fetcher).toHaveBeenCalledTimes(1); unsubscribe();
 });
 it("rejects a forged digest before decoding and does not retry every frame", async () => {
  const fetcher = vi.fn(async () => ({ ok: true, blob: async () => new Blob(["image"]) }));
  const decode = vi.fn(); vi.stubGlobal("fetch", fetcher); vi.stubGlobal("crypto", { subtle: { digest: async () => new Uint8Array(32).fill(1).buffer } }); vi.stubGlobal("createImageBitmap", decode);
  const { sceneImage } = await import("./imageResources"); sceneImage(asset); await settle();
  for (let i = 0; i < 10; i++) expect(sceneImage(asset)).toBeUndefined();
  expect(decode).not.toHaveBeenCalled(); expect(fetcher).toHaveBeenCalledTimes(1);
 });
 it("closes a decoded bitmap whose actual dimensions disagree", async () => {
  const bitmap = { width: 64, height: 32, close: vi.fn() };
  vi.stubGlobal("fetch", async () => ({ ok: true, blob: async () => new Blob(["image"]) })); vi.stubGlobal("crypto", { subtle: { digest: async () => new Uint8Array(32).buffer } }); vi.stubGlobal("createImageBitmap", async () => bitmap);
  const { sceneImage } = await import("./imageResources"); sceneImage(asset); await settle();
  expect(sceneImage(asset)).toBeUndefined(); expect(bitmap.close).toHaveBeenCalledOnce();
 });
});
