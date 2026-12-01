import type { Command } from "@collaborative-whiteboard/shared";

/** Keep the public Map identity while publishing a prepared index in constant time. */
export class CommandIndex extends Map<string, Command> {
	private current = new Map<string, Command>();
	replace(next: Map<string, Command>) { this.current = next; }
	override get size() { return this.current.size; }
	override get(key: string) { return this.current.get(key); }
	override has(key: string) { return this.current.has(key); }
	override set(key: string, value: Command): this { this.current.set(key, value); return this; }
	override delete(key: string) { return this.current.delete(key); }
	override clear() { this.current.clear(); }
	override keys() { return this.current.keys(); }
	override values() { return this.current.values(); }
	override entries() { return this.current.entries(); }
	override [Symbol.iterator]() { return this.current[Symbol.iterator](); }
	override forEach(callback: (value: Command, key: string, map: Map<string, Command>) => void, thisArg?: unknown) {
		this.current.forEach((value, key) => callback.call(thisArg, value, key, this));
	}
}
