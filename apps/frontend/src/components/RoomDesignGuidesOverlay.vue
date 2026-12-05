<template>
	<div class="pointer-events-none fixed inset-0 z-25 overflow-hidden select-none" data-testid="design-guides-overlay">
		<!-- ====================================================================== -->
		<!-- 1. BLUEPRINT COMPOSITION GRID (Rule of Thirds / Golden Ratio φ)        -->
		<!-- ====================================================================== -->
		<svg
			v-if="gridMode !== 'none'"
			class="pointer-events-none absolute inset-0 h-full w-full"
			preserveAspectRatio="none"
			aria-hidden="true"
		>
			<g stroke="rgba(59, 130, 246, 0.36)" stroke-width="1" stroke-dasharray="6 5">
				<line v-for="pos in gridPositions" :key="'v-' + pos" :x1="`${pos}%`" y1="0%" :x2="`${pos}%`" y2="100%" />
				<line v-for="pos in gridPositions" :key="'h-' + pos" x1="0%" :y1="`${pos}%`" x2="100%" :y2="`${pos}%`" />
			</g>
			<!-- Precision intersection crosshairs -->
			<g v-for="vx in gridPositions" :key="'cx-' + vx">
				<g v-for="hy in gridPositions" :key="'cy-' + hy" stroke="rgba(99, 102, 241, 0.65)" stroke-width="1.5">
					<line :x1="`calc(${vx}% - 6px)`" :y1="`${hy}%`" :x2="`calc(${vx}% + 6px)`" :y2="`${hy}%`" />
					<line :x1="`${vx}%`" :y1="`calc(${hy}% - 6px)`" :x2="`${vx}%`" :y2="`calc(${hy}% + 6px)`" />
				</g>
			</g>
		</svg>

		<!-- ====================================================================== -->
		<!-- 2. DRAGGABLE HORIZONTAL & VERTICAL GUIDES                              -->
		<!-- ====================================================================== -->
		<div
			v-for="guide in hGuides"
			:key="guide.id"
			class="pointer-events-auto group absolute inset-x-0 h-3 -translate-y-1/2 cursor-row-resize flex items-center"
			:style="{ top: `${guide.pct}%` }"
			@pointerdown="startDragGuide(guide, $event)"
		>
			<div class="w-full h-px bg-cyan-500/80 group-hover:h-[2px] group-hover:bg-indigo-500 transition-all shadow-[0_0_6px_rgba(6,182,212,0.5)]" />
			<div class="absolute left-4 flex items-center gap-1 rounded-md bg-slate-900/90 px-1.5 py-0.5 text-[10px] font-mono font-bold text-cyan-300 shadow-sm">
				<span>Y {{ guide.pct.toFixed(1) }}%</span>
				<button
					type="button"
					class="ml-0.5 text-slate-400 hover:text-rose-400 cursor-pointer"
					aria-label="删除水平参考线"
					@pointerdown.stop
					@click.stop="removeGuide(guide.id)"
				>
					×
				</button>
			</div>
		</div>

		<div
			v-for="guide in vGuides"
			:key="guide.id"
			class="pointer-events-auto group absolute inset-y-0 w-3 -translate-x-1/2 cursor-col-resize flex justify-center"
			:style="{ left: `${guide.pct}%` }"
			@pointerdown="startDragGuide(guide, $event)"
		>
			<div class="h-full w-px bg-cyan-500/80 group-hover:w-[2px] group-hover:bg-indigo-500 transition-all shadow-[0_0_6px_rgba(6,182,212,0.5)]" />
			<div class="absolute top-20 flex items-center gap-1 rounded-md bg-slate-900/90 px-1.5 py-0.5 text-[10px] font-mono font-bold text-cyan-300 shadow-sm whitespace-nowrap">
				<span>X {{ guide.pct.toFixed(1) }}%</span>
				<button
					type="button"
					class="ml-0.5 text-slate-400 hover:text-rose-400 cursor-pointer"
					aria-label="删除垂直参考线"
					@pointerdown.stop
					@click.stop="removeGuide(guide.id)"
				>
					×
				</button>
			</div>
		</div>

		<!-- ====================================================================== -->
		<!-- 3. INTERACTIVE REDLINE DISTANCE RULER                                  -->
		<!-- ====================================================================== -->
		<div
			v-if="rulerActive"
			class="pointer-events-auto absolute inset-0 cursor-crosshair"
			data-testid="blueprint-ruler-layer"
			@pointerdown="onRulerDown"
			@pointermove="onRulerMove"
			@pointerup="onRulerUp"
			@pointercancel="onRulerUp"
		>
			<svg v-if="rulerStart && rulerEnd" class="pointer-events-none absolute inset-0 h-full w-full">
				<!-- ΔX & ΔY orthogonal dashed legs -->
				<line
					:x1="rulerStart.x"
					:y1="rulerStart.y"
					:x2="rulerEnd.x"
					:y2="rulerStart.y"
					stroke="rgba(244, 63, 94, 0.45)"
					stroke-width="1.2"
					stroke-dasharray="4 4"
				/>
				<line
					:x1="rulerEnd.x"
					:y1="rulerStart.y"
					:x2="rulerEnd.x"
					:y2="rulerEnd.y"
					stroke="rgba(244, 63, 94, 0.45)"
					stroke-width="1.2"
					stroke-dasharray="4 4"
				/>
				<!-- Main redline vector -->
				<line
					:x1="rulerStart.x"
					:y1="rulerStart.y"
					:x2="rulerEnd.x"
					:y2="rulerEnd.y"
					stroke="#f43f5e"
					stroke-width="2"
				/>
				<circle :cx="rulerStart.x" :cy="rulerStart.y" r="4" fill="#ffffff" stroke="#f43f5e" stroke-width="2" />
				<circle :cx="rulerEnd.x" :cy="rulerEnd.y" r="4" fill="#f43f5e" stroke="#ffffff" stroke-width="2" />
			</svg>

			<!-- Live measurement HUD pill -->
			<div
				v-if="rulerMetrics"
				class="pointer-events-none absolute -translate-x-1/2 -translate-y-full rounded-xl bg-slate-900/95 px-3 py-1.5 font-mono text-[11px] font-bold text-white shadow-xl border border-rose-400/40 whitespace-nowrap"
				:style="{ left: `${rulerMetrics.midX}px`, top: `${Math.max(56, rulerMetrics.midY - 12)}px` }"
			>
				<span class="text-rose-400">L {{ rulerMetrics.dist }}px</span>
				<span class="mx-1.5 text-slate-500">|</span>
				<span>ΔX {{ rulerMetrics.dx }}</span>
				<span class="mx-1 text-slate-500">·</span>
				<span>ΔY {{ rulerMetrics.dy }}</span>
				<span class="mx-1.5 text-slate-500">|</span>
				<span class="text-amber-300">{{ rulerMetrics.angle }}°</span>
			</div>
		</div>

		<!-- Floating Blueprint Status Pill (when grid, guides, or ruler active) -->
		<div
			v-if="hasAnyGuideTool"
			class="pointer-events-auto fixed top-20 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 rounded-full border border-slate-200/90 bg-white/92 px-3.5 py-1.5 shadow-lg backdrop-blur-xl text-[11px] font-bold text-slate-700"
		>
			<span class="h-2 w-2 rounded-full bg-cyan-500" />
			<span>
				{{ rulerActive ? "红线测距模式（拖动测量 · Esc 退出）" : gridMode === "golden" ? "黄金分割 φ 构图" : gridMode === "thirds" ? "三等分九宫格" : `自定义参考线 (${hGuides.length + vGuides.length})` }}
			</span>
			<button
				v-if="rulerActive"
				type="button"
				class="rounded-full bg-rose-50 px-2 py-0.5 text-rose-600 hover:bg-rose-100 cursor-pointer"
				@click="rulerActive = false"
			>
				退出标尺
			</button>
			<button
				type="button"
				class="rounded-full bg-slate-100 px-2 py-0.5 text-slate-600 hover:bg-slate-200 cursor-pointer"
				@click="clearGuides"
			>
				清空
			</button>
		</div>

		<!-- ====================================================================== -->
		<!-- 4. SNAPSHOT BEFORE/AFTER COMPARE CURTAIN                               -->
		<!-- ====================================================================== -->
		<div
			v-if="snapshotUrl && compareActive"
			class="pointer-events-none absolute inset-0 z-20"
			data-testid="snapshot-compare-curtain"
		>
			<!-- Left clipped BEFORE snapshot -->
			<div
				class="absolute inset-0 bg-[#fafbfe]"
				:style="{ clipPath: `inset(0 ${(100 - splitPct).toFixed(2)}% 0 0)` }"
			>
				<img :src="snapshotUrl" alt="改前快照" class="h-full w-full object-fill block" />
			</div>

			<!-- BEFORE / AFTER badges -->
			<div class="absolute top-20 left-5 rounded-full bg-slate-900/85 px-3 py-1 text-[11px] font-extrabold text-white backdrop-blur-md shadow-md">
				BEFORE · 改前快照 ({{ snapshotTime }})
			</div>
			<div class="absolute top-20 right-5 rounded-full bg-indigo-600/90 px-3 py-1 text-[11px] font-extrabold text-white backdrop-blur-md shadow-md">
				AFTER · 当前画布
			</div>

			<!-- 1:1 Draggable Vertical Curtain Handle -->
			<div
				class="pointer-events-auto absolute inset-y-0 w-8 -translate-x-1/2 cursor-ew-resize flex items-center justify-center group"
				:style="{ left: `${splitPct}%` }"
				@pointerdown="startDragCurtain"
			>
				<div class="h-full w-[2px] bg-indigo-500 shadow-[0_0_12px_rgba(99,102,241,0.7)]" />
				<div class="absolute flex h-10 w-10 items-center justify-center rounded-full bg-white border-2 border-indigo-500 text-indigo-600 shadow-xl group-active:scale-95 transition-transform font-mono text-xs font-black">
					⇆
				</div>
			</div>
		</div>

		<!-- Floating Snapshot Control Pill (when a snapshot is captured) -->
		<div
			v-if="snapshotUrl"
			class="pointer-events-auto fixed bottom-22 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 rounded-full border border-indigo-200/90 bg-white/95 px-3.5 py-1.5 shadow-xl backdrop-blur-xl text-[11px] font-bold text-slate-800"
			data-testid="snapshot-compare-bar"
		>
			<span class="text-sm">📸</span>
			<span>改前快照 {{ snapshotTime }}</span>
			<span v-if="compareActive" class="rounded-md bg-indigo-50 px-1.5 py-0.5 font-mono text-[10px] text-indigo-600 tabular-nums">
				{{ Math.round(splitPct) }}%
			</span>
			<button
				type="button"
				class="rounded-full px-2.5 py-1 text-[11px] font-extrabold transition-colors cursor-pointer"
				:class="compareActive ? 'bg-indigo-600 text-white' : 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100'"
				@click="compareActive = !compareActive"
			>
				{{ compareActive ? "暂停对比（继续画画）" : "开启拉帘对比" }}
			</button>
			<button
				type="button"
				class="rounded-full bg-slate-100 hover:bg-slate-200 px-2.5 py-1 text-[11px] font-bold text-slate-600 cursor-pointer"
				@click="captureSnapshot"
			>
				重拍
			</button>
			<button
				type="button"
				class="h-6 w-6 rounded-full hover:bg-rose-50 text-slate-400 hover:text-rose-500 flex items-center justify-center cursor-pointer"
				aria-label="清除快照"
				@click="clearSnapshot"
			>
				×
			</button>
		</div>
	</div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";

