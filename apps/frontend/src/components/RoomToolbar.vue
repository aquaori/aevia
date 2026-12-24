<!-- File role: toolbar UI plus local toolbar-only interactions like dragging, sliders, and color picking. -->
<script setup lang="ts">
	import { computed, ref, watch, onMounted, onUnmounted } from "vue";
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
		Sparkles,
		SlidersHorizontal,
		Wand2,
		Flashlight,
		MessageCircle,
		PartyPopper,
		Flame,
		Heart,
		ThumbsUp,
		Timer,
		Download,
		Layers,
		Palette,
		Star,
		Zap,
		PowerOff,
		Puzzle,
		X,
	} from "lucide-vue-next";
	import type { EditorTool, StrokePattern } from "@collaborative-whiteboard/shared";
	import type {
		ApgBrushView,
		ApgCommandView,
		ApgPaletteView,
		ApgToolbarItemView,
		ApgToolView,
	} from "../service/apgCatalog";
	import { builtinToolRegistry } from "../scene/toolRegistry";
	import { resolveStickerAsset } from "../scene/stickerAssets";
	type Tool = EditorTool;
	type ActiveMenu = "pen" | "eraser" | "color" | "more" | "plugins" | null;
	const stickerTrayOpen = ref(false);
	const activeMorePluginKey = ref<string | null>(null);
	const activeDockPopoverKey = ref<string | null>(null);
	const activeModalItem = ref<ApgToolbarItemView | null>(null);
	const tempSubPopoverOpen = ref(false);
	const lastPluginCommandByKey = ref<Record<string, string>>({});

	const PLUGIN_ICON_MAP = {
		wand: Wand2,
		sparkles: Sparkles,
		flashlight: Flashlight,
		spotlight: Flashlight,
		message: MessageCircle,
		chat: MessageCircle,
		party: PartyPopper,
		flame: Flame,
		heart: Heart,
		"thumbs-up": ThumbsUp,
		timer: Timer,
		download: Download,
		layers: Layers,
		palette: Palette,
		sliders: SlidersHorizontal,
		star: Star,
		zap: Zap,
		"power-off": PowerOff,
		off: PowerOff,
		puzzle: Puzzle,
	} as const;

	const resolvePluginIcon = (icon?: string) => {
		if (!icon) return null;
		return PLUGIN_ICON_MAP[icon as keyof typeof PLUGIN_ICON_MAP] ?? null;
	};

	const props = defineProps<{
		activeMenu: ActiveMenu;
		currentTool: Tool;
		currentColor: string;
		currentSize: number;
		currentStrokePattern: StrokePattern;
		currentSticker: string;
		apgPalettes?: ApgPaletteView[];
		apgBrushes?: ApgBrushView[];
		apgTools?: ApgToolView[];
		apgToolbarItems?: ApgToolbarItemView[];
		apgCommands?: ApgCommandView[];
		apgBusy?: string;
		apgReady?: boolean;
		dotVoteState?: { active: boolean; brushing: boolean; remaining: number; topic: string };
		overlayToolState?: { mode: "none" | "laser" | "spotlight" | "reaction-brush"; emoji?: string };
		onToggleDotVoteBrush?: () => void;
		activateApgTool?: (tool: ApgToolView) => void;
		runApgCommand?: (pluginId: string, commandId: string) => void;
		onOpenPluginManager?: () => void;
		isFullscreen: boolean;
		isToolbarCollapsed: boolean;
		snapToShape?: boolean;
		toggleFullscreen: () => void;
		toggleMenu: (menu: "pen" | "eraser" | "color" | "more" | "plugins") => void;
		setTool: (tool: Tool) => void;
		setColor: (color: string) => void;
		activateApgBrush?: (brush: ApgBrushView) => void;
		toggleApgPalette?: (pluginId: string, enabled: boolean) => void;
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

	const penTools = computed(() => (props.apgTools ?? []).filter(tool => builtinToolRegistry.get(tool.base)?.inputMode === "freehand"));
	const eraserTools = computed(() =>
		(props.apgTools ?? [])
			.filter(tool => tool.base === "eraser" || tool.base === "object-eraser")
			.map(tool => ({
				...tool,
				contribution: tool,
				displayLabel: tool.base === "object-eraser" ? "整体擦除" : "局部擦除",
			}))
	);
	const moreTools = computed(() => (props.apgTools ?? []).filter(tool => !["cursor", "eraser", "object-eraser", "sticker"].includes(tool.base) && builtinToolRegistry.get(tool.base)?.inputMode !== "freehand")
		.map(tool => ({ ...tool, contribution: tool })));
	const stickerTools = computed(() => (props.apgTools ?? []).filter(tool => tool.base === "sticker")
		.map(tool => ({ ...tool, contribution: tool, stickerValue: tool.sticker ? resolveStickerAsset(tool.sticker, 1)!.value : "" })));
	const dockToolbarItems = computed(() => (props.apgToolbarItems ?? []).filter((item) => item.placement === "dock"));
	const moreToolbarItems = computed(() => (props.apgToolbarItems ?? []).filter((item) => item.placement === "more"));
	const activeMorePluginItem = computed(() =>
		moreToolbarItems.value.find((item) => `${item.pluginId}:${item.id}` === activeMorePluginKey.value) ?? null
	);
	const apgCommandGroups = computed(() => {
		const groups = new Map<string, { pluginId: string; pluginName: string; commands: ApgCommandView[] }>();
		for (const cmd of props.apgCommands ?? []) {
			let group = groups.get(cmd.pluginId);
			if (!group) {
				group = { pluginId: cmd.pluginId, pluginName: cmd.pluginName, commands: [] };
				groups.set(cmd.pluginId, group);
			}
			group.commands.push(cmd);
		}
		return Array.from(groups.values());
	});
	const isOverlayToolActive = computed(() =>
		(props.overlayToolState?.mode ?? "none") !== "none" || !!props.dotVoteState?.brushing
	);
	const isDrawerBuiltinActive = computed(() =>
		!isOverlayToolActive.value &&
		!["cursor", "pen", "pencil", "highlighter", "eraser", "object-eraser"].includes(props.currentTool)
	);
	const isTempOverlayDrawerTool = computed(() =>
		props.overlayToolState?.mode === "laser" ||
		props.overlayToolState?.mode === "spotlight" ||
		props.overlayToolState?.mode === "reaction-brush"
	);
	const showTempDrawerTool = computed(() =>
		props.activeMenu !== "more" && (isDrawerBuiltinActive.value || isTempOverlayDrawerTool.value)
	);
	const reactionBrushPluginItem = computed(() =>
		moreToolbarItems.value.find((item) => item.pluginId === "aevia.cursor-reactions" && item.kind === "popover") ?? null
	);
	const tempDrawerHasSubmenu = computed(() => {
		if (props.overlayToolState?.mode === "reaction-brush") return !!reactionBrushPluginItem.value?.items?.length;
		if (isTempOverlayDrawerTool.value) return false;
		return ["line", "arrow", "rectangle", "rounded-rectangle", "ellipse", "sticker"].includes(props.currentTool);
	});
	const tempDrawerLabel = computed(() => {
		if (props.overlayToolState?.mode === "laser") return "激光笔";
		if (props.overlayToolState?.mode === "spotlight") return "聚光灯";
		if (props.overlayToolState?.mode === "reaction-brush") return "礼花笔";
		const builtin = builtinToolRegistry.get(props.currentTool);
		return builtin?.label ?? "工具";
	});
	const handleTempDrawerClick = () => {
		if (!tempDrawerHasSubmenu.value) return;
		if (props.activeMenu) props.toggleMenu(props.activeMenu);
		tempSubPopoverOpen.value = !tempSubPopoverOpen.value;
	};
	watch(() => props.activeMenu, (next) => {
		if (next !== null) {
			activeDockPopoverKey.value = null;
			tempSubPopoverOpen.value = false;
		}
	});
	watch([() => props.currentTool, () => props.overlayToolState?.mode], () => {
		tempSubPopoverOpen.value = false;
	});
	const dismissLocalPopovers = () => {
		const wasOpen = tempSubPopoverOpen.value || activeDockPopoverKey.value !== null;
		tempSubPopoverOpen.value = false;
		activeDockPopoverKey.value = null;
		return wasOpen;
	};
	defineExpose({ dismissLocalPopovers });
	const handleDockPluginClick = (item: ApgToolbarItemView) => {
		const key = `${item.pluginId}:${item.id}`;
		if (props.activeMenu) {
			props.toggleMenu(props.activeMenu);
		}
		if (item.kind === "command" && item.command) {
			activeDockPopoverKey.value = null;
			props.runApgCommand?.(item.pluginId, item.command);
			return;
		}
		if (item.kind === "modal") {
			activeDockPopoverKey.value = null;
			activeModalItem.value = item;
			return;
		}
		activeDockPopoverKey.value = activeDockPopoverKey.value === key ? null : key;
	};
	const isMorePluginItemActive = (item: ApgToolbarItemView): boolean => {
		if (item.pluginId === "aevia.laser-pointer" && item.command === "toggle-laser") {
			return props.overlayToolState?.mode === "laser";
		}
		if (item.pluginId === "aevia.laser-pointer" && item.command === "toggle-spotlight") {
			return props.overlayToolState?.mode === "spotlight";
		}
		if (item.pluginId === "aevia.cursor-reactions" && item.kind === "popover") {
			return props.overlayToolState?.mode === "reaction-brush";
		}
		if (item.pluginId === "aevia.studio-timer" && item.command === "vote-setup") {
			return !!props.dotVoteState?.brushing;
		}
		return activeMorePluginKey.value === `${item.pluginId}:${item.id}`;
	};
	const handleSelectStickerEntry = () => {
		activeMorePluginKey.value = null;
		const willOpen = !stickerTrayOpen.value;
		stickerTrayOpen.value = willOpen;
		if (willOpen && stickerTools.value.length) {
			const target = stickerTools.value.find((s) => s.stickerValue === props.currentSticker) ?? stickerTools.value[0]!;
			props.activateApgTool?.(target.contribution);
			if (props.activeMenu !== "more") {
				props.toggleMenu("more");
			}
		}
	};
	const handleMorePluginClick = (item: ApgToolbarItemView) => {
		const key = `${item.pluginId}:${item.id}`;
		stickerTrayOpen.value = false;
		if (item.kind === "command" && item.command) {
			activeMorePluginKey.value = null;
			props.runApgCommand?.(item.pluginId, item.command);
			if (props.activeMenu === "more") props.toggleMenu("more");
			return;
		}
		if (item.kind === "modal") {
			activeMorePluginKey.value = null;
			if (props.activeMenu === "more") props.toggleMenu("more");
			activeModalItem.value = item;
			return;
		}
		const willOpen = activeMorePluginKey.value !== key;
		activeMorePluginKey.value = willOpen ? key : null;
		// For reaction-brush tray, immediately activate the last-used (or default first) emoji so the tool works right away!
		if (willOpen && item.pluginId === "aevia.cursor-reactions" && item.items?.length) {
			const defaultCmd = lastPluginCommandByKey.value[key] ?? item.items[0]!.command;
			props.runApgCommand?.(item.pluginId, defaultCmd);
		}
	};
	const handleRunPluginCommand = (pluginId: string, commandId: string, closeAll = true) => {
		if (activeMorePluginKey.value) {
			lastPluginCommandByKey.value[activeMorePluginKey.value] = commandId;
		}
		props.runApgCommand?.(pluginId, commandId);
		if (!closeAll) return;
		activeDockPopoverKey.value = null;
		activeModalItem.value = null;
		if (props.activeMenu === "plugins" || props.activeMenu === "more") {
			props.toggleMenu(props.activeMenu);
		}
	};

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
							!isOverlayToolActive && props.currentTool === 'cursor'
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
									:data-apg-tool="tool.pluginId + ':' + tool.id"
									:key="tool.pluginId + tool.id"
									@click="props.activateApgTool?.(tool)"
									class="rounded-xl px-2 py-2 text-xs font-semibold transition-all cursor-pointer"
									:class="props.currentTool === tool.base ? 'af-room-tool-active' : 'text-slate-500 hover:bg-slate-100/80 hover:text-slate-700'"
								>{{ tool.label }}</button>
							</div>
								<div v-if="props.apgBrushes?.length" class="mb-3 border-t border-slate-100 pt-2">
									<div class="mb-1.5 text-[10px] font-semibold text-slate-400">插件画笔</div>
									<div class="grid grid-cols-2 gap-1">
										<button
											v-for="brush in props.apgBrushes"
											:key="brush.pluginId + ':' + brush.id"
											@click="props.activateApgBrush?.(brush)"
											class="rounded-lg bg-slate-50 px-2 py-1.5 text-left text-[10px] font-medium text-slate-600 transition-colors hover:bg-indigo-50 hover:text-indigo-600"
											:title="brush.pluginName"
										>{{ brush.label }}</button>
									</div>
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
						v-if="penTools.length"
						@click="props.toggleMenu('pen')"
						title="画笔工具"
						aria-label="画笔工具"
						class="p-2 hmd:p-3 cursor-pointer rounded-xl active:scale-95 transition-all relative z-10"
						:class="
							!isOverlayToolActive && ['pen', 'pencil', 'highlighter'].includes(props.currentTool) && props.activeMenu !== 'more'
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
							class="af-room-popover af-room-ribbon-bar absolute bottom-full left-1/2 -translate-x-1/2 mb-4 p-3 hmd:p-4 rounded-2xl w-52 hmd:w-60 origin-bottom"
						>
							<div class="space-y-3 hmd:space-y-4">
								<div v-if="eraserTools.length > 1" class="grid grid-cols-2 gap-1.5">
									<button
										v-for="tool in eraserTools"
										:key="tool.pluginId + tool.id"
										:data-apg-tool="tool.pluginId + ':' + tool.id"
										type="button"
										@click="props.activateApgTool?.(tool.contribution)"
										class="rounded-xl px-2 py-2 text-xs font-semibold transition-all cursor-pointer"
										:class="props.currentTool === tool.base ? 'af-room-tool-active' : 'bg-slate-50/90 text-slate-500 hover:bg-slate-100/80 hover:text-slate-700'"
									>{{ tool.displayLabel }}</button>
								</div>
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
						v-if="eraserTools.length"
						@click="props.toggleMenu('eraser')"
						:title="props.currentTool === 'object-eraser' ? '橡皮擦（整体擦除）' : '橡皮擦（局部擦除）'"
						aria-label="橡皮擦"
						class="p-2 hmd:p-3 cursor-pointer rounded-xl active:scale-95 transition-all relative z-10"
						:class="
							!isOverlayToolActive && (props.currentTool === 'eraser' || props.currentTool === 'object-eraser')
								? 'af-room-tool-active'
								: 'text-slate-500 hover:bg-slate-100/80 hover:text-slate-700'
						"
					>
						<Eraser class="w-4 h-4 hmd:w-5 hmd:h-5" />
					</button>
				</div>

				<div v-if="moreTools.length || stickerTools.length || moreToolbarItems.length" class="relative shrink-0">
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
									:data-apg-tool="item.pluginId + ':' + item.id"
									:key="item.pluginId + item.id"
									type="button"
									@click="stickerTrayOpen = false; activeMorePluginKey = null; props.activateApgTool?.(item.contribution)"
									class="flex flex-col items-center gap-1 rounded-xl px-1 py-2 text-[10px] font-semibold transition-all cursor-pointer"
									:class="!isOverlayToolActive && props.currentTool === item.base ? 'af-room-tool-active' : 'text-slate-500 hover:bg-slate-100/80 hover:text-slate-700'"
								>
									<MousePointer2 v-if="item.base === 'cursor'" class="w-4 h-4" />
									<Minus v-else-if="item.base === 'line'" class="w-4 h-4" />
									<ArrowUpRight v-else-if="item.base === 'arrow'" class="w-4 h-4" />
									<Square v-else-if="item.base === 'rectangle' || item.base === 'rounded-rectangle'" class="w-4 h-4" />
									<Circle v-else-if="item.base === 'ellipse'" class="w-4 h-4" />
									<Type v-else-if="item.base === 'text'" class="w-4 h-4" />
									<StickyNote v-else-if="item.base === 'sticky'" class="w-4 h-4" />
									<Eraser v-else class="w-4 h-4" />
									<span>{{ item.label }}</span>
								</button>

								<!-- Unified Tier-2 Entry for Sticker Drawer -->
								<button
									v-if="stickerTools.length"
									type="button"
									@click.stop="handleSelectStickerEntry"
									class="flex flex-col items-center gap-1 rounded-xl px-1 py-2 text-[10px] font-semibold transition-all cursor-pointer"
									:class="!isOverlayToolActive && props.currentTool === 'sticker' ? 'af-room-tool-active' : 'text-slate-500 hover:bg-slate-100/80 hover:text-slate-700'"
									title="展开贴纸表情库"
								>
									<span class="text-base leading-4">{{ props.currentSticker || '✨' }}</span>
									<span>贴纸表情</span>
								</button>

								<!-- Plugin-Declared "more" Drawer Tiles (right after Stickers!) -->
								<button
									v-for="pItem in moreToolbarItems"
									:key="pItem.pluginId + ':' + pItem.id"
									:data-apg-toolbar-item="pItem.pluginId + ':' + pItem.id"
									:data-apg-command="pItem.kind === 'command' && pItem.command ? pItem.pluginId + ':' + pItem.command : undefined"
									type="button"
									:disabled="props.apgReady === false || !!props.apgBusy"
									@click.stop="handleMorePluginClick(pItem)"
									class="flex flex-col items-center gap-1 rounded-xl px-1 py-2 text-[10px] font-semibold transition-all cursor-pointer disabled:opacity-45"
									:class="isMorePluginItemActive(pItem) ? 'af-room-tool-active' : 'text-slate-500 hover:bg-slate-100/80 hover:text-slate-700'"
									:title="pItem.description || pItem.label"
								>
									<component v-if="resolvePluginIcon(pItem.icon)" :is="resolvePluginIcon(pItem.icon)" class="w-4 h-4" />
									<span v-else class="text-base leading-4">{{ pItem.pluginId === 'aevia.cursor-reactions' && props.overlayToolState?.mode === 'reaction-brush' ? (props.overlayToolState.emoji || pItem.icon || '🎉') : (pItem.icon || '✨') }}</span>
									<span class="truncate max-w-full">{{ pItem.label }}</span>
								</button>
							</div>

							<!-- Tier-3 Sticker Row: expands directly below at identical row height so cursor lands right on the 1st sticker -->
							<div
								v-if="stickerTools.length && !isOverlayToolActive && (stickerTrayOpen || props.currentTool === 'sticker')"
								class="grid grid-cols-4 gap-1 mt-1"
							>
								<button
									v-for="asset in stickerTools"
									:data-apg-tool="asset.pluginId + ':' + asset.id"
									:key="asset.pluginId + asset.id"
									type="button"
									@click="props.activateApgTool?.(asset.contribution)"
									class="flex flex-col items-center gap-1 rounded-xl px-1 py-2 text-[10px] font-semibold transition-all cursor-pointer active:scale-95"
									:class="!isOverlayToolActive && props.currentTool === 'sticker' && props.currentSticker === asset.stickerValue ? 'af-room-tool-active' : 'bg-slate-50/90 text-slate-600 hover:bg-indigo-50/80 hover:text-indigo-600'"
								>
									<span class="text-base leading-4">{{ asset.stickerValue }}</span>
									<span>{{ asset.label }}</span>
								</button>
							</div>

							<!-- Tier-3 Plugin Popover Row (for placement: "more", kind: "popover") -->
							<div
								v-if="activeMorePluginItem && activeMorePluginItem.items?.length"
								class="mt-1.5 border-t border-slate-100 pt-1.5"
							>
								<div
									v-if="activeMorePluginItem.layout === 'grid'"
									class="grid grid-cols-4 gap-1"
								>
									<button
										v-for="action in activeMorePluginItem.items"
										:key="action.command"
										type="button"
										:disabled="props.apgReady === false || !!props.apgBusy"
										:data-apg-command="activeMorePluginItem.pluginId + ':' + action.command"
										@click="handleRunPluginCommand(activeMorePluginItem.pluginId, action.command)"
										class="flex flex-col items-center gap-1 rounded-xl px-1 py-2 text-[10px] font-semibold transition-all cursor-pointer active:scale-95 disabled:opacity-45"
										:class="
											activeMorePluginItem.pluginId === 'aevia.cursor-reactions' && props.overlayToolState?.mode === 'reaction-brush' && props.overlayToolState?.emoji === action.icon
												? 'af-room-tool-active'
												: action.tone === 'danger'
													? 'bg-rose-50/80 text-rose-600 hover:bg-rose-100/80'
													: action.tone === 'accent'
														? 'bg-indigo-50/80 text-indigo-600 hover:bg-indigo-100/80'
														: 'bg-slate-50/90 text-slate-600 hover:bg-indigo-50/80 hover:text-indigo-600'
										"
										:title="action.description || action.label"
									>
										<component v-if="resolvePluginIcon(action.icon)" :is="resolvePluginIcon(action.icon)" class="w-4 h-4" />
										<span v-else class="text-base leading-4">{{ action.icon || '✨' }}</span>
										<span class="truncate max-w-full">{{ action.label }}</span>
									</button>
								</div>
								<div v-else class="flex flex-col gap-1">
									<button
										v-for="action in activeMorePluginItem.items"
										:key="action.command"
										type="button"
										:disabled="props.apgReady === false || !!props.apgBusy"
										:data-apg-command="activeMorePluginItem.pluginId + ':' + action.command"
										@click="handleRunPluginCommand(activeMorePluginItem.pluginId, action.command)"
										class="flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition-all cursor-pointer active:scale-[0.99] disabled:opacity-45"
										:class="
											action.tone === 'danger'
												? 'bg-rose-50/80 text-rose-600 hover:bg-rose-100/80'
												: 'bg-slate-50/85 text-slate-700 hover:bg-indigo-50/80 hover:text-indigo-700'
										"
									>
										<div class="flex items-center gap-2 min-w-0">
											<component v-if="resolvePluginIcon(action.icon)" :is="resolvePluginIcon(action.icon)" class="w-4 h-4 shrink-0" />
											<span v-else-if="action.icon" class="text-sm leading-4 shrink-0">{{ action.icon }}</span>
											<div class="min-w-0">
												<div class="text-xs font-semibold truncate">{{ action.label }}</div>
												<div v-if="action.description" class="text-[10px] text-slate-400 truncate">{{ action.description }}</div>
											</div>
										</div>
										<kbd
											v-if="action.shortcut"
											class="shrink-0 rounded-md border border-slate-200/80 bg-white px-1.5 py-0.5 font-mono text-[9px] font-bold text-slate-500"
										>{{ action.shortcut }}</kbd>
									</button>
								</div>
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
						:aria-expanded="props.activeMenu === 'more'"
						class="p-2 hmd:p-3 cursor-pointer rounded-xl active:scale-95 transition-all"
						:class="
							props.activeMenu === 'more'
								? 'bg-slate-100/90 text-slate-700'
								: 'text-slate-500 hover:bg-slate-100/80 hover:text-slate-700'
						"
						title="形状与内容"
					>
						<Shapes class="w-4 h-4 hmd:w-5 hmd:h-5" />
					</button>
				</div>

				<!-- Dynamic Temporary Active Drawer-Tool Slot (smooth dock width transition, hides when drawer opens!) -->
				<div
					class="relative shrink-0 transition-all duration-220 ease-out"
					:class="
						showTempDrawerTool
							? 'max-w-14 opacity-100 scale-100 overflow-visible'
							: 'max-w-0 opacity-0 scale-75 overflow-hidden pointer-events-none -mx-0.5'
					"
				>
					<!-- Reusable Tier-2 Sub-Popover when clicking the active temporary tool again -->
					<transition
						enter-active-class="transition duration-200"
						enter-from-class="opacity-0 translate-y-4 scale-95"
						enter-to-class="opacity-100 translate-y-0 scale-100"
						leave-active-class="transition duration-150"
						leave-from-class="opacity-100 translate-y-0 scale-100"
						leave-to-class="opacity-0 translate-y-4 scale-95"
					>
						<div
							v-if="showTempDrawerTool && tempSubPopoverOpen && tempDrawerHasSubmenu"
							class="af-room-popover af-room-ribbon-bar absolute bottom-full left-1/2 -translate-x-1/2 mb-4 p-2.5 pt-3 rounded-2xl w-64 origin-bottom"
						>
							<!-- 1. Shape stroke pattern sub-menu -->
							<div v-if="!isTempOverlayDrawerTool && ['line', 'arrow', 'rectangle', 'rounded-rectangle', 'ellipse'].includes(props.currentTool)">
								<div class="mb-1.5 text-[10px] font-semibold text-slate-400">图形线型</div>
								<div class="grid grid-cols-5 gap-1">
									<button
										v-for="pattern in ([['solid', '实线'], ['dashed', '虚线'], ['dotted', '点线'], ['dash-dot', '点划'], ['double', '双线']] as const)"
										:key="pattern[0]"
										type="button"
										@click.stop="props.setStrokePattern(pattern[0]); tempSubPopoverOpen = false"
										class="rounded-lg px-1 py-1.5 text-[10px] font-medium transition-colors cursor-pointer"
										:class="props.currentStrokePattern === pattern[0] ? 'bg-indigo-600 text-white shadow-xs' : 'bg-slate-50 text-slate-500 hover:bg-slate-100'"
									>{{ pattern[1] }}</button>
								</div>
							</div>

							<!-- 2. Sticker sub-menu -->
							<div v-else-if="!isTempOverlayDrawerTool && props.currentTool === 'sticker'" class="grid grid-cols-4 gap-1">
								<button
									v-for="asset in stickerTools"
									:key="asset.pluginId + asset.id"
									type="button"
									@click="props.activateApgTool?.(asset.contribution); tempSubPopoverOpen = false"
									class="flex flex-col items-center gap-1 rounded-xl px-1 py-2 text-[10px] font-semibold transition-all cursor-pointer active:scale-95"
									:class="props.currentSticker === asset.stickerValue ? 'af-room-tool-active' : 'bg-slate-50/90 text-slate-600 hover:bg-indigo-50/80 hover:text-indigo-600'"
								>
									<span class="text-base leading-4">{{ asset.stickerValue }}</span>
									<span>{{ asset.label }}</span>
								</button>
							</div>

							<!-- 3. Reaction spray brush sub-menu (reuses plugin's own grid items!) -->
							<div v-else-if="props.overlayToolState?.mode === 'reaction-brush' && reactionBrushPluginItem?.items?.length" class="grid grid-cols-3 gap-1">
								<button
									v-for="action in reactionBrushPluginItem.items"
									:key="action.command"
									type="button"
									@click="handleRunPluginCommand(reactionBrushPluginItem.pluginId, action.command, false); tempSubPopoverOpen = false"
									class="flex flex-col items-center gap-1 rounded-xl px-1 py-2 text-[10px] font-semibold transition-all cursor-pointer active:scale-95"
									:class="props.overlayToolState?.emoji === action.icon ? 'af-room-tool-active' : 'bg-slate-50/90 text-slate-600 hover:bg-indigo-50/80 hover:text-indigo-600'"
								>
									<span class="text-base leading-4">{{ action.icon || '🎉' }}</span>
									<span>{{ action.label }}</span>
								</button>
							</div>
						</div>
					</transition>

					<button
						type="button"
						data-testid="dock-temp-tool-btn"
						@click="handleTempDrawerClick"
						:title="tempDrawerHasSubmenu ? `${tempDrawerLabel}（再次点击展开子选项）` : tempDrawerLabel"
						:aria-label="tempDrawerLabel"
						class="p-2 hmd:p-3 cursor-pointer rounded-xl active:scale-95 transition-all af-room-tool-active relative z-10 flex items-center justify-center"
					>
						<Wand2 v-if="props.overlayToolState?.mode === 'laser'" class="w-4 h-4 hmd:w-5 hmd:h-5" />
						<Flashlight v-else-if="props.overlayToolState?.mode === 'spotlight'" class="w-4 h-4 hmd:w-5 hmd:h-5" />
						<span v-else-if="props.overlayToolState?.mode === 'reaction-brush'" class="text-base leading-none">{{ props.overlayToolState.emoji || '🎉' }}</span>
						<Minus v-else-if="props.currentTool === 'line'" class="w-4 h-4 hmd:w-5 hmd:h-5" />
						<ArrowUpRight v-else-if="props.currentTool === 'arrow'" class="w-4 h-4 hmd:w-5 hmd:h-5" />
						<Square v-else-if="props.currentTool === 'rectangle' || props.currentTool === 'rounded-rectangle'" class="w-4 h-4 hmd:w-5 hmd:h-5" />
						<Circle v-else-if="props.currentTool === 'ellipse'" class="w-4 h-4 hmd:w-5 hmd:h-5" />
						<Type v-else-if="props.currentTool === 'text'" class="w-4 h-4 hmd:w-5 hmd:h-5" />
						<StickyNote v-else-if="props.currentTool === 'sticky'" class="w-4 h-4 hmd:w-5 hmd:h-5" />
						<span v-else-if="props.currentTool === 'sticker'" class="text-base leading-none">{{ props.currentSticker || '✨' }}</span>
						<Eraser v-else class="w-4 h-4 hmd:w-5 hmd:h-5" />
					</button>
				</div>

				<!-- Dynamic Temporary Dot-Voting Tool (smooth dock width transition, appears ONLY while a room vote is active) -->
				<div
					class="relative shrink-0 transition-all duration-220 ease-out"
					:class="
						props.dotVoteState?.active
							? 'max-w-14 opacity-100 scale-100 overflow-visible'
							: 'max-w-0 opacity-0 scale-75 overflow-hidden pointer-events-none -mx-0.5'
					"
				>
					<button
						type="button"
						data-testid="dock-dot-vote-btn"
						@click="props.onToggleDotVoteBrush?.()"
						:title="`圆点投票：${props.dotVoteState?.topic ?? ''}（剩余 ${props.dotVoteState?.remaining ?? 0} 票）`"
						aria-label="圆点投票工具"
						class="p-2 hmd:p-3 cursor-pointer rounded-xl active:scale-95 transition-all relative z-10 flex items-center justify-center"
						:class="
							props.dotVoteState?.brushing
								? 'af-room-tool-active'
								: 'bg-emerald-50/90 text-emerald-600 hover:bg-emerald-100/90'
						"
					>
						<span class="text-base leading-none">🎯</span>
						<span
							class="absolute -top-1 -right-1 min-w-4 h-4 px-1 rounded-full bg-emerald-500 text-white font-mono text-[9px] font-extrabold flex items-center justify-center shadow-xs"
						>{{ props.dotVoteState?.remaining ?? 0 }}</span>
					</button>
				</div>

				<!-- First-Class Plugin Dock Buttons (placement: "dock") -->
				<div
					v-for="dItem in dockToolbarItems"
					:key="dItem.pluginId + ':' + dItem.id"
					class="relative shrink-0"
				>
					<transition
						enter-active-class="transition duration-200"
						enter-from-class="opacity-0 translate-y-4 scale-95"
						enter-to-class="opacity-100 translate-y-0 scale-100"
						leave-active-class="transition duration-150"
						leave-from-class="opacity-100 translate-y-0 scale-100"
						leave-to-class="opacity-0 translate-y-4 scale-95"
					>
						<div
							v-if="dItem.kind === 'popover' && activeDockPopoverKey === dItem.pluginId + ':' + dItem.id"
							class="af-room-popover af-room-ribbon-bar absolute bottom-full left-1/2 -translate-x-1/2 mb-4 w-68 origin-bottom rounded-2xl p-3 pt-3.5 flex flex-col gap-2.5"
						>
							<div class="px-0.5">
								<div class="text-xs font-extrabold text-slate-800">{{ dItem.title || dItem.label }}</div>
								<div v-if="dItem.description" class="text-[10px] text-slate-400 mt-0.5">{{ dItem.description }}</div>
							</div>
							<div
								v-if="dItem.layout === 'grid'"
								class="grid gap-1.5"
								:class="(dItem.items?.length ?? 0) <= 2 ? 'grid-cols-2' : 'grid-cols-4'"
							>
								<button
									v-for="action in dItem.items || []"
									:key="action.command"
									type="button"
									:disabled="props.apgReady === false || !!props.apgBusy"
									:data-apg-command="dItem.pluginId + ':' + action.command"
									@click="handleRunPluginCommand(dItem.pluginId, action.command)"
									class="flex flex-col items-center gap-1 rounded-xl px-1.5 py-2.5 text-[11px] font-semibold transition-all cursor-pointer active:scale-95 disabled:opacity-45"
									:class="
										action.tone === 'danger'
											? 'bg-rose-50/80 text-rose-600 hover:bg-rose-100/80'
											: action.tone === 'accent'
												? 'bg-indigo-50/85 text-indigo-600 hover:bg-indigo-100/85'
												: 'bg-slate-50/90 text-slate-700 hover:bg-indigo-50/80 hover:text-indigo-600'
									"
									:title="action.description || action.label"
								>
									<component v-if="resolvePluginIcon(action.icon)" :is="resolvePluginIcon(action.icon)" class="w-4 h-4" />
									<span v-else class="text-lg leading-5">{{ action.icon || '✨' }}</span>
									<span class="truncate max-w-full">{{ action.label }}</span>
								</button>
							</div>
							<div v-else class="flex flex-col gap-1.5">
								<button
									v-for="action in dItem.items || []"
									:key="action.command"
									type="button"
									:disabled="props.apgReady === false || !!props.apgBusy"
									:data-apg-command="dItem.pluginId + ':' + action.command"
									@click="handleRunPluginCommand(dItem.pluginId, action.command)"
									class="flex items-center justify-between gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-all cursor-pointer active:scale-[0.99] disabled:opacity-45"
									:class="
										action.tone === 'danger'
											? 'border-rose-200/70 bg-rose-50/60 text-rose-600 hover:bg-rose-100/70'
											: action.tone === 'accent'
												? 'border-indigo-200/80 bg-indigo-50/60 text-indigo-700 hover:bg-indigo-100/70'
												: 'border-slate-200/75 bg-white/90 text-slate-700 hover:border-indigo-200 hover:bg-indigo-50/50 hover:text-indigo-700'
									"
								>
									<div class="flex items-center gap-2.5 min-w-0">
										<span
											class="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
											:class="
												action.tone === 'danger'
													? 'bg-rose-100/90 text-rose-600'
													: action.tone === 'accent'
														? 'bg-indigo-100/90 text-indigo-600'
														: 'bg-slate-100/90 text-slate-600'
											"
										>
											<component v-if="resolvePluginIcon(action.icon)" :is="resolvePluginIcon(action.icon)" class="w-4 h-4" />
											<span v-else class="text-sm leading-4">{{ action.icon || '✨' }}</span>
										</span>
										<div class="min-w-0">
											<div class="text-xs font-bold leading-snug">{{ action.label }}</div>
											<div v-if="action.description" class="text-[10px] text-slate-400 leading-tight mt-0.5">{{ action.description }}</div>
										</div>
									</div>
									<kbd
										v-if="action.shortcut"
										class="shrink-0 rounded-md border border-slate-200/90 bg-slate-50 px-1.5 py-0.5 font-mono text-[9px] font-bold text-slate-500"
									>{{ action.shortcut }}</kbd>
								</button>
							</div>
						</div>
					</transition>
					<button
						type="button"
						:data-apg-toolbar-item="dItem.pluginId + ':' + dItem.id"
						:data-apg-command="dItem.kind === 'command' && dItem.command ? dItem.pluginId + ':' + dItem.command : undefined"
						:disabled="props.apgReady === false || !!props.apgBusy"
						@click="handleDockPluginClick(dItem)"
						:title="dItem.label"
						:aria-label="dItem.label"
						class="p-2 hmd:p-3 cursor-pointer rounded-xl active:scale-95 transition-all relative z-10 disabled:opacity-45"
						:class="
							activeDockPopoverKey === dItem.pluginId + ':' + dItem.id
								? 'bg-slate-100/90 text-indigo-600'
								: 'text-slate-500 hover:bg-slate-100/80 hover:text-indigo-600'
						"
					>
						<component v-if="resolvePluginIcon(dItem.icon)" :is="resolvePluginIcon(dItem.icon)" class="w-4 h-4 hmd:w-5 hmd:h-5" />
						<span v-else class="text-base leading-none">{{ dItem.icon || '✨' }}</span>
					</button>
				</div>

				<!-- Fallback Popover ONLY for legacy plugins whose commands are not bound to toolbarItems -->
				<div v-if="apgCommandGroups.length" class="relative shrink-0">
					<transition
						enter-active-class="transition duration-200"
						enter-from-class="opacity-0 translate-y-4 scale-95"
						enter-to-class="opacity-100 translate-y-0 scale-100"
						leave-active-class="transition duration-150"
						leave-from-class="opacity-100 translate-y-0 scale-100"
						leave-to-class="opacity-0 translate-y-4 scale-95"
					>
						<div
							v-if="props.activeMenu === 'plugins'"
							class="af-room-popover af-room-ribbon-bar absolute bottom-full left-1/2 -translate-x-1/2 mb-4 max-h-88 w-76 origin-bottom overflow-y-auto scrollbar-hide rounded-2xl p-3 pt-3.5 flex flex-col gap-3"
						>
							<div
								v-for="group in apgCommandGroups"
								:key="group.pluginId"
								class="flex flex-col gap-1.5 border-t border-slate-100 pt-2.5 first:border-t-0 first:pt-0"
							>
								<div class="flex items-center justify-between px-0.5">
									<span class="text-[11px] font-bold text-slate-600 truncate">{{ group.pluginName }}</span>
									<span class="text-[9px] font-semibold text-indigo-400">扩展命令</span>
								</div>
								<div class="flex flex-col gap-1.5">
									<button
										v-for="command in group.commands"
										:key="command.id"
										type="button"
										:disabled="props.apgReady === false || !!props.apgBusy"
										:data-apg-command="group.pluginId + ':' + command.id"
										@click="handleRunPluginCommand(group.pluginId, command.id)"
										class="flex items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white/95 px-3 py-2 text-left text-xs font-semibold text-slate-700 transition-all cursor-pointer hover:border-indigo-300 hover:bg-indigo-50/50 hover:text-indigo-700 disabled:opacity-45"
									>
										<span class="truncate">{{ command.label }}</span>
										<kbd
											v-if="command.shortcut"
											class="shrink-0 rounded-md border border-slate-200/90 bg-slate-50 px-1.5 py-0.5 font-mono text-[9px] font-bold text-slate-500"
										>{{ command.shortcut }}</kbd>
									</button>
								</div>
							</div>
							<div v-if="props.onOpenPluginManager" class="border-t border-slate-100 pt-2 flex justify-end">
								<button
									type="button"
									@click="props.toggleMenu('plugins'); props.onOpenPluginManager()"
									class="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10px] font-semibold text-slate-500 hover:bg-indigo-50 hover:text-indigo-600 transition-colors cursor-pointer"
								>
									<SlidersHorizontal class="w-3 h-3" />
									<span>管理插件开关</span>
								</button>
							</div>
						</div>
					</transition>
					<button
						type="button"
						@click="props.toggleMenu('plugins')"
						title="扩展互动工具"
						aria-label="扩展互动工具"
						:aria-expanded="props.activeMenu === 'plugins'"
						class="p-2 hmd:p-3 cursor-pointer rounded-xl active:scale-95 transition-all relative z-10"
						:class="
							props.activeMenu === 'plugins'
								? 'bg-slate-100/90 text-indigo-600'
								: 'text-slate-500 hover:bg-slate-100/80 hover:text-indigo-600'
						"
					>
						<Sparkles class="w-4 h-4 hmd:w-5 hmd:h-5" />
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
							class="af-room-popover af-room-ribbon-bar absolute bottom-full left-1/2 -translate-x-1/2 mb-4 max-h-80 w-60 hmd:w-72 origin-bottom overflow-y-auto rounded-2xl p-2.5 hmd:p-3 pt-3"
						>
								<div v-if="!(props.apgPalettes?.length)" class="py-2 text-center text-[11px] text-slate-400">
									暂无已启用的调色板插件
								</div>
								<div
									v-for="palette in props.apgPalettes || []"
									:data-apg-palette="palette.pluginId + ':' + palette.id"
									:key="palette.pluginId + ':' + palette.id"
									class="mt-2 border-t border-slate-100 pt-2 first:mt-0 first:border-t-0 first:pt-0"
								>
									<div class="mb-1.5 flex items-center justify-between gap-2">
										<div class="min-w-0">
											<div class="truncate text-[10px] font-semibold text-slate-500">{{ palette.label }}</div>
											<div class="truncate text-[9px] text-slate-400">{{ palette.pluginName }}</div>
										</div>
										<button
											v-if="palette.toggleable"
											@click.stop="props.toggleApgPalette?.(palette.pluginId, !palette.enabled)"
											class="shrink-0 rounded-md px-1.5 py-1 text-[9px] font-medium transition-colors"
											:class="palette.enabled ? 'bg-indigo-50 text-indigo-600' : 'bg-slate-100 text-slate-400'"
										>{{ palette.enabled ? '已启用' : '已停用' }}</button>
									</div>
									<div v-if="palette.enabled" class="grid grid-cols-6 gap-1.5 hmd:gap-2">
										<button
											v-for="c in palette.colors"
											:key="c"
											@click="props.setColor(c)"
											:aria-label="'调色板颜色 ' + c"
											class="relative h-7 w-7 cursor-pointer rounded-full border border-slate-100 shadow-sm transition-transform hover:scale-110 hmd:h-8 hmd:w-8"
											:style="{ backgroundColor: c }"
										>
											<div v-if="props.currentColor === c" class="absolute inset-0 flex items-center justify-center">
												<div class="h-2 w-2 rounded-full bg-white shadow-sm hmd:h-2.5 hmd:w-2.5" :class="{ 'bg-black': c === '#ffffff' }"></div>
											</div>
										</button>
									</div>
								</div>
						</div>
					</transition>
					<button
						@click="props.toggleMenu('color')"
						title="颜色"
						aria-label="颜色"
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

	<!-- Plugin-Declared Dedicated Modal Dialog (kind: "modal") -->
	<Teleport to="body">
		<transition
			enter-active-class="transition duration-200 ease-out"
			enter-from-class="opacity-0"
			enter-to-class="opacity-100"
			leave-active-class="transition duration-150 ease-in"
			leave-from-class="opacity-100"
			leave-to-class="opacity-0"
		>
			<div
				v-if="activeModalItem"
				class="fixed inset-0 z-90 flex items-center justify-center bg-slate-900/35 p-4 backdrop-blur-xs"
				@click.self="activeModalItem = null"
			>
				<div
					role="dialog"
					:aria-label="activeModalItem.title || activeModalItem.label"
					class="af-room-popover af-room-ribbon-bar w-full max-w-sm rounded-3xl p-5 pt-5.5 flex flex-col gap-3.5"
				>
					<div class="flex items-start justify-between gap-3">
						<div class="flex items-center gap-2.5 min-w-0">
							<span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600 border border-indigo-100">
								<component v-if="resolvePluginIcon(activeModalItem.icon)" :is="resolvePluginIcon(activeModalItem.icon)" class="w-4.5 h-4.5" />
								<span v-else class="text-lg leading-none">{{ activeModalItem.icon || '✨' }}</span>
							</span>
							<div class="min-w-0">
								<h3 class="text-sm font-extrabold text-slate-800 truncate">{{ activeModalItem.title || activeModalItem.label }}</h3>
								<p v-if="activeModalItem.description" class="text-[11px] text-slate-400 mt-0.5">{{ activeModalItem.description }}</p>
							</div>
						</div>
						<button
							type="button"
							aria-label="关闭插件弹窗"
							class="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition-colors cursor-pointer"
							@click="activeModalItem = null"
						>
							<X class="w-4 h-4" />
						</button>
					</div>
					<div
						:class="activeModalItem.layout === 'grid' ? 'grid grid-cols-2 gap-2' : 'flex flex-col gap-2'"
					>
						<button
							v-for="action in activeModalItem.items || []"
							:key="action.command"
							type="button"
							:disabled="props.apgReady === false || !!props.apgBusy"
							:data-apg-command="activeModalItem.pluginId + ':' + action.command"
							@click="handleRunPluginCommand(activeModalItem.pluginId, action.command)"
							class="flex items-center justify-between gap-2.5 rounded-2xl border px-3.5 py-2.5 text-left transition-all cursor-pointer active:scale-[0.99] disabled:opacity-45"
							:class="
								action.tone === 'danger'
									? 'border-rose-200/80 bg-rose-50/70 text-rose-600 hover:bg-rose-100/70'
									: action.tone === 'accent'
										? 'border-indigo-200/80 bg-indigo-50/70 text-indigo-700 hover:bg-indigo-100/70'
										: 'border-slate-200/80 bg-white text-slate-700 hover:border-indigo-200 hover:bg-indigo-50/50'
							"
						>
							<div class="flex items-center gap-2.5 min-w-0">
								<component v-if="resolvePluginIcon(action.icon)" :is="resolvePluginIcon(action.icon)" class="w-4 h-4 shrink-0" />
								<span v-else-if="action.icon" class="text-base leading-none shrink-0">{{ action.icon }}</span>
								<div class="min-w-0">
									<div class="text-xs font-bold">{{ action.label }}</div>
									<div v-if="action.description" class="text-[10px] text-slate-400 mt-0.5">{{ action.description }}</div>
								</div>
							</div>
							<kbd
								v-if="action.shortcut"
								class="shrink-0 rounded-md border border-slate-200/90 bg-slate-50 px-1.5 py-0.5 font-mono text-[9px] font-bold text-slate-500"
							>{{ action.shortcut }}</kbd>
						</button>
					</div>
				</div>
			</div>
		</transition>
	</Teleport>
</template>
