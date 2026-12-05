<!-- File role: interactive studio export workbench modal with cached 2x HiDPI preview, smooth drag-to-crop selector, optimistic form updates, and multi-page ZIP bundling. -->
<script setup lang="ts">
	import { computed, onUnmounted, ref, toRaw, watch } from "vue";
	import {
		Crop,
		Download,
		FileText,
		Image as ImageIcon,
		Layers,
		Loader2,
		Maximize2,
		Package,
		RotateCcw,
		Sparkles,
		X,
	} from "lucide-vue-next";
	import { toast } from "vue-sonner";
	import type { Command } from "@collaborative-whiteboard/shared";
	import {
		buildPagesMarkdownSummary,
		exportPagesBundle,
		renderPageToCanvas,
		renderRoomCanvasExport,
		triggerBlobDownload,
		type ExportImageFormat,
		type ExportVisualStyle,
		type NormalizedCropRect,
	} from "../service/exportRoomCanvas";

	const props = defineProps<{
		visible: boolean;
		commands: Command[];
		currentPageId: number;
		totalPages: number;
		roomId: string;
		roomName: string;
		onClose: () => void;
	}>();

	const STYLES: { id: ExportVisualStyle; label: string; hint: string; swatch: string }[] = [
		{ id: "raw", label: "纯净原图", hint: "无边框无水印", swatch: "bg-white border-slate-200" },
		{ id: "transparent", label: "透明底原图", hint: "适合贴入文档", swatch: "apg-checker-swatch border-slate-200" },
		{ id: "studio-card", label: "画室手账风", hint: "点阵纸 + 落款", swatch: "bg-gradient-to-br from-amber-50 to-pink-50 border-amber-200" },
		{ id: "blueprint", label: "工程蓝图风", hint: "深蓝网格图纸", swatch: "bg-[#0e2747] border-sky-400/50" },
	];

	const previewCanvasRef = ref<HTMLCanvasElement | null>(null);
	const selectedStyle = ref<ExportVisualStyle>("raw");
	const selectedFormat = ref<ExportImageFormat | "markdown">("png");
	const quality = ref(92);
	const scale = ref<1 | 2 | 3>(2);
	const cropMode = ref(false);
	const cropRect = ref<NormalizedCropRect | null>(null);
	const draggingCrop = ref(false);
	const selectedPages = ref<number[]>([0]);
	const exporting = ref(false);
	const isPreviewLoading = ref(false);

	let cropStart: { x: number; y: number } | null = null;
	let previewFrameId: number | null = null;
	let previewTimerId: ReturnType<typeof setTimeout> | null = null;
	let previewToken = 0;

	// Cache 2x crisp base renders per page while the modal is open so style/crop switches are instant (< 2ms).
	const pageCanvasCache = new Map<number, HTMLCanvasElement>();

	const rawCommands = computed<Command[]>(() =>
		props.commands.map((c) => ({ ...toRaw(c), points: c.points ? toRaw(c.points) : [] }))
	);

	const logicalSize = computed(() => ({
		w: typeof window !== "undefined" ? Math.max(640, window.innerWidth) : 1280,
		h: typeof window !== "undefined" ? Math.max(400, window.innerHeight) : 720,
	}));

	const allPageIndices = computed(() =>
		Array.from({ length: Math.max(1, props.totalPages) }, (_, i) => i)
	);

	const previewPageId = computed(() => selectedPages.value[0] ?? props.currentPageId);

	const estimatedOutputSize = computed(() => {
		const w = Math.round(logicalSize.value.w * scale.value * (cropRect.value ? cropRect.value.w : 1));
		const h = Math.round(logicalSize.value.h * scale.value * (cropRect.value ? cropRect.value.h : 1));
		return `${w} × ${h} px`;
	});

	const cancelScheduledPreview = () => {
		if (previewFrameId !== null) {
			cancelAnimationFrame(previewFrameId);
			previewFrameId = null;
		}
		if (previewTimerId !== null) {
			clearTimeout(previewTimerId);
			previewTimerId = null;
		}
	};

	// Progressive 2x mipmap downsampling prevents thin 1-2px pen strokes from breaking/aliasing
	// when a 2x/3x HiDPI canvas (e.g. 5104x2548) is displayed inside a ~480px preview box.
	const downsampleForPreview = (source: HTMLCanvasElement, targetMaxW: number, targetMaxH: number): HTMLCanvasElement => {
		const ratio = Math.min(1, targetMaxW / Math.max(1, source.width), targetMaxH / Math.max(1, source.height));
		if (ratio >= 0.85) return source;
		const destW = Math.max(1, Math.round(source.width * ratio));
		const destH = Math.max(1, Math.round(source.height * ratio));
		let curr: HTMLCanvasElement = source;
		while (curr.width * 0.5 > destW && curr.height * 0.5 > destH) {
			const next = document.createElement("canvas");
			next.width = Math.max(destW, Math.round(curr.width * 0.5));
			next.height = Math.max(destH, Math.round(curr.height * 0.5));
			const nctx = next.getContext("2d");
			if (nctx) {
				nctx.imageSmoothingEnabled = true;
				nctx.imageSmoothingQuality = "high";
				nctx.drawImage(curr, 0, 0, next.width, next.height);
			}
			curr = next;
		}
		const finalCanvas = document.createElement("canvas");
		finalCanvas.width = destW;
		finalCanvas.height = destH;
		const fctx = finalCanvas.getContext("2d");
		if (fctx) {
			fctx.imageSmoothingEnabled = true;
			fctx.imageSmoothingQuality = "high";
			fctx.drawImage(curr, 0, 0, destW, destH);
		}
		return finalCanvas;
	};

	const paintStyledPreview = () => {
		const canvas = previewCanvasRef.value;
		if (!props.visible || !canvas) {
			isPreviewLoading.value = false;
			return;
		}
		const pageId = previewPageId.value;
		let base = pageCanvasCache.get(pageId);
		if (!base) {
			// Render at 2x HiDPI so thin pen strokes have rich subpixel coverage before mipmap downsampling.
			base = renderPageToCanvas(rawCommands.value, pageId, logicalSize.value.w, logicalSize.value.h, 2);
			pageCanvasCache.set(pageId, base);
		}
		const styled = renderRoomCanvasExport({
			sourceCanvas: base,
			style: selectedStyle.value,
			roomId: props.roomId,
			roomName: props.roomName,
			pageNumber: pageId + 1,
			crop: cropMode.value ? null : cropRect.value,
			format: selectedFormat.value === "markdown" ? "png" : selectedFormat.value,
			quality: quality.value / 100,
		});
		const dpr = typeof window !== "undefined" ? Math.min(2, window.devicePixelRatio || 1) : 1;
		const rect = canvas.parentElement?.getBoundingClientRect();
		const targetW = Math.round(Math.max(480, rect?.width || 560) * dpr);
		const targetH = Math.round(Math.max(320, rect?.height || 380) * dpr);
		const crisp = downsampleForPreview(styled, targetW, targetH);

		canvas.width = crisp.width;
		canvas.height = crisp.height;
		const ctx = canvas.getContext("2d");
		if (ctx) {
			ctx.imageSmoothingEnabled = true;
			ctx.imageSmoothingQuality = "high";
			ctx.clearRect(0, 0, canvas.width, canvas.height);
			ctx.drawImage(crisp, 0, 0);
		}
		isPreviewLoading.value = false;
	};

	// Always let Vue + browser paint optimistic button/modal state first, then update preview asynchronously.
	const schedulePreviewRefresh = (showLoadingVeil = false) => {
		cancelScheduledPreview();
		const token = ++previewToken;
		const needsBaseRender = !pageCanvasCache.has(previewPageId.value);
		if (showLoadingVeil || needsBaseRender) {
			isPreviewLoading.value = true;
		}
		previewFrameId = requestAnimationFrame(() => {
			previewFrameId = null;
			// Yield one macrotask when a full page render is needed so the spinner & optimistic state visibly paint first.
			if (needsBaseRender) {
				previewTimerId = setTimeout(() => {
					previewTimerId = null;
					if (token === previewToken) paintStyledPreview();
				}, 16);
			} else if (token === previewToken) {
				paintStyledPreview();
			}
		});
	};

	watch(
		() => props.visible,
		(open) => {
			cancelScheduledPreview();
			if (!open) {
				pageCanvasCache.clear();
				isPreviewLoading.value = false;
				return;
			}
			pageCanvasCache.clear();
			selectedPages.value = [props.currentPageId];
			cropMode.value = false;
			cropRect.value = null;
			schedulePreviewRefresh(true);
		}
	);

	// Notice: cropRect is intentionally NOT watched while cropMode is active so dragging stays 120fps butter-smooth!
	watch([selectedStyle, selectedFormat, cropMode, previewPageId], () => {
		if (props.visible) schedulePreviewRefresh(false);
	});

	const resetCrop = () => {
		cropRect.value = null;
		if (!cropMode.value && props.visible) {
			schedulePreviewRefresh(false);
		}
	};

	const togglePage = (pageId: number) => {
		if (selectedPages.value.includes(pageId)) {
			if (selectedPages.value.length === 1) return;
			selectedPages.value = selectedPages.value.filter((p) => p !== pageId);
		} else {
			selectedPages.value = [...selectedPages.value, pageId].sort((a, b) => a - b);
		}
	};

	const selectAllPages = () => {
		selectedPages.value = [...allPageIndices.value];
	};

	const getNormPreviewPoint = (e: PointerEvent) => {
		const el = previewCanvasRef.value;
		if (!el) return null;
		const rect = el.getBoundingClientRect();
		if (rect.width <= 0 || rect.height <= 0) return null;
		return {
			x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
			y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
		};
	};

	const onCropPointerDown = (e: PointerEvent) => {
		if (!cropMode.value) return;
		const pt = getNormPreviewPoint(e);
		if (!pt) return;
		draggingCrop.value = true;
		cropStart = pt;
		cropRect.value = { x: pt.x, y: pt.y, w: 0.01, h: 0.01 };
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
	};

	const onCropPointerMove = (e: PointerEvent) => {
		if (!draggingCrop.value || !cropStart) return;
		const pt = getNormPreviewPoint(e);
		if (!pt) return;
		const x = Math.min(cropStart.x, pt.x);
		const y = Math.min(cropStart.y, pt.y);
		const w = Math.max(0.04, Math.abs(pt.x - cropStart.x));
		const h = Math.max(0.04, Math.abs(pt.y - cropStart.y));
		cropRect.value = { x, y, w: Math.min(1 - x, w), h: Math.min(1 - y, h) };
	};

	const onCropPointerUp = () => {
		draggingCrop.value = false;
		cropStart = null;
	};

	const handleExport = async () => {
		if (exporting.value) return;
		exporting.value = true;
		// Yield one frame so the button immediately shows "正在渲染导出…"
		await new Promise((resolve) => requestAnimationFrame(resolve));
		try {
			if (selectedFormat.value === "markdown") {
				const md = buildPagesMarkdownSummary(rawCommands.value, selectedPages.value, props.roomName, props.roomId);
				const filename = `aevia-${props.roomId || "board"}-notes.md`;
				triggerBlobDownload(new Blob([md], { type: "text/markdown;charset=utf-8" }), filename);
				toast.success(`已导出文字纪要 ${filename}`);
				props.onClose();
				return;
			}
			const result = await exportPagesBundle({
				commands: rawCommands.value,
				pageIds: selectedPages.value,
				logicalWidth: logicalSize.value.w,
				logicalHeight: logicalSize.value.h,
				style: selectedStyle.value,
				format: selectedFormat.value,
				quality: quality.value / 100,
				scale: scale.value,
				crop: cropRect.value,
				roomId: props.roomId,
				roomName: props.roomName,
			});
			toast.success(
				result.count > 1
					? `已打包导出 ${result.count} 页画布（${result.filename}）`
					: `已导出 ${result.filename}`
			);
			props.onClose();
		} catch (error) {
			console.warn("[ExportStudio] export failed", error);
			toast.error("导出失败，请重试");
		} finally {
			exporting.value = false;
		}
	};

	onUnmounted(() => {
		cancelScheduledPreview();
		pageCanvasCache.clear();
	});
