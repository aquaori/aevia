<script setup lang="ts">
	import { computed, nextTick, onBeforeUnmount, ref } from "vue";
	import { AlignCenter, AlignLeft, AlignRight, Bold, Check, Minus, Plus, X } from "lucide-vue-next";
	import type { AffineMatrix, SceneElementDescriptor, SceneElementStyle, aabbBox } from "@collaborative-whiteboard/shared";
	import { STICKY_THEMES, resolveStickyTheme } from "../scene/primitiveRenderer";

	type TextKind = "text" | "sticky";
	type TextAlign = NonNullable<SceneElementStyle["textAlign"]>;

	const visible = ref(false);
	const draft = ref("");
	const kind = ref<TextKind>("text");
	const editorStyle = ref<Record<string, string>>({});
	const textarea = ref<HTMLTextAreaElement | null>(null);
	const fontFamily = ref("Arial, sans-serif");
	const fontSize = ref(20);
	const fontWeight = ref<400 | 700>(400);
	const textAlign = ref<TextAlign>("left");
	const textColor = ref("#172033");
	const stickyFillColor = ref(STICKY_THEMES[0]!.fillColor);
	const tapeState = ref<"hidden" | "peeling" | "sticking">("hidden");
	let tapeAnimTimer: ReturnType<typeof setTimeout> | null = null;
	const clearTapeTimer = () => {
		if (tapeAnimTimer) {
			clearTimeout(tapeAnimTimer);
			tapeAnimTimer = null;
		}
	};
	const shouldSkipTapeAnim = () =>
		import.meta.env.MODE === "test" ||
		(typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
	const stickyTheme = computed(() => resolveStickyTheme(stickyFillColor.value));
	const stickySurfaceStyle = computed(() =>
		kind.value === "sticky"
			? {
				background: `linear-gradient(135deg, ${stickyTheme.value.bgStart} 0%, ${stickyTheme.value.bgEnd} 100%)`,
				outlineColor: stickyTheme.value.border,
				boxShadow: `0 12px 24px -6px ${stickyTheme.value.shadow}, 0 2px 6px rgba(15, 23, 42, 0.05)`,
			}
			: undefined
	);
	const scale = ref(1);
	const lineScale = ref(1);
	let textLayout: SceneElementDescriptor["textLayout"];
	let matrix: AffineMatrix = [1, 0, 0, 1, 0, 0];
	const composing = ref(false);
	let resolveRequest: ((value: string | null) => void) | null = null;
	let changeListener: ((value: string, reason: "input" | "ime") => void) | null = null;
	let styleListener: ((style: Partial<SceneElementStyle>) => void) | null = null;
	let activeElementId: string | null = null;
	let groupBoundaryListener: (() => void) | null = null;
	let remoteTextListener: (() => string | null) | null = null;
	let remoteTextPending = false;
	let activeBox: aabbBox | null = null;
	let getCanvasRect: (() => { left: number; top: number; width: number; height: number }) | null = null;
	let boxListener: ((box: aabbBox) => boolean | void) | null = null;
	let resize: { pointerId: number; handle: number; x: number; y: number; box: aabbBox } | null = null;

	const updateEditorPosition = () => {
		if (!activeBox || !getCanvasRect) return;
		const canvas = getCanvasRect();
		if (textLayout) {
			scale.value = canvas.width / textLayout.referenceWidth;
			lineScale.value = textLayout.aspectRatio * canvas.height / canvas.width;
		}
		const [a, b, c, d, x, y] = matrix;
		editorStyle.value = {
			left: `${canvas.left + (a * activeBox.minX + c * activeBox.minY + x) * canvas.width}px`,
			top: `${canvas.top + (b * activeBox.minX + d * activeBox.minY + y) * canvas.height}px`,
			width: `${activeBox.width * canvas.width}px`,
			height: `${activeBox.height * canvas.height}px`,
			transformOrigin: "top left",
			transform: `matrix(${a}, ${b * canvas.height / canvas.width}, ${c * canvas.width / canvas.height}, ${d}, 0, 0)`,
		};
	};

	const moveResize = (event: PointerEvent) => {
		if (!resize || event.pointerId !== resize.pointerId || !getCanvasRect) return;
		const canvas = getCanvasRect();
		const screenX = (event.clientX - resize.x) / Math.max(1, canvas.width);
		const screenY = (event.clientY - resize.y) / Math.max(1, canvas.height);
		const [a, b, c, d] = matrix;
		const determinant = a * d - b * c;
		if (!determinant) return;
		const dx = (d * screenX - c * screenY) / determinant;
		const dy = (a * screenY - b * screenX) / determinant;
		const minimumWidth = 16 / Math.max(1, canvas.width);
		const minimumHeight = 16 / Math.max(1, canvas.height);
		let { minX, minY, maxX, maxY } = resize.box;
		if ([1, 7, 8].includes(resize.handle)) minX = Math.max(0, Math.min(maxX - minimumWidth, minX + dx));
		if ([3, 4, 5].includes(resize.handle)) maxX = Math.min(1, Math.max(minX + minimumWidth, maxX + dx));
		if ([1, 2, 3].includes(resize.handle)) minY = Math.max(0, Math.min(maxY - minimumHeight, minY + dy));
		if ([5, 6, 7].includes(resize.handle)) maxY = Math.min(1, Math.max(minY + minimumHeight, maxY + dy));
		activeBox = { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
		updateEditorPosition();
	};

	const finishResize = (event: PointerEvent) => {
		if (!resize || event.pointerId !== resize.pointerId) return;
		const previous = resize.box;
		resize = null;
		window.removeEventListener("pointermove", moveResize);
		window.removeEventListener("pointerup", finishResize);
		window.removeEventListener("pointercancel", cancelResize);
		if (activeBox && JSON.stringify(previous) !== JSON.stringify(activeBox) && boxListener?.({ ...activeBox }) === false) {
			activeBox = previous;
			updateEditorPosition();
		}
		focusEditor();
	};

	const cancelResize = (event: PointerEvent) => {
		if (!resize || event.pointerId !== resize.pointerId) return;
		activeBox = resize.box;
		updateEditorPosition();
		finishResize(event);
	};

	const beginResize = (event: PointerEvent, handle: number) => {
		if (!activeBox || !getCanvasRect) return;
		event.preventDefault();
		event.stopPropagation();
		resize = { pointerId: event.pointerId, handle, x: event.clientX, y: event.clientY, box: { ...activeBox } };
		window.addEventListener("pointermove", moveResize);
		window.addEventListener("pointerup", finishResize);
		window.addEventListener("pointercancel", cancelResize);
	};

	const inputStyle = computed(() => ({
		fontFamily: fontFamily.value,
		fontSize: `${fontSize.value * scale.value}px`,
		lineHeight: String(1.5 * lineScale.value),
		padding: `${fontSize.value * scale.value * (kind.value === "sticky" ? 0.85 : 0.4)}px`,
		color: textColor.value,
		fontWeight: String(fontWeight.value),
		textAlign: textAlign.value,
	}));

	const focusEditor = () => void nextTick(() => textarea.value?.focus());

	const TEXT_COLORS = [
		{ value: "#172033", label: "墨黑" },
		{ value: "#4f46e5", label: "靛蓝" },
		{ value: "#e11d48", label: "玫红" },
		{ value: "#059669", label: "翠绿" },
		{ value: "#d97706", label: "琥珀" },
		{ value: "#64748b", label: "石板灰" },
	] as const;

	const emitStyle = () => {
		styleListener?.({
			fontFamily: fontFamily.value,
			fontSize: fontSize.value,
			fontWeight: fontWeight.value,
			textAlign: textAlign.value,
			color: textColor.value,
		});
		focusEditor();
	};

	const setTextColor = (color: string) => {
		textColor.value = color;
		emitStyle();
	};

	const changeFontSize = (delta: number) => {
		fontSize.value = Math.max(10, Math.min(96, fontSize.value + delta));
		emitStyle();
	};

	const setAlignment = (alignment: TextAlign) => {
		textAlign.value = alignment;
		emitStyle();
	};

	const toggleBold = () => {
		fontWeight.value = fontWeight.value === 700 ? 400 : 700;
		emitStyle();
	};

	const setStickyColor = (fillColor: string) => {
		stickyFillColor.value = fillColor;
		styleListener?.({ fillColor });
		focusEditor();
	};

	const close = (value: string | null) => {
		if (!visible.value) return;
		clearTapeTimer();
		tapeState.value = "hidden";
		visible.value = false;
		const resolve = resolveRequest;
		resolveRequest = null;
		changeListener = null;
		styleListener = null;
		activeElementId = null;
		groupBoundaryListener = null;
		remoteTextListener = null;
		remoteTextPending = false;
		boxListener = null;
		resize = null;
		window.removeEventListener("pointermove", moveResize);
		window.removeEventListener("pointerup", finishResize);
		window.removeEventListener("pointercancel", cancelResize);
		activeBox = null;
		getCanvasRect = null;
		window.removeEventListener("resize", updateEditorPosition);
		window.removeEventListener("scroll", updateEditorPosition, true);
		resolve?.(value);
	};

	const submit = () => {
		const trimmed = draft.value.trim();
		if (!trimmed) {
			close(null);
			return;
		}
		if (kind.value === "sticky" && !shouldSkipTapeAnim()) {
			if (tapeState.value === "sticking") return;
			clearTapeTimer();
			tapeState.value = "sticking";
			const finalValue = draft.value;
			tapeAnimTimer = setTimeout(() => {
				tapeAnimTimer = null;
				close(finalValue);
			}, 250);
			return;
		}
		close(draft.value);
	};
	const cancel = () => close(null);

	const handleKeydown = (event: KeyboardEvent) => {
		if (composing.value) return;
		if (event.key === "Escape") {
			event.preventDefault();
			cancel();
			return;
		}
		if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
			event.preventDefault();
			submit();
		}
	};

	const handleInput = (event: Event) => {
		if (composing.value) return;
		changeListener?.((event.target as HTMLTextAreaElement).value, "input");
	};
	const handleCompositionStart = () => {
		composing.value = true;
	};

	const handleCompositionEnd = (event: CompositionEvent) => {
		composing.value = false;
		changeListener?.((event.target as HTMLTextAreaElement).value, "ime");
		if (remoteTextPending) refreshRemoteText();
	};

	const open = (input: {
		kind: TextKind;
		elementId: string;
		box: aabbBox;
		isExisting?: boolean;
		getCanvasRect?: () => { left: number; top: number; width: number; height: number };
		initialText?: string;
		textLayout?: SceneElementDescriptor["textLayout"];
		matrix?: AffineMatrix;
		initialStyle?: Partial<SceneElementStyle>;
		onChange?: (value: string, reason: "input" | "ime") => void;
		onStyleChange?: (style: Partial<SceneElementStyle>) => void;
		onGroupBoundary?: () => void;
		onRemoteText?: () => string | null;
		onBoxChange?: (box: aabbBox) => boolean | void;
	}) => {
		if (resolveRequest) resolveRequest(null);
		clearTapeTimer();
		composing.value = false;
		kind.value = input.kind;
		textLayout = input.textLayout;
		matrix = input.matrix ?? [1, 0, 0, 1, 0, 0];
		scale.value = 1;
		lineScale.value = 1;
		textColor.value = input.initialStyle?.color ?? "#172033";
		stickyFillColor.value = resolveStickyTheme(input.initialStyle?.fillColor).fillColor;
		draft.value = input.initialText ?? "";
		changeListener = input.onChange ?? null;
		styleListener = input.onStyleChange ?? null;
		activeElementId = input.elementId;
		groupBoundaryListener = input.onGroupBoundary ?? null;
		remoteTextListener = input.onRemoteText ?? null;
		remoteTextPending = false;
		boxListener = input.onBoxChange ?? null;
		fontFamily.value = input.initialStyle?.fontFamily ?? "Arial, sans-serif";
		fontSize.value = input.initialStyle?.fontSize ?? 20;
		fontWeight.value = input.initialStyle?.fontWeight ?? 400;
		textAlign.value = input.initialStyle?.textAlign ?? "left";

		activeBox = { ...input.box };
		getCanvasRect = input.getCanvasRect ?? (() => ({ left: 0, top: 0, width: window.innerWidth, height: window.innerHeight }));
		updateEditorPosition();
		window.addEventListener("resize", updateEditorPosition);
		window.addEventListener("scroll", updateEditorPosition, true);
		visible.value = true;
		if (input.kind === "sticky" && input.isExisting && !shouldSkipTapeAnim()) {
			tapeState.value = "peeling";
			tapeAnimTimer = setTimeout(() => {
				tapeAnimTimer = null;
				if (tapeState.value === "peeling") tapeState.value = "hidden";
			}, 270);
		} else {
			tapeState.value = "hidden";
		}
		focusEditor();
		return new Promise<string | null>((resolve) => {
			resolveRequest = resolve;
		});
	};

	const refreshRemoteText = () => {
		remoteTextPending = false;
		const next = remoteTextListener?.();
		if (next == null || next === draft.value) return;
		const old = draft.value;
		let prefix = 0;
		while (prefix < old.length && prefix < next.length && old[prefix] === next[prefix]) prefix++;
		let suffix = 0;
		while (suffix < old.length - prefix && suffix < next.length - prefix && old[old.length - 1 - suffix] === next[next.length - 1 - suffix]) suffix++;
		const adjust = (position: number) => position <= prefix ? position : position >= old.length - suffix ? position + next.length - old.length : prefix;
		const start = adjust(textarea.value?.selectionStart ?? 0);
		const end = adjust(textarea.value?.selectionEnd ?? 0);
		draft.value = next;
		void nextTick(() => textarea.value?.setSelectionRange(start, end));
	};
	const notifyRemotePatch = (elementId: string) => {
		if (!visible.value || activeElementId !== elementId) return;
		groupBoundaryListener?.();
		if (composing.value) remoteTextPending = true;
		else refreshRemoteText();
	};

	onBeforeUnmount(() => close(null));
	defineExpose({ open, notifyRemotePatch, submit });
</script>

<template>
	<Teleport to="body">
		<Transition name="text-editor-pop">
			<section
				v-if="visible"
				class="room-text-editor-shell"
				:class="{ 'is-sticky': kind === 'sticky' }"
				:style="editorStyle"
				role="dialog"
				aria-label="文字编辑器"
				@pointerdown.stop
			>
				<div v-if="kind === 'text'" class="room-text-toolbar af-room-popover af-room-ribbon-bar" role="toolbar" aria-label="文字排版">
					<select v-model="fontFamily" aria-label="字体" @change="emitStyle">
						<option value="Arial, sans-serif">默认字体</option>
						<option value="Microsoft YaHei UI, sans-serif">微软雅黑</option>
						<option value="SimSun, serif">宋体</option>
						<option value="JetBrains Mono, Consolas, monospace">等宽字体</option>
					</select>
					<div class="toolbar-group size-group">
						<button type="button" aria-label="减小字号" @click="changeFontSize(-2)"><Minus :size="14" /></button>
						<span>{{ fontSize }}</span>
						<button type="button" aria-label="增大字号" @click="changeFontSize(2)"><Plus :size="14" /></button>
					</div>
					<div class="toolbar-group">
						<button type="button" aria-label="粗体" :class="{ active: fontWeight === 700 }" @click="toggleBold"><Bold :size="15" /></button>
						<button type="button" aria-label="左对齐" :class="{ active: textAlign === 'left' }" @click="setAlignment('left')"><AlignLeft :size="15" /></button>
						<button type="button" aria-label="居中" :class="{ active: textAlign === 'center' }" @click="setAlignment('center')"><AlignCenter :size="15" /></button>
						<button type="button" aria-label="右对齐" :class="{ active: textAlign === 'right' }" @click="setAlignment('right')"><AlignRight :size="15" /></button>
					</div>
					<div class="toolbar-group color-group" role="group" aria-label="文字颜色">
						<button
							v-for="c in TEXT_COLORS"
							:key="c.value"
							type="button"
							class="text-color-dot"
							:class="{ active: textColor.toLowerCase() === c.value }"
							:style="{ backgroundColor: c.value }"
							:aria-label="`文字颜色：${c.label}`"
							:title="c.label"
							@click="setTextColor(c.value)"
						></button>
					</div>
					<div class="toolbar-spacer"></div>
					<button type="button" class="toolbar-action" aria-label="取消" @click="cancel"><X :size="15" /></button>
					<button type="button" class="toolbar-action confirm" aria-label="完成" @click="submit"><Check :size="15" /></button>
				</div>

				<div class="room-text-editor" :class="{ 'room-text-editor--sticky': kind === 'sticky', 'is-composing': composing }" :style="stickySurfaceStyle">
					<div
						v-if="kind === 'sticky' && tapeState !== 'hidden'"
						class="room-sticky-tape"
						:class="`is-${tapeState}`"
						aria-hidden="true"
					></div>
					<template v-if="kind === 'text'">
						<span v-for="handle in 8" :key="handle" class="selection-handle" :class="`handle-${handle}`" aria-hidden="true" @pointerdown="beginResize($event, handle)"></span>
					</template>
					<textarea
						ref="textarea"
						v-model="draft"
						class="room-text-editor__input"
						:style="inputStyle"
						:placeholder="kind === 'sticky' ? '写下一件值得留下的事…' : '输入文字'"
						spellcheck="false"
						@keydown="handleKeydown"
						@input="handleInput"
						@compositionstart="handleCompositionStart"
						@compositionend="handleCompositionEnd"
					></textarea>
					<footer v-if="kind === 'sticky'" class="room-text-editor__footer af-room-popover af-room-ribbon-bar" role="toolbar" aria-label="便签排版与纸色">
						<div class="room-sticky-swatches" role="group" aria-label="便签纸色">
							<button
								v-for="theme in STICKY_THEMES"
								:key="theme.id"
								type="button"
								class="room-sticky-swatch"
								:class="{ active: stickyTheme.id === theme.id }"
								:style="{ backgroundColor: theme.swatch, borderColor: theme.border }"
								:aria-label="theme.label"
								:title="theme.label"
								@click="setStickyColor(theme.fillColor)"
							></button>
						</div>
						<div class="toolbar-group size-group">
							<button type="button" aria-label="减小字号" @click="changeFontSize(-2)"><Minus :size="13" /></button>
							<span>{{ fontSize }}</span>
							<button type="button" aria-label="增大字号" @click="changeFontSize(2)"><Plus :size="13" /></button>
						</div>
						<div class="toolbar-group">
							<button type="button" aria-label="粗体" :class="{ active: fontWeight === 700 }" @click="toggleBold"><Bold :size="14" /></button>
							<button type="button" aria-label="左对齐" :class="{ active: textAlign === 'left' }" @click="setAlignment('left')"><AlignLeft :size="14" /></button>
							<button type="button" aria-label="居中" :class="{ active: textAlign === 'center' }" @click="setAlignment('center')"><AlignCenter :size="14" /></button>
							<button type="button" aria-label="右对齐" :class="{ active: textAlign === 'right' }" @click="setAlignment('right')"><AlignRight :size="14" /></button>
						</div>
						<div class="toolbar-group color-group" role="group" aria-label="文字颜色">
							<button
								v-for="c in TEXT_COLORS.slice(0, 4)"
								:key="c.value"
								type="button"
								class="text-color-dot"
								:class="{ active: textColor.toLowerCase() === c.value }"
								:style="{ backgroundColor: c.value }"
								:aria-label="`文字颜色：${c.label}`"
								:title="c.label"
								@click="setTextColor(c.value)"
							></button>
						</div>
						<div class="room-text-editor__actions">
							<button type="button" aria-label="取消" @click="cancel"><X :size="15" /></button>
							<button type="button" class="confirm" aria-label="完成" @click="submit"><Check :size="15" /></button>
						</div>
					</footer>
				</div>
			</section>
		</Transition>
	</Teleport>
</template>

<style scoped>
	.room-text-editor-shell {
		position: fixed;
		z-index: 80;
		isolation: isolate;
	}

	.room-text-toolbar {
		position: absolute;
		left: 0;
		bottom: calc(100% + 12px);
		display: flex;
		align-items: center;
		gap: 6px;
		width: max-content;
		min-width: 100%;
		padding: 7px 8px 6px;
		border-radius: 15px;
	}

	.room-text-toolbar select {
		height: 30px;
		max-width: 112px;
		border: 1px solid rgba(226, 232, 240, 0.9);
		border-radius: 9px;
		outline: 0;
		background: #f8fafc;
		padding: 0 8px;
		color: #334155;
		font: 600 12px/1 var(--entry-font, "Microsoft YaHei UI", sans-serif);
		cursor: pointer;
	}

	.toolbar-group { display: flex; align-items: center; gap: 3px; padding-left: 7px; border-left: 1px solid #e2e8f0; }
	.toolbar-group button,
	.toolbar-action {
		display: grid;
		width: 28px;
		height: 28px;
		place-items: center;
		border: 0;
		border-radius: 8px;
		background: transparent;
		color: #475569;
		cursor: pointer;
		transition: background-color 140ms ease, color 140ms ease, transform 120ms ease;
	}
	.toolbar-group button:hover,
	.toolbar-group button.active,
	.toolbar-action:hover { background: #eef2ff; color: #4f46e5; }
	.color-group { gap: 5px; }
	.text-color-dot {
		width: 16px !important;
		height: 16px !important;
		border-radius: 9999px !important;
		border: 1.5px solid rgba(255, 255, 255, 0.9) !important;
		box-shadow: 0 0 0 1px rgba(15, 23, 42, 0.14);
	}
	.text-color-dot:hover { transform: scale(1.16); background-color: inherit !important; }
	.text-color-dot.active { box-shadow: 0 0 0 2px #ffffff, 0 0 0 3.5px #4f46e5; transform: scale(1.1); }
	.size-group span { min-width: 24px; color: #334155; text-align: center; font: 700 12px/1 var(--entry-mono, Inter, sans-serif); font-variant-numeric: tabular-nums; }
	.toolbar-spacer { flex: 1; min-width: 4px; }
	.toolbar-action.confirm { background: #4f46e5; color: white; box-shadow: 0 4px 10px -2px rgba(79, 70, 229, 0.35); }
	.toolbar-action.confirm:hover { background: #4338ca; color: white; }

	.room-text-editor {
		position: relative;
		display: flex;
		width: 100%;
		height: 100%;
		border: 0;
		border-radius: 6px;
		outline: 1.5px dashed rgba(79, 70, 229, 0.78);
		background: rgba(255, 255, 255, 0.65);
		box-shadow: 0 0 0 4px rgba(79, 70, 229, 0.08);
	}

	.selection-handle {
		position: absolute;
		z-index: 2;
		width: 9px;
		height: 9px;
		border-radius: 9999px;
		border: 2px solid #4f46e5;
		background: white;
		box-shadow: 0 1px 4px rgba(15, 23, 42, 0.18);
		transform: translate(-50%, -50%);
	}
	.handle-1 { left: 0; top: 0; }
	.handle-2 { left: 50%; top: 0; }
	.handle-3 { left: 100%; top: 0; }
	.handle-4 { left: 100%; top: 50%; }
	.handle-5 { left: 100%; top: 100%; }
	.handle-6 { left: 50%; top: 100%; }
	.handle-7 { left: 0; top: 100%; }
	.handle-8 { left: 0; top: 50%; }
	.handle-1, .handle-5 { cursor: nwse-resize; }
	.handle-3, .handle-7 { cursor: nesw-resize; }
	.handle-2, .handle-6 { cursor: ns-resize; }
	.handle-4, .handle-8 { cursor: ew-resize; }

	.room-text-editor--sticky {
		flex-direction: column;
		border: 0;
		outline: 1.25px solid rgba(234, 179, 8, 0.48);
		border-radius: 4px 12px 16px 16px;
		background: linear-gradient(135deg, #fefce8 0%, #fef08a 100%);
		box-shadow: 0 12px 24px -6px rgba(180, 130, 15, 0.15), 0 2px 6px rgba(15, 23, 42, 0.05);
	}

	.room-sticky-tape {
		position: absolute;
		top: -9px;
		left: 50%;
		width: clamp(42px, 28%, 76px);
		height: 18px;
		border-radius: 4px;
		background: linear-gradient(135deg, rgba(255, 255, 255, 0.9) 0%, rgba(248, 250, 252, 0.74) 100%);
		border: 1px solid rgba(15, 23, 42, 0.08);
		box-shadow: 0 2px 6px rgba(15, 23, 42, 0.11);
		transform: translateX(-50%) rotate(-1.6deg);
		pointer-events: none;
		z-index: 4;
	}

	.room-sticky-tape.is-peeling {
		animation: af-tape-peel-lr 260ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
	}

	.room-sticky-tape.is-sticking {
		animation: af-tape-stick-lr 240ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
	}

	@keyframes af-tape-peel-lr {
		0% {
			clip-path: inset(-6px -6px -6px -6px);
			transform: translateX(-50%) rotate(-1.6deg) translateY(0);
			opacity: 1;
		}
		55% {
			transform: translateX(-50%) rotate(-2.4deg) translateY(-3px);
			opacity: 0.95;
		}
		100% {
			clip-path: inset(-6px -6px -6px 105%);
			transform: translateX(-50%) rotate(-3.5deg) translateY(-5px);
			opacity: 0.2;
		}
	}

	@keyframes af-tape-stick-lr {
		0% {
			clip-path: inset(-6px 105% -6px -6px);
			transform: translateX(-50%) rotate(-2.8deg) translateY(-4px);
			opacity: 0.4;
		}
		75% {
			transform: translateX(-50%) rotate(-1.6deg) translateY(0.5px);
			opacity: 1;
		}
		100% {
			clip-path: inset(-6px -6px -6px -6px);
			transform: translateX(-50%) rotate(-1.6deg) translateY(0);
			opacity: 1;
		}
	}

	.room-text-editor__input {
		flex: 1;
		width: 100%;
		min-height: 0;
		resize: none;
		border: 0;
		outline: 0;
		background: transparent;
		padding: 10px 12px;
		color: #172033;
		line-height: 1.5;
		letter-spacing: 0;
		font-kerning: none;
		font-variant-ligatures: none;
		word-break: break-all;
		overflow-wrap: anywhere;
		caret-color: #4f46e5;
	}
	.room-text-editor:not(.room-text-editor--sticky):not(.is-composing) .room-text-editor__input { -webkit-text-fill-color: transparent; }
	.room-text-editor.is-composing:not(.room-text-editor--sticky) { background: white; }
	.room-text-editor__input::placeholder { color: rgba(71, 85, 105, 0.42); }
	.room-text-editor--sticky .room-text-editor__input { caret-color: #4f46e5; }

	.room-text-editor__footer {
		position: absolute;
		left: 50%;
		bottom: -52px;
		transform: translateX(-50%);
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		width: max-content;
		padding: 6px 8px 6px 10px;
		border-radius: 14px;
		background: rgba(255, 255, 255, 0.95);
		border: 1px solid rgba(226, 232, 240, 0.9);
		box-shadow: 0 12px 28px -8px rgba(15, 23, 42, 0.16), 0 2px 6px rgba(15, 23, 42, 0.05);
		backdrop-filter: blur(12px);
	}
	.room-sticky-swatches { display: flex; align-items: center; gap: 6px; padding-right: 8px; border-right: 1px solid #e2e8f0; }
	.room-sticky-swatch {
		width: 18px;
		height: 18px;
		border-radius: 9999px;
		border: 1.5px solid transparent;
		cursor: pointer;
		transition: transform 140ms ease, box-shadow 140ms ease;
	}
	.room-sticky-swatch:hover { transform: scale(1.15); }
	.room-sticky-swatch.active { transform: scale(1.12); box-shadow: 0 0 0 2px #ffffff, 0 0 0 3.5px #4f46e5; }
	.room-text-editor__actions { display: flex; gap: 6px; }
	.room-text-editor__actions button {
		display: grid;
		width: 28px;
		height: 28px;
		place-items: center;
		border: 0;
		border-radius: 9px;
		background: #f1f5f9;
		color: #475569;
		cursor: pointer;
		transition: background-color 140ms ease, color 140ms ease, transform 120ms ease;
	}
	.room-text-editor__actions button:hover { background: #e2e8f0; color: #0f172a; }
	.room-text-editor__actions .confirm { background: #4f46e5; color: white; box-shadow: 0 4px 10px -2px rgba(79, 70, 229, 0.35); }
	.room-text-editor__actions .confirm:hover { background: #4338ca; color: white; }

	.text-editor-pop-enter-active,
	.text-editor-pop-leave-active { transition: opacity 120ms ease, transform 140ms ease; }
	.text-editor-pop-enter-from,
	.text-editor-pop-leave-to { opacity: 0; transform: translateY(3px) scale(0.99); }
</style>
