import type { ApgImageAsset } from "@collaborative-whiteboard/shared";
import { apiUrl } from "../config/endpoints";

interface Entry { asset: ApgImageAsset; bitmap?: ImageBitmap; pending: boolean; failed: boolean; usedAt: number }
const entries = new Map<string, Entry>();
const listeners = new Set<(asset: ApgImageAsset) => void>();
const MAX_BYTES = 64 * 1024 * 1024;
let decodedBytes = 0;
let active = 0;
const keyOf = (asset: ApgImageAsset) => `${asset.packageDigest}/${asset.path}/${asset.contentHash}`;

export const onSceneImageReady = (listener: (asset: ApgImageAsset) => void) => { listeners.add(listener); return () => listeners.delete(listener); };

async function load(entry: Entry) {
	active++;
	try {
		const asset = entry.asset;
		const response = await fetch(apiUrl(`/api/apg/asset/${asset.packageDigest}/${asset.path.split("/").map(encodeURIComponent).join("/")}`));
		if (!response.ok) throw new Error("Image resource unavailable");
		const blob = await response.blob();
		if (blob.size > 4 * 1024 * 1024) throw new Error("Image resource exceeds budget");
		const hash = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
		if ([...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, "0")).join("") !== asset.contentHash) throw new Error("Image resource digest mismatch");
		const bitmap = await createImageBitmap(new Blob([blob], { type: asset.mime }));
		if (bitmap.width !== asset.width || bitmap.height !== asset.height || bitmap.width > 4096 || bitmap.height > 4096) { bitmap.close(); throw new Error("Image dimensions mismatch"); }
		const bytes = bitmap.width * bitmap.height * 4;
		for (const [key, candidate] of [...entries].sort((a,b) => a[1].usedAt-b[1].usedAt)) {
			if (decodedBytes + bytes <= MAX_BYTES) break;
			// Never evict an image still being drawn: that would create a decode/redraw loop.
			if (!candidate.bitmap || performance.now()-candidate.usedAt < 1000) continue;
			decodedBytes -= candidate.bitmap.width*candidate.bitmap.height*4;
			candidate.bitmap.close(); entries.delete(key);
		}
		if (decodedBytes + bytes > MAX_BYTES) { bitmap.close(); throw new Error("Decoded image budget exceeded"); }
		entry.bitmap = bitmap;
		decodedBytes += bytes;
		for (const listener of listeners) listener(asset);
	} catch { entry.failed = true; }
	finally { entry.pending = false; active--; pump(); }
}

function pump() {
	for (const entry of entries.values()) {
		if (active >= 4) break;
		if (entry.pending || entry.failed || entry.bitmap) continue;
		entry.pending = true;
		void load(entry);
	}
}

export function sceneImage(asset: ApgImageAsset): ImageBitmap | undefined {
	const key = keyOf(asset);
	let entry = entries.get(key);
	if (!entry) {
		if (entries.size >= 256) {
			const victim = [...entries].find(([, candidate]) => !candidate.pending && !candidate.bitmap);
			if (!victim) return undefined;
			entries.delete(victim[0]);
		}
		entry = { asset, pending: false, failed: false, usedAt: performance.now() };
		entries.set(key, entry);
		pump();
	}
	entry.usedAt = performance.now();
	return entry.bitmap;
}