interface GuideLine {
	id: string;
	axis: "h" | "v";
	pct: number;
}

const props = defineProps<{
	getSourceCanvas: () => HTMLCanvasElement | null;
}>();

// Blueprint Guides State
const gridMode = ref<"none" | "thirds" | "golden">("none");
const guides = ref<GuideLine[]>([]);
const rulerActive = ref(false);
const rulerStart = ref<{ x: number; y: number } | null>(null);
const rulerEnd = ref<{ x: number; y: number } | null>(null);
let rulerDragging = false;

// Snapshot Compare State
const snapshotUrl = ref<string | null>(null);
const snapshotTime = ref("");
const compareActive = ref(false);
const splitPct = ref(50);

const gridPositions = computed(() => {
	if (gridMode.value === "thirds") return [33.333, 66.667];
	if (gridMode.value === "golden") return [38.197, 61.803];
	return [];
});

const hGuides = computed(() => guides.value.filter((g) => g.axis === "h"));
const vGuides = computed(() => guides.value.filter((g) => g.axis === "v"));
const hasAnyGuideTool = computed(() => gridMode.value !== "none" || guides.value.length > 0 || rulerActive.value);

const rulerMetrics = computed(() => {
	if (!rulerStart.value || !rulerEnd.value) return null;
	const dx = Math.round(rulerEnd.value.x - rulerStart.value.x);
	const dy = Math.round(rulerEnd.value.y - rulerStart.value.y);
	const dist = Math.round(Math.hypot(dx, dy));
	const angle = (Math.atan2(-dy, dx) * (180 / Math.PI)).toFixed(1);
	return {
		dx: Math.abs(dx),
		dy: Math.abs(dy),
		dist,
		angle,
		midX: (rulerStart.value.x + rulerEnd.value.x) * 0.5,
		midY: (rulerStart.value.y + rulerEnd.value.y) * 0.5,
	};
});

