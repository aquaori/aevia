<!-- File role: toolbar UI plus local toolbar-only interactions like dragging, sliders, and color picking. -->
<script setup lang="ts">
	import { ref, onMounted, onUnmounted } from "vue";
	import {
		Pencil,
		Eraser,
		RotateCcw,
		RotateCw,
		Trash2,
		Maximize,
		Minimize,
		MousePointer2,
		ChevronLeft,
		ChevronRight,
		Grip,
		PenTool,
		Highlighter,
		Minus,
		ArrowUpRight,
		Square,
		Circle,
		Type,
		StickyNote,
		Shapes,
	} from "lucide-vue-next";
	import type { EditorTool, StrokePattern } from "@collaborative-whiteboard/shared";
	import { builtinToolRegistry } from "../scene/toolRegistry";
	import { stickerAssets } from "../scene/stickerAssets";
	type Tool = EditorTool;
	type ActiveMenu = "pen" | "eraser" | "color" | "more" | null;
	const penTools = builtinToolRegistry.list().filter((tool) => tool.inputMode === "freehand").map((tool) => ({ ...tool, id: tool.id as Tool }));
	const moreTools = [
		...builtinToolRegistry.list().filter((tool) => ["shape", "text"].includes(tool.inputMode)).map((tool) => ({ id: tool.id as Tool, label: tool.label })),
		...builtinToolRegistry.list().filter((tool) => tool.id === "object-eraser").map((tool) => ({ id: tool.id as Tool, label: tool.label })),
	];
	const stickerTrayOpen = ref(false);
	const COLORS = [
		"#000000",
		"#ef4444",
		"#f97316",
		"#fbbf24",
		"#84cc16",
		"#22c55e",
		"#06b6d4",
		"#3b82f6",
		"#6366f1",
		"#a855f7",
		"#ec4899",
		"#ffffff",
	] as const;

	const props = defineProps<{
		activeMenu: ActiveMenu;
		currentTool: Tool;
		currentColor: string;
		currentSize: number;
		currentStrokePattern: StrokePattern;
		currentSticker: string;
		isFullscreen: boolean;
		isToolbarCollapsed: boolean;
		snapToShape?: boolean;
		toggleFullscreen: () => void;
		toggleMenu: (menu: "pen" | "eraser" | "color" | "more") => void;
		setTool: (tool: Tool) => void;
		setColor: (color: string) => void;
		setStrokePattern: (pattern: StrokePattern) => void;
		setSticker: (sticker: string) => void;
		clearCanvas: () => void;
		undo: () => void;
		redo: () => void;
		updateCurrentSize: (size: number) => void;
		setSizePreview: (visible: boolean) => void;
		onToggleCollapsed: (collapsed: boolean) => void;
		onToggleSnapToShape?: (enabled: boolean) => void;
	}>();

	const THUMB_WIDTH = 56;
	const PADDING = 4;
	const sliderX = ref(0);
	const sliderTrackRef = ref<HTMLDivElement | null>(null);
	const isDraggingToolbar = ref(false);
	const toolbarX = ref(
		typeof window !== "undefined" ? window.innerWidth / 2 : 0
	);
	const toolbarY = ref(
		typeof window !== "undefined" ? window.innerHeight - 48 : 0
	);

	let dragStartX = 0;
	let dragStartY = 0;
	let initialToolbarX = 0;
	let initialToolbarY = 0;

	const handleSizeInput = (event: Event) => {
		const value = Number((event.target as HTMLInputElement).value);
		if (!Number.isNaN(value)) {
			props.updateCurrentSize(value);
		}
	};

	const handleSliderMove = (event: MouseEvent | TouchEvent) => {
		if (!sliderTrackRef.value) return;
		const clientX =
			"touches" in event ? (event.touches[0]?.clientX ?? 0) : event.clientX;
		const trackRect = sliderTrackRef.value.getBoundingClientRect();
		const rawX = clientX - trackRect.left - THUMB_WIDTH / 2;
		const maxDist = trackRect.width - THUMB_WIDTH - PADDING * 2;
		sliderX.value = Math.max(0, Math.min(rawX, maxDist));
	};

	const handleSliderEnd = () => {
		if (!sliderTrackRef.value) return;
		const trackRect = sliderTrackRef.value.getBoundingClientRect();
		const maxDist = trackRect.width - THUMB_WIDTH - PADDING * 2;
		if (sliderX.value >= maxDist * 0.9) {
			props.clearCanvas();
			props.setTool("pen");
		}
		sliderX.value = 0;
		window.removeEventListener("mousemove", handleSliderMove);
		window.removeEventListener("mouseup", handleSliderEnd);
		window.removeEventListener("touchmove", handleSliderMove);
		window.removeEventListener("touchend", handleSliderEnd);
	};

	const handleSliderStart = (event: MouseEvent | TouchEvent) => {
		handleSliderMove(event);
		window.addEventListener("mousemove", handleSliderMove);
		window.addEventListener("mouseup", handleSliderEnd);
		window.addEventListener("touchmove", handleSliderMove);
		window.addEventListener("touchend", handleSliderEnd);
	};

	const startDragToolbar = (event: PointerEvent) => {
		if ((event.target as HTMLElement).closest("button, input, .slider-track")) return;
		isDraggingToolbar.value = true;
		dragStartX = event.clientX;
		dragStartY = event.clientY;
		initialToolbarX = toolbarX.value;
		initialToolbarY = toolbarY.value;
		(event.target as HTMLElement).setPointerCapture(event.pointerId);
	};

	const onDragToolbar = (event: PointerEvent) => {
		if (!isDraggingToolbar.value) return;
		const dx = event.clientX - dragStartX;
		const dy = event.clientY - dragStartY;
		const margin = 20;
		const maxX = window.innerWidth - margin;
		const maxY = window.innerHeight - margin;
		toolbarX.value = Math.max(margin, Math.min(initialToolbarX + dx, maxX));
		toolbarY.value = Math.max(margin, Math.min(initialToolbarY + dy, maxY));
	};

	const stopDragToolbar = (event: PointerEvent) => {
		if (!isDraggingToolbar.value) return;
		isDraggingToolbar.value = false;
		(event.target as HTMLElement).releasePointerCapture(event.pointerId);
	};

	const syncToolbarPosition = () => {
		toolbarX.value = window.innerWidth / 2;
		toolbarY.value = window.innerHeight - 48;
	};

	onMounted(() => {
		window.addEventListener("resize", syncToolbarPosition);
	});

	onUnmounted(() => {
		window.removeEventListener("resize", syncToolbarPosition);
		window.removeEventListener("mousemove", handleSliderMove);
		window.removeEventListener("mouseup", handleSliderEnd);
		window.removeEventListener("touchmove", handleSliderMove);
		window.removeEventListener("touchend", handleSliderEnd);
	});