</script>

<template>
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
				v-if="visible"
				data-testid="export-studio-modal"
				class="fixed inset-0 z-95 flex items-center justify-center bg-slate-900/45 p-3 sm:p-6 backdrop-blur-xs"
				@click.self="onClose"
			>
				<section
					role="dialog"
					aria-label="画布导出工坊"
					class="af-room-popover af-room-ribbon-bar w-full max-w-4xl max-h-[90vh] overflow-hidden rounded-3xl flex flex-col"
				>
					<!-- Header -->
					<header class="flex items-center justify-between gap-3 border-b border-slate-200/70 px-5 py-4">
						<div class="flex items-center gap-3 min-w-0">
							<span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500 via-violet-500 to-pink-500 text-white shadow-xs">
								<Download class="w-4.5 h-4.5" />
							</span>
							<div class="min-w-0">
								<h2 class="text-base font-extrabold tracking-tight text-slate-800">画布导出工坊</h2>
								<p class="text-[11px] text-slate-400">2x 高清实时预览 · 支持自由框选区域、多倍率及多页 ZIP 打包</p>
							</div>
						</div>
						<button
							type="button"
							aria-label="关闭导出工坊"
							@click="onClose"
							class="inline-flex h-8 w-8 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition-colors cursor-pointer"
						>
							<X class="w-4 h-4" />
						</button>
					</header>

					<!-- Split Workbench Body -->
					<div class="grid grid-cols-1 lg:grid-cols-[1.35fr_1fr] flex-1 min-h-0 overflow-y-auto">
						<!-- Left: Live Interactive Visual Preview & Crop Canvas -->
						<div class="flex flex-col gap-3 bg-slate-100/70 p-4 sm:p-5 border-b lg:border-b-0 lg:border-r border-slate-200/70">
							<div class="flex items-center justify-between gap-2">
								<div class="flex items-center gap-1.5">
									<button
										type="button"
										@click="cropMode = false"
										class="inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-bold transition-all cursor-pointer"
										:class="!cropMode ? 'bg-white text-indigo-600 shadow-xs ring-1 ring-indigo-200' : 'text-slate-500 hover:bg-white/60'"
									>
										<Maximize2 class="w-3.5 h-3.5" />
										<span>{{ cropRect ? '预览裁切结果' : '全画布预览' }}</span>
									</button>
									<button
										type="button"
										@click="cropMode = true"
										class="inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-bold transition-all cursor-pointer"
										:class="cropMode ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-500 hover:bg-white/60'"
									>
										<Crop class="w-3.5 h-3.5" />
										<span>框选导出区域</span>
									</button>
									<button
										v-if="cropRect"
										type="button"
										@click="resetCrop"
										class="inline-flex items-center gap-1 rounded-xl px-2 py-1.5 text-[11px] font-semibold text-slate-500 hover:bg-white hover:text-rose-600 transition-colors cursor-pointer"
									>
										<RotateCcw class="w-3 h-3" />
										<span>重置选区</span>
									</button>
								</div>
								<span class="rounded-lg bg-white/90 px-2 py-1 font-mono text-[10px] font-bold text-slate-500 tabular-nums border border-slate-200/70">
									{{ estimatedOutputSize }}
								</span>
							</div>

							<!-- Preview Stage -->
							<div
								class="relative flex-1 min-h-60 sm:min-h-80 flex items-center justify-center rounded-2xl border border-slate-200/80 p-3 overflow-hidden"
								:class="selectedStyle === 'transparent' ? 'apg-checker-bg' : 'bg-slate-200/50'"
							>
								<div
									class="relative inline-flex max-w-full max-h-[46vh]"
									:class="cropMode ? 'cursor-crosshair select-none touch-none' : ''"
									@pointerdown="onCropPointerDown"
									@pointermove="onCropPointerMove"
									@pointerup="onCropPointerUp"
									@pointercancel="onCropPointerUp"
								>
									<canvas
										ref="previewCanvasRef"
										class="max-w-full max-h-[46vh] w-auto h-auto rounded-xl shadow-md block transition-opacity duration-150"
										:class="{ 'opacity-45': isPreviewLoading }"
									></canvas>

									<!-- Interactive Crop Selection Box (pure CSS, 120fps zero-lag!) -->
									<div
										v-if="cropMode && cropRect"
										class="absolute border-2 border-dashed border-indigo-500 bg-indigo-500/12 pointer-events-none rounded-sm shadow-[0_0_0_9999px_rgba(15,23,42,0.35)]"
										:style="{
											left: `${cropRect.x * 100}%`,
											top: `${cropRect.y * 100}%`,
											width: `${cropRect.w * 100}%`,
											height: `${cropRect.h * 100}%`,
										}"
									></div>
								</div>

								<!-- Translucent Loading Veil while rendering preview -->
								<transition
									enter-active-class="transition duration-120 ease-out"
									enter-from-class="opacity-0"
									enter-to-class="opacity-100"
									leave-active-class="transition duration-120 ease-in"
									leave-from-class="opacity-100"
									leave-to-class="opacity-0"
								>
									<div
										v-if="isPreviewLoading"
										class="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-white/55 backdrop-blur-[2px]"
									>
										<span class="flex h-9 w-9 items-center justify-center rounded-2xl bg-white shadow-md border border-slate-200/80 text-indigo-600">
											<Loader2 class="w-4.5 h-4.5 animate-spin" />
										</span>
										<span class="text-xs font-bold text-slate-600">正在生成高清预览…</span>
									</div>
								</transition>
							</div>

							<p class="text-[11px] text-slate-400 text-center">
								<span v-if="cropMode">按住鼠标拖拽即可跟手框选导出区域，切回「预览裁切结果」查看最终效果</span>
								<span v-else>当前实时预览第 {{ previewPageId + 1 }} 页 · 所见即所得</span>
							</p>
						</div>

						<!-- Right: Studio Parameter Deck (Instant Optimistic Updates) -->
						<div class="flex flex-col gap-4 p-4 sm:p-5 overflow-y-auto">
							<!-- 1. Visual Style Picker -->
							<div v-if="selectedFormat !== 'markdown'">
								<div class="mb-2 flex items-center gap-1.5 text-xs font-bold text-slate-700">
									<Sparkles class="w-3.5 h-3.5 text-indigo-500" />
									<span>视觉风格</span>
								</div>
								<div class="grid grid-cols-2 gap-2">
									<button
										v-for="item in STYLES"
										:key="item.id"
										type="button"
										@click="selectedStyle = item.id"
										class="flex items-center gap-2.5 rounded-2xl border p-2.5 text-left transition-all cursor-pointer active:scale-[0.98]"
										:class="
											selectedStyle === item.id
												? 'border-indigo-400 bg-indigo-50/70 ring-2 ring-indigo-500/15'
												: 'border-slate-200/80 bg-white hover:border-slate-300'
										"
									>
										<span class="h-7 w-7 shrink-0 rounded-lg border shadow-inner" :class="item.swatch"></span>
										<div class="min-w-0">
											<div class="text-xs font-bold text-slate-800 truncate">{{ item.label }}</div>
											<div class="text-[10px] text-slate-400 truncate">{{ item.hint }}</div>
										</div>
									</button>
								</div>
							</div>

							<!-- 2. Format & Resolution -->
							<div class="grid grid-cols-1 gap-3">
								<div>
									<div class="mb-1.5 flex items-center gap-1.5 text-xs font-bold text-slate-700">
										<ImageIcon class="w-3.5 h-3.5 text-indigo-500" />
										<span>导出格式</span>
									</div>
									<div class="grid grid-cols-4 gap-1.5">
										<button
											v-for="fmt in ([['png', 'PNG'], ['jpeg', 'JPEG'], ['webp', 'WebP'], ['markdown', 'MD 纪要']] as const)"
											:key="fmt[0]"
											type="button"
											@click="selectedFormat = fmt[0]"
											class="rounded-xl border py-2 text-xs font-bold transition-all cursor-pointer active:scale-[0.98]"
											:class="
												selectedFormat === fmt[0]
													? 'border-indigo-500 bg-indigo-600 text-white shadow-xs'
													: 'border-slate-200/80 bg-white text-slate-600 hover:bg-slate-50'
											"
										>{{ fmt[1] }}</button>
									</div>
								</div>

								<div v-if="selectedFormat !== 'markdown'" class="grid grid-cols-2 gap-3">
									<div>
										<div class="mb-1.5 text-xs font-bold text-slate-700">分辨率倍率</div>
										<div class="grid grid-cols-3 gap-1">
											<button
												v-for="s in ([1, 2, 3] as const)"
												:key="s"
												type="button"
												@click="scale = s"
												class="rounded-xl border py-1.5 font-mono text-xs font-bold transition-all cursor-pointer active:scale-[0.98]"
												:class="
													scale === s
														? 'border-indigo-500 bg-indigo-50 text-indigo-700'
														: 'border-slate-200/80 bg-white text-slate-600 hover:bg-slate-50'
												"
											>{{ s }}x</button>
										</div>
									</div>

									<div v-if="selectedFormat === 'jpeg' || selectedFormat === 'webp'">
										<div class="mb-1.5 flex items-center justify-between text-xs font-bold text-slate-700">
											<span>导出质量</span>
											<span class="font-mono text-indigo-600 tabular-nums">{{ quality }}%</span>
										</div>
										<input
											v-model.number="quality"
											type="range"
											min="60"
											max="100"
											class="af-room-range w-full h-2 bg-slate-200 rounded-lg appearance-none cursor-pointer mt-1.5"
										/>
									</div>
								</div>
							</div>

							<!-- 3. Page Selection (Multi-page -> ZIP) -->
							<div>
								<div class="mb-1.5 flex items-center justify-between">
									<span class="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700">
										<Layers class="w-3.5 h-3.5 text-indigo-500" />
										<span>导出画布页码</span>
									</span>
									<button
										v-if="allPageIndices.length > 1"
										type="button"
										@click="selectAllPages"
										class="text-[11px] font-semibold text-indigo-600 hover:underline cursor-pointer"
									>全选 ({{ allPageIndices.length }} 页)</button>
								</div>
								<div class="flex flex-wrap gap-1.5">
									<button
										v-for="pageIdx in allPageIndices"
										:key="pageIdx"
										type="button"
										@click="togglePage(pageIdx)"
										class="rounded-xl border px-2.5 py-1.5 font-mono text-xs font-bold transition-all cursor-pointer active:scale-[0.98]"
										:class="
											selectedPages.includes(pageIdx)
												? 'border-indigo-500 bg-indigo-600 text-white shadow-xs'
												: 'border-slate-200/80 bg-white text-slate-500 hover:bg-slate-50'
										"
									>P{{ pageIdx + 1 }}</button>
								</div>
								<p v-if="selectedPages.length > 1 && selectedFormat !== 'markdown'" class="mt-1.5 inline-flex items-center gap-1 text-[10px] font-semibold text-indigo-600">
									<Package class="w-3 h-3" />
									<span>已选 {{ selectedPages.length }} 页，将自动压缩打包为 .zip 下载</span>
								</p>
							</div>

							<!-- Export CTA -->
							<div class="mt-auto pt-2">
								<button
									type="button"
									:disabled="exporting"
									@click="handleExport"
									class="af-room-primary-btn w-full rounded-2xl py-3 px-4 flex items-center justify-center gap-2 text-sm font-bold cursor-pointer disabled:opacity-60"
								>
									<Loader2 v-if="exporting" class="w-4 h-4 animate-spin" />
									<FileText v-else-if="selectedFormat === 'markdown'" class="w-4 h-4" />
									<Package v-else-if="selectedPages.length > 1" class="w-4 h-4" />
									<Download v-else class="w-4 h-4" />
									<span v-if="exporting">正在渲染导出…</span>
									<span v-else-if="selectedFormat === 'markdown'">导出文字与便签纪要 (.md)</span>
									<span v-else-if="selectedPages.length > 1">打包下载 {{ selectedPages.length }} 页 (.zip)</span>
									<span v-else>导出{{ STYLES.find(s => s.id === selectedStyle)?.label }} ({{ selectedFormat.toUpperCase() }})</span>
								</button>
							</div>
						</div>
					</div>
				</section>
			</div>
		</transition>
	</Teleport>
</template>

<style scoped>
	.apg-checker-bg,
	.apg-checker-swatch {
		background-image:
			linear-gradient(45deg, #e2e8f0 25%, transparent 25%),
			linear-gradient(-45deg, #e2e8f0 25%, transparent 25%),
			linear-gradient(45deg, transparent 75%, #e2e8f0 75%),
			linear-gradient(-45deg, transparent 75%, #e2e8f0 75%);
		background-size: 16px 16px;
		background-position: 0 0, 0 8px, 8px -8px, -8px 0;
		background-color: #ffffff;
	}
</style>