// ---------------- Blueprint Guides Actions ----------------

const addGuide = (axis: "h" | "v") => {
	const count = guides.value.filter((g) => g.axis === axis).length;
	const pct = Math.min(88, Math.max(12, 35 + ((count * 13) % 45)));
	guides.value.push({ id: `${axis}-${Date.now()}-${Math.random()}`, axis, pct });
};

const removeGuide = (id: string) => {
	guides.value = guides.value.filter((g) => g.id !== id);
};

const clearGuides = () => {
	gridMode.value = "none";
	guides.value = [];
	rulerActive.value = false;
	rulerStart.value = null;
	rulerEnd.value = null;
};

const startDragGuide = (guide: GuideLine, e: PointerEvent) => {
	const target = e.currentTarget as HTMLElement;
	target.setPointerCapture?.(e.pointerId);
	const onMove = (mv: PointerEvent) => {
		if (guide.axis === "h") {
			guide.pct = Math.max(2, Math.min(98, (mv.clientY / Math.max(1, window.innerHeight)) * 100));
		} else {
			guide.pct = Math.max(2, Math.min(98, (mv.clientX / Math.max(1, window.innerWidth)) * 100));
		}
	};
	const onUp = () => {
		window.removeEventListener("pointermove", onMove);
		window.removeEventListener("pointerup", onUp);
	};
	window.addEventListener("pointermove", onMove);
	window.addEventListener("pointerup", onUp);
};

