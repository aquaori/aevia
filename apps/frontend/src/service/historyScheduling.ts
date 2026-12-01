import { compareCommandOrder, type Command } from "@collaborative-whiteboard/shared";

/** A task boundary, not a microtask: input and painting must get a turn. */
export async function yieldHistory(signal?: AbortSignal): Promise<void> {
	signal?.throwIfAborted();
	const scheduler = (globalThis as typeof globalThis & { scheduler?: { postTask: (task: () => void, options: { priority: string; signal?: AbortSignal }) => Promise<void> } }).scheduler;
	if (scheduler) {
		let timer: ReturnType<typeof setTimeout> | undefined;
		try {
			await Promise.race([scheduler.postTask(() => {}, { priority: "background", signal }), new Promise<void>(resolve => { timer = setTimeout(resolve, 250); })]);
		} finally { clearTimeout(timer); }
	}
	else await new Promise<void>(resolve => setTimeout(resolve, 0));
	signal?.throwIfAborted();
}

/** Bottom-up merge sort with bounded work between task boundaries. */
export async function sortHistory(commands: Command[], signal?: AbortSignal): Promise<Command[]> {
	let source: Command[] = [];
	let deadline = performance.now() + 2;
	for (const command of commands) {
		source.push(command);
		if (performance.now() >= deadline) { await yieldHistory(signal); deadline = performance.now() + 2; }
	}
	let target = new Array<Command>(source.length);
	for (let width = 1; width < source.length; width *= 2) {
		for (let start = 0; start < source.length; start += width * 2) {
			const middle = Math.min(start + width, source.length), end = Math.min(start + width * 2, source.length);
			let left = start, right = middle;
			for (let out = start; out < end; out++) {
				target[out] = right >= end || (left < middle && compareCommandOrder(source[left]!, source[right]!) <= 0) ? source[left++]! : source[right++]!;
				if (performance.now() >= deadline) { await yieldHistory(signal); deadline = performance.now() + 2; }
			}
		}
		[source, target] = [target, source];
	}
	signal?.throwIfAborted();
	return source;
}
