import type { Command } from "@collaborative-whiteboard/shared";
import { yieldHistory } from "./historyScheduling";

export interface PageHistoryFragmentSnapshot { snapshotVersion: number; cursor: string; commands: Command[] }
interface PageMetadata { snapshotVersion: number; cursor: string; blocks: number; bytes: number; updatedAt: number; scope: string }
const PAGE_BYTES = 32 * 1024 * 1024;
const SCOPE_BYTES = 128 * 1024 * 1024;
const resultOf = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
	request.onsuccess = () => resolve(request.result);
	request.onerror = () => reject(request.error);
});
const complete = (tx: IDBTransaction) => new Promise<void>((resolve, reject) => {
	tx.oncomplete = () => resolve();
	tx.onabort = tx.onerror = () => reject(tx.error ?? new Error("history cache transaction aborted"));
});

/** Append-only blocks: a committed cursor never points past its durable payload. */
export class PageHistoryCache {
	private readonly db: IDBDatabase;
	private readonly prefix: string;
	private constructor(db: IDBDatabase, prefix: string) { this.db = db; this.prefix = prefix; }

	static async open(roomId: string, roomCreatedAt: number, userId: string): Promise<PageHistoryCache | null> {
		if (typeof indexedDB === "undefined") return null;
		try {
			const request = indexedDB.open("aevia-page-history", 2);
			request.onupgradeneeded = () => {
				const db = request.result;
				if (db.objectStoreNames.contains("fragments")) db.deleteObjectStore("fragments");
				for (const name of ["pages", "blocks"]) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
			};
			const db = await resultOf(request);
			db.onversionchange = () => db.close();
			return new PageHistoryCache(db, `${JSON.stringify([roomId, roomCreatedAt, userId])}\u0000`);
		} catch { return null; }
	}

	private keyFor(pageId: number) { return `${this.prefix}${pageId}`; }
	private blockKey(key: string, index: number) { return `${key}\u0000${index}`; }

	async load(pageId: number, signal?: AbortSignal): Promise<PageHistoryFragmentSnapshot | null> {
		try {
			const key = this.keyFor(pageId);
			const meta = await resultOf(this.db.transaction("pages").objectStore("pages").get(key)) as PageMetadata | undefined;
			if (!meta || !Number.isSafeInteger(meta.blocks) || meta.blocks < 0 || meta.bytes > PAGE_BYTES) return null;
			const commands: Command[] = [];
			for (let index = 0; index < meta.blocks; index++) {
				await yieldHistory(signal);
				const block = await resultOf(this.db.transaction("blocks").objectStore("blocks").get(this.blockKey(key, index))) as Command[] | undefined;
				if (!Array.isArray(block)) return null;
				for (const command of block) commands.push(command);
			}
			return { snapshotVersion: meta.snapshotVersion, cursor: meta.cursor, commands };
		} catch { return null; }
	}

	/** `commands` is ONLY the newly received block, never the accumulated prefix. */
	async save(pageId: number, fragment: PageHistoryFragmentSnapshot): Promise<boolean> {
		if (!fragment.cursor) return false;
		try {
			const key = this.keyFor(pageId);
			const bytes = new TextEncoder().encode(JSON.stringify(fragment.commands)).byteLength;
			const tx = this.db.transaction(["pages", "blocks"], "readwrite");
			const done = complete(tx);
			void done.catch(() => {});
			const pages = tx.objectStore("pages"), blocks = tx.objectStore("blocks");
			const metadata = await resultOf(pages.getAll()) as PageMetadata[];
			const keys = await resultOf(pages.getAllKeys());
			let previous: PageMetadata | undefined;
			let totalBytes = 0;
			for (let index = 0; index < keys.length; index++) {
				const meta = metadata[index]!;
				if (keys[index] === key) previous = meta;
				if (meta.scope === this.prefix) totalBytes += meta.bytes;
			}
			if (previous && previous.snapshotVersion !== fragment.snapshotVersion) { tx.abort(); await done.catch(() => {}); return false; }
			if ((previous?.bytes ?? 0) + bytes > PAGE_BYTES) { tx.abort(); await done.catch(() => {}); return false; }
			const candidates = keys.map((candidate, index) => ({ key: candidate, meta: metadata[index]! }))
				.filter(candidate => candidate.key !== key && candidate.meta.scope === this.prefix)
				.sort((a, b) => a.meta.updatedAt - b.meta.updatedAt);
			for (const candidate of candidates) {
				if (totalBytes + bytes <= SCOPE_BYTES) break;
				for (let index = 0; index < candidate.meta.blocks; index++) blocks.delete(this.blockKey(String(candidate.key), index));
				pages.delete(candidate.key);
				totalBytes -= candidate.meta.bytes;
			}
			blocks.put(fragment.commands, this.blockKey(key, previous?.blocks ?? 0));
			pages.put({ snapshotVersion: fragment.snapshotVersion, cursor: fragment.cursor, blocks: (previous?.blocks ?? 0) + 1,
				bytes: (previous?.bytes ?? 0) + bytes, updatedAt: Date.now(), scope: this.prefix } satisfies PageMetadata, key);
			await done;
			return true;
		} catch { return false; }
	}

	async delete(pageId: number): Promise<void> {
		try {
			const key = this.keyFor(pageId);
			const tx = this.db.transaction(["pages", "blocks"], "readwrite");
			const done = complete(tx);
			void done.catch(() => {});
			const meta = await resultOf(tx.objectStore("pages").get(key)) as PageMetadata | undefined;
			for (let index = 0; index < (meta?.blocks ?? 0); index++) tx.objectStore("blocks").delete(this.blockKey(key, index));
			tx.objectStore("pages").delete(key);
			await done;
		} catch { /* A failed cleanup must not prevent editing. */ }
	}
}