const onRulerDown = (e: PointerEvent) => {
	rulerDragging = true;
	rulerStart.value = { x: e.clientX, y: e.clientY };
	rulerEnd.value = { x: e.clientX, y: e.clientY };
};

const onRulerMove = (e: PointerEvent) => {
	if (!rulerDragging) return;
	rulerEnd.value = { x: e.clientX, y: e.clientY };
};

const onRulerUp = () => {
	rulerDragging = false;
};

// ---------------- Snapshot Compare Actions ----------------

const captureSnapshot = () => {
	const src = props.getSourceCanvas();
	if (!src) return;
	try {
		snapshotUrl.value = src.toDataURL("image/png");
		const d = new Date();
		snapshotTime.value = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
		compareActive.value = false;
		splitPct.value = 50;
	} catch {
		// ignore canvas export errors in restricted contexts
	}
};

const toggleCompare = () => {
	if (!snapshotUrl.value) {
		captureSnapshot();
		compareActive.value = true;
		return;
	}
	compareActive.value = !compareActive.value;
};

const clearSnapshot = () => {
	snapshotUrl.value = null;
	compareActive.value = false;
};

const startDragCurtain = (e: PointerEvent) => {
	const target = e.currentTarget as HTMLElement;
	target.setPointerCapture?.(e.pointerId);
	const onMove = (mv: PointerEvent) => {
		splitPct.value = Math.max(3, Math.min(97, (mv.clientX / Math.max(1, window.innerWidth)) * 100));
	};
	const onUp = () => {
		window.removeEventListener("pointermove", onMove);
		window.removeEventListener("pointerup", onUp);
	};
	window.addEventListener("pointermove", onMove);
	window.addEventListener("pointerup", onUp);
};

// ---------------- APG Host Dispatch Entrypoint ----------------

const handleDesignEffect = (payload: Record<string, unknown>) => {
	if (payload.kind === "blueprint-guides") {
		const action = payload.action;
		if (action === "toggle-grid") {
			const next = payload.grid === "golden" ? "golden" : "thirds";
			gridMode.value = gridMode.value === next ? "none" : next;
		} else if (action === "toggle-ruler") {
			rulerActive.value = !rulerActive.value;
			if (!rulerActive.value) {
				rulerStart.value = null;
				rulerEnd.value = null;
			}
		} else if (action === "add-h") {
			addGuide("h");
		} else if (action === "add-v") {
			addGuide("v");
		} else if (action === "clear") {
			clearGuides();
		}
		return;
	}

	if (payload.kind === "snapshot-compare") {
		const action = payload.action;
		if (action === "capture") captureSnapshot();
		else if (action === "toggle") toggleCompare();
		else if (action === "clear") clearSnapshot();
	}
};

const onKeyDown = (e: KeyboardEvent) => {
	if (e.key === "Escape") {
		if (rulerActive.value) rulerActive.value = false;
		else if (compareActive.value) compareActive.value = false;
	}
};

onMounted(() => window.addEventListener("keydown", onKeyDown));
onBeforeUnmount(() => window.removeEventListener("keydown", onKeyDown));

defineExpose({
	handleDesignEffect,
	clearGuides,
	clearSnapshot,
});
</script>