</script>

<template>
	<div
		class="fixed z-20 touch-none flex items-center justify-center"
		:style="{
			left: toolbarX + 'px',
			top: toolbarY + 'px',
			transform: 'translate(-50%, -50%)',
			cursor: isDraggingToolbar ? 'grabbing' : 'grab',
		}"
		@pointerdown="startDragToolbar"
		@pointermove="onDragToolbar"
		@pointerup="stopDragToolbar"
		@pointercancel="stopDragToolbar"
	>
		<transition name="toolbar-pop" mode="out-in">
			<div
				v-if="!props.isToolbarCollapsed"
				key="expanded"
				class="pointer-events-auto af-room-dock p-1.5 hmd:p-2 rounded-2xl flex items-center gap-1 hmd:gap-1.5"
			>
				<button
					@click.stop="props.onToggleCollapsed(true)"
					class="p-1.5 hmd:p-2 cursor-pointer rounded-xl text-slate-400 hover:bg-slate-100/80 hover:text-slate-600 active:scale-95 transition-all shrink-0 z-10"
					title="收起工具栏"
				>
					<ChevronRight class="w-4 h-4 hmd:w-5 hmd:h-5 transition-transform" />
				</button>

				<div class="relative shrink-0">
					<button
						@click="props.setTool('cursor')"
						class="p-2 hmd:p-3 cursor-pointer rounded-xl active:scale-95 transition-all"
						:class="
							props.currentTool === 'cursor'
								? 'af-room-tool-active'
								: 'text-slate-500 hover:bg-slate-100/80 hover:text-slate-700'
						"
					>
						<MousePointer2 class="w-4 h-4 hmd:w-5 hmd:h-5" />
					</button>
				</div>

				<div class="relative shrink-0">
					<transition
						enter-active-class="transition duration-200"
						enter-from-class="opacity-0 translate-y-4 scale-95"
						enter-to-class="opacity-100 translate-y-0 scale-100"
						leave-active-class="transition duration-150"
						leave-from-class="opacity-100 translate-y-0 scale-100"
						leave-to-class="opacity-0 translate-y-4 scale-95"
					>
						<div
							v-if="props.activeMenu === 'pen'"
							class="af-room-popover af-room-ribbon-bar absolute bottom-full left-1/2 -translate-x-1/2 mb-4 p-3 hmd:p-4 rounded-2xl w-64 origin-bottom"
						>
							<div class="grid grid-cols-3 gap-1.5 mb-3">
								<button
									v-for="tool in penTools"
									:key="tool.id"
									@click="props.setTool(tool.id)"
									class="rounded-xl px-2 py-2 text-xs font-semibold transition-all cursor-pointer"
									:class="props.currentTool === tool.id ? 'af-room-tool-active' : 'text-slate-500 hover:bg-slate-100/80 hover:text-slate-700'"
								>{{ tool.label }}</button>
							</div>
							<div
								class="text-[10px] hmd:text-xs font-bold text-slate-400 mb-1.5 hmd:mb-2 flex justify-between"
							>
								<span>画笔粗细</span>
								<span class="font-mono text-indigo-600 tabular-nums">{{ props.currentSize }}px</span>
							</div>
							<input
								:value="props.currentSize"
								@input="handleSizeInput"
								@pointerdown="props.setSizePreview(true)"
								@pointerup="props.setSizePreview(false)"
								@pointercancel="props.setSizePreview(false)"
								type="range"
								min="1"
								max="30"
								class="af-room-range w-full h-1.5 hmd:h-2 bg-slate-200 rounded-lg appearance-none cursor-pointer"
							/>
							<div
								v-if="props.onToggleSnapToShape"
								class="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2"
							>
								<div>
									<div class="text-[11px] font-bold text-slate-700">停顿规整图形</div>
									<div class="text-[10px] text-slate-400">画完停顿 0.4s 自动吸附</div>
								</div>
								<button
									type="button"
									role="switch"
									:aria-checked="!!props.snapToShape"
									aria-label="停顿自动规整图形"
									@click.stop="props.onToggleSnapToShape(!props.snapToShape)"
									class="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer"
									:class="props.snapToShape ? 'bg-indigo-600' : 'bg-slate-200'"
								>
									<span
										class="inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform"
										:class="props.snapToShape ? 'translate-x-4.5' : 'translate-x-1'"
									></span>
								</button>
							</div>
						</div>
					</transition>
					<button
						@click="props.toggleMenu('pen')"
						class="p-2 hmd:p-3 cursor-pointer rounded-xl active:scale-95 transition-all relative z-10"
						:class="
							['pen', 'pencil', 'highlighter'].includes(props.currentTool) && props.activeMenu !== 'more'
								? 'af-room-tool-active'
								: 'text-slate-500 hover:bg-slate-100/80 hover:text-slate-700'
						"
					>
						<Highlighter v-if="props.currentTool === 'highlighter'" class="w-4 h-4 hmd:w-5 hmd:h-5" />
						<PenTool v-else-if="props.currentTool === 'pen'" class="w-4 h-4 hmd:w-5 hmd:h-5" />
						<Pencil v-else class="w-4 h-4 hmd:w-5 hmd:h-5" />
					</button>
				</div>

				<div class="relative shrink-0">
					<transition
						enter-active-class="transition duration-200"
						enter-from-class="opacity-0 translate-y-4 scale-95"
						enter-to-class="opacity-100 translate-y-0 scale-100"
						leave-active-class="transition duration-150"
						leave-from-class="opacity-100 translate-y-0 scale-100"
						leave-to-class="opacity-0 translate-y-4 scale-95"
					>
						<div
							v-if="props.activeMenu === 'eraser'"
							class="af-room-popover af-room-ribbon-bar absolute bottom-full left-1/2 -translate-x-1/2 mb-4 p-3 hmd:p-4 rounded-2xl w-48 hmd:w-56 origin-bottom"
						>
							<div class="space-y-3 hmd:space-y-4">
								<div>
									<div
										class="text-[10px] hmd:text-xs font-bold text-slate-400 mb-1.5 hmd:mb-2 flex justify-between"
									>
										<span>橡皮粗细</span>
										<span class="font-mono text-indigo-600 tabular-nums">{{ props.currentSize }}px</span>
									</div>
									<input
										:value="props.currentSize"
										@input="handleSizeInput"
										@pointerdown="props.setSizePreview(true)"
										@pointerup="props.setSizePreview(false)"
										@pointercancel="props.setSizePreview(false)"
										type="range"
										min="5"
										max="50"
										class="af-room-range w-full h-1.5 hmd:h-2 bg-slate-200 rounded-lg appearance-none cursor-pointer"
									/>
								</div>
								<div class="h-px bg-slate-100"></div>
								<div
									ref="sliderTrackRef"
									@mousedown="handleSliderStart"
									@touchstart.passive="handleSliderStart"
									class="slider-track relative h-8 hmd:h-10 bg-rose-50/70 border border-rose-100 rounded-xl flex items-center p-1 cursor-pointer overflow-hidden select-none"
								>
									<div
										class="absolute inset-0 flex items-center justify-center text-[9px] hmd:text-[10px] text-rose-400 font-bold uppercase tracking-wider"
									>
										滑动清空画布
									</div>
									<div
										class="absolute top-1 bottom-1 w-10 hmd:w-12 bg-white rounded-lg shadow-sm border border-rose-200 flex items-center justify-center text-rose-500 z-10"
										:style="{ transform: 'translateX(' + sliderX + 'px)' }"
									>
										<Trash2 class="w-3.5 h-3.5 hmd:w-4 hmd:h-4" />
									</div>
								</div>
							</div>
						</div>
					</transition>
					<button
						@click="props.toggleMenu('eraser')"
						class="p-2 hmd:p-3 cursor-pointer rounded-xl active:scale-95 transition-all relative z-10"
						:class="
							props.currentTool === 'eraser'
								? 'af-room-tool-active'
								: 'text-slate-500 hover:bg-slate-100/80 hover:text-slate-700'
						"
					>
						<Eraser class="w-4 h-4 hmd:w-5 hmd:h-5" />
					</button>
				</div>

				<div class="relative shrink-0">
					<transition
						enter-active-class="transition duration-200"
						enter-from-class="opacity-0 translate-y-4 scale-95"
						enter-to-class="opacity-100 translate-y-0 scale-100"
						leave-active-class="transition duration-150"
						leave-from-class="opacity-100 translate-y-0 scale-100"
						leave-to-class="opacity-0 translate-y-4 scale-95"
					>
						<div
							v-if="props.activeMenu === 'more'"
							class="af-room-popover af-room-ribbon-bar absolute bottom-full left-1/2 -translate-x-1/2 mb-4 p-2.5 pt-3 rounded-2xl w-72 origin-bottom"
						>
							<div class="grid grid-cols-4 gap-1">
								<button
									v-for="item in moreTools"
									:key="item.id"
									type="button"
									@click="stickerTrayOpen = false; props.setTool(item.id)"
									class="flex flex-col items-center gap-1 rounded-xl px-1 py-2 text-[10px] font-semibold transition-all cursor-pointer"
									:class="props.currentTool === item.id ? 'af-room-tool-active' : 'text-slate-500 hover:bg-slate-100/80 hover:text-slate-700'"
								>
									<Minus v-if="item.id === 'line'" class="w-4 h-4" />
									<ArrowUpRight v-else-if="item.id === 'arrow'" class="w-4 h-4" />
									<Square v-else-if="item.id === 'rectangle' || item.id === 'rounded-rectangle'" class="w-4 h-4" />
									<Circle v-else-if="item.id === 'ellipse'" class="w-4 h-4" />
									<Type v-else-if="item.id === 'text'" class="w-4 h-4" />
									<StickyNote v-else-if="item.id === 'sticky'" class="w-4 h-4" />
									<Eraser v-else class="w-4 h-4" />
									<span>{{ item.label }}</span>
								</button>

								<!-- Unified Tier-2 Entry for Sticker Drawer -->
								<button
									type="button"
									@click.stop="stickerTrayOpen = !stickerTrayOpen"
									class="flex flex-col items-center gap-1 rounded-xl px-1 py-2 text-[10px] font-semibold transition-all cursor-pointer"
									:class="stickerTrayOpen || props.currentTool === 'sticker' ? 'af-room-tool-active' : 'text-slate-500 hover:bg-slate-100/80 hover:text-slate-700'"
									title="展开贴纸表情库"
								>
									<span class="text-base leading-4">{{ props.currentSticker || '✨' }}</span>
									<span>贴纸表情</span>
								</button>
							</div>

							<!-- Tier-3 Sticker Row: expands directly below at identical row height so cursor lands right on the 1st sticker -->
							<div
								v-if="stickerTrayOpen || props.currentTool === 'sticker'"
								class="grid grid-cols-4 gap-1 mt-1"
							>
								<button
									v-for="asset in stickerAssets"
									:key="asset.key"
									type="button"
									@click="props.setSticker(asset.value)"
									class="flex flex-col items-center gap-1 rounded-xl px-1 py-2 text-[10px] font-semibold transition-all cursor-pointer active:scale-95"
									:class="props.currentTool === 'sticker' && props.currentSticker === asset.value ? 'af-room-tool-active' : 'bg-slate-50/90 text-slate-600 hover:bg-indigo-50/80 hover:text-indigo-600'"
								>
									<span class="text-base leading-4">{{ asset.value }}</span>
									<span>{{ asset.label }}</span>
								</button>
							</div>
							<div
								v-if="['line', 'arrow', 'rectangle', 'rounded-rectangle', 'ellipse'].includes(props.currentTool)"
								class="mt-2 border-t border-slate-100 pt-2"
							>
								<div class="mb-1.5 text-[10px] font-semibold text-slate-400">图形线型</div>
								<div class="grid grid-cols-5 gap-1">
									<button
										v-for="pattern in ([['solid', '实线'], ['dashed', '虚线'], ['dotted', '点线'], ['dash-dot', '点划'], ['double', '双线']] as const)"
										:key="pattern[0]"
										@click.stop="props.setStrokePattern(pattern[0])"
										class="rounded-lg px-1 py-1.5 text-[10px] font-medium transition-colors cursor-pointer"
										:class="props.currentStrokePattern === pattern[0] ? 'bg-indigo-600 text-white shadow-xs' : 'bg-slate-50 text-slate-500 hover:bg-slate-100'"
									>{{ pattern[1] }}</button>
								</div>
							</div>
						</div>
					</transition>
					<button
						@click="props.toggleMenu('more')"
						class="p-2 hmd:p-3 cursor-pointer rounded-xl active:scale-95 transition-all"
						:class="
							!['cursor', 'pen', 'pencil', 'highlighter', 'eraser'].includes(props.currentTool)
								? 'af-room-tool-active'
								: props.activeMenu === 'more'
									? 'bg-slate-100/90 text-slate-700'
									: 'text-slate-500 hover:bg-slate-100/80 hover:text-slate-700'
						"
						title="形状与内容"
					>
						<Shapes class="w-4 h-4 hmd:w-5 hmd:h-5" />
					</button>
				</div>

				<div class="w-px h-6 hmd:h-7 bg-slate-200/80 mx-0.5 hmd:mx-1 shrink-0"></div>

				<div class="relative shrink-0">
					<transition
						enter-active-class="transition duration-200"
						enter-from-class="opacity-0 translate-y-4 scale-95"
						enter-to-class="opacity-100 translate-y-0 scale-100"
						leave-active-class="transition duration-150"
						leave-from-class="opacity-100 translate-y-0 scale-100"
						leave-to-class="opacity-0 translate-y-4 scale-95"
					>
						<div
							v-if="props.activeMenu === 'color'"
							class="af-room-popover af-room-ribbon-bar absolute bottom-full left-1/2 -translate-x-1/2 mb-4 p-2.5 hmd:p-3 pt-3 rounded-2xl w-48 hmd:w-64 origin-bottom grid grid-cols-6 gap-1.5 hmd:gap-2"
						>
							<button
								v-for="c in COLORS"
								:key="c"
								@click="props.setColor(c)"
								class="w-6 h-6 cursor-pointer hmd:w-8 hmd:h-8 rounded-full border border-slate-200/80 shadow-xs hover:scale-115 active:scale-95 transition-transform relative"
								:style="{ backgroundColor: c }"
							>
								<div
									v-if="props.currentColor === c"
									class="absolute inset-0 flex items-center justify-center"
								>
									<div
										class="w-2 h-2 hmd:w-2.5 hmd:h-2.5 bg-white rounded-full shadow-sm"
										:class="{ 'bg-black': c === '#ffffff' }"
									></div>
								</div>
							</button>
						</div>
					</transition>
					<button
						@click="props.toggleMenu('color')"
						class="p-2 hmd:p-3 cursor-pointer rounded-xl active:scale-95 transition-all relative z-10 hover:bg-slate-100/80 group"
					>
						<div
							class="w-4 h-4 hmd:w-5 hmd:h-5 rounded-full ring-2 ring-white shadow-[0_0_0_1.5px_rgba(148,163,184,0.45)] group-hover:scale-110 transition-transform"
							:style="{ backgroundColor: props.currentColor }"
						></div>
					</button>
				</div>

				<div class="w-px h-6 hmd:h-7 bg-slate-200/80 mx-0.5 hmd:mx-1 shrink-0"></div>

				<div class="flex items-center bg-slate-100/85 border border-slate-200/60 rounded-xl p-0.5 space-x-0.5 shrink-0">
					<button
						@click="props.undo"
						class="p-1.5 hmd:p-2.5 cursor-pointer rounded-lg text-slate-500 hover:bg-white hover:text-indigo-600 hover:shadow-xs active:scale-95 transition-all disabled:opacity-30 disabled:hover:bg-transparent"
						title="撤销 (Ctrl+Z)"
					>
						<RotateCcw class="w-3.5 h-3.5 hmd:w-4 hmd:h-4" />
					</button>
					<button
						@click="props.redo"
						class="p-1.5 hmd:p-2.5 cursor-pointer rounded-lg text-slate-500 hover:bg-white hover:text-indigo-600 hover:shadow-xs active:scale-95 transition-all disabled:opacity-30 disabled:hover:bg-transparent"
						title="重做 (Ctrl+Y)"
					>
						<RotateCw class="w-3.5 h-3.5 hmd:w-4 hmd:h-4" />
					</button>
				</div>

				<button
					@click="props.toggleFullscreen"
					class="p-2 hmd:p-3 rounded-xl cursor-pointer text-slate-500 hover:bg-slate-100/80 hover:text-slate-700 active:scale-95 transition-all shrink-0"
					title="全屏 (F)"
				>
					<Maximize v-if="!props.isFullscreen" class="w-4 h-4 hmd:w-5 hmd:h-5" />
					<Minimize v-else class="w-4 h-4 hmd:w-5 hmd:h-5" />
				</button>

				<div class="w-px h-6 hmd:h-7 bg-slate-200/80 mx-0.5 hmd:mx-1 shrink-0"></div>

				<div
					class="px-1.5 hmd:px-2 py-1 text-slate-300 hover:text-indigo-500 cursor-grab active:cursor-grabbing shrink-0 transition-colors group"
					title="按住拖拽工具栏"
				>
					<Grip
						class="w-4 h-4 hmd:w-5 hmd:h-5 group-hover:scale-110 group-active:scale-100 transition-transform"
					/>
				</div>
			</div>

			<div
				v-else
				key="collapsed"
				class="pointer-events-auto af-room-dock p-1.5 hmd:p-2 rounded-2xl flex items-center gap-1 hmd:gap-1.5"
			>
				<button
					@click.stop="props.onToggleCollapsed(false)"
					class="p-1.5 hmd:p-2 cursor-pointer rounded-xl text-slate-400 hover:bg-slate-100/80 hover:text-slate-600 active:scale-95 transition-all shrink-0 z-10"
					title="展开工具栏"
				>
					<ChevronLeft class="w-4 h-4 hmd:w-5 hmd:h-5 transition-transform" />
				</button>

				<div class="relative shrink-0">
					<button
						class="p-2 hmd:p-3 cursor-pointer rounded-xl af-room-tool-active"
					>
						<MousePointer2
							v-if="props.currentTool === 'cursor'"
							class="w-4 h-4 hmd:w-5 hmd:h-5"
						/>
						<Pencil
							v-else-if="props.currentTool === 'pen'"
							class="w-4 h-4 hmd:w-5 hmd:h-5"
						/>
						<Eraser
							v-else-if="props.currentTool === 'eraser'"
							class="w-4 h-4 hmd:w-5 hmd:h-5"
						/>
						<div
							v-else
							class="w-4 h-4 hmd:w-5 hmd:h-5 rounded-full"
							:style="{ backgroundColor: props.currentColor }"
						></div>
					</button>
				</div>

				<div class="w-px h-6 hmd:h-7 bg-slate-200/80 mx-0.5 hmd:mx-1 shrink-0"></div>

				<div
					class="px-1.5 hmd:px-2 py-1 text-slate-300 hover:text-indigo-500 cursor-grab active:cursor-grabbing shrink-0 transition-colors group"
					title="按住拖拽工具栏"
				>
					<Grip
						class="w-4 h-4 hmd:w-5 hmd:h-5 group-hover:scale-110 group-active:scale-100 transition-transform"
					/>
				</div>
			</div>
		</transition>
	</div>
</template>
