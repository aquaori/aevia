<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import {
	BarChart3,
	ChevronDown,
	CircleDot,
	Cpu,
	Crown,
	Download,
	Flashlight,
	Layers,
	MessageCircle,
	Palette,
	PartyPopper,
	Power,
	Puzzle,
	ShieldCheck,
	Sparkles,
	Timer,
	Wand2,
	X,
} from "lucide-vue-next";
import type { ApgCatalog, ApgCatalogPlugin } from "../service/apgCatalog";

type PluginCategory = "all" | "vibe" | "present" | "collab" | "craft";

const props = withDefaults(
	defineProps<{
		catalog: ApgCatalog;
		enabled: (id: string) => boolean;
		busy: string;
		preview: { pluginId: string; text: string } | null;
		ready: boolean;
		visible?: boolean;
		isOwner?: boolean;
		roomDisabledIds?: ReadonlySet<string>;
		userGlobalEnabled?: (id: string) => boolean;
		userRoomOverride?: (id: string) => boolean | null;
	}>(),
	{
		visible: true,
		isOwner: false,
	}
);

const emit = defineEmits<{
	toggle: [id: string, value: boolean];
	toggleRoomOwner: [id: string, enabled: boolean];
	toggleUserRoomOverride: [id: string, value: boolean | null];
	run: [id: string, command: string];
	close: [];
	closePanel: [];
}>();

const activeCategory = ref<PluginCategory>("all");
const nativeBayOpen = ref(false);
const panelSectionRef = ref<HTMLElement | null>(null);

const CATEGORIES: Array<{ id: PluginCategory; label: string }> = [
	{ id: "all", label: "全部模组" },
	{ id: "vibe", label: "互动氛围" },
	{ id: "present", label: "演示讲解" },
	{ id: "collab", label: "协作决策" },
	{ id: "craft", label: "创作工具" },
];

const isNativeCorePlugin = (plugin: ApgCatalogPlugin) =>
	plugin.manifest.id.startsWith("aevia.native-") && !(plugin.manifest.contributes.commands?.length);

const isDisabledByRoom = (id: string) => !!props.roomDisabledIds?.has(id);

const isPluginActive = (plugin: ApgCatalogPlugin) => {
	if (props.isOwner) return !isDisabledByRoom(plugin.manifest.id);
	return props.enabled(plugin.manifest.id) && !isDisabledByRoom(plugin.manifest.id);
};

// Non-owners NEVER see plugins disabled by the room owner!
const visibleExtensionPlugins = computed(() =>
	props.catalog.plugins.filter((p) => {
		if (isNativeCorePlugin(p)) return false;
		if (!props.isOwner && isDisabledByRoom(p.manifest.id)) return false;
		return true;
	})
);

const nativeCorePlugins = computed(() => props.catalog.plugins.filter((p) => isNativeCorePlugin(p)));

const hasCursorChatEnabled = computed(() =>
	props.catalog.plugins.some(
		(p) => (p.manifest.id === "aevia.cursor-chat" || p.manifest.id === "aevia.cursor-reactions") && props.enabled(p.manifest.id)
	)
);

const getPluginMeta = (plugin: ApgCatalogPlugin) => {
	const id = plugin.manifest.id;
	if (id.includes("cursor-chat")) {
		return {
			category: "vibe" as PluginCategory,
			tagline: "点击画布固定评论气泡，按 / 随时留言",
			icon: MessageCircle,
			iconBg: "from-sky-400 via-cyan-500 to-teal-500",
			accentBorder: "border-cyan-200/80",
			spine: "bg-gradient-to-b from-sky-400 via-cyan-500 to-teal-500",
			led: "#06b6d4",
			slotTag: "COM-01",
		};
	}
	if (id.includes("cursor-reactions")) {
		return {
			category: "vibe" as PluginCategory,
			tagline: "按住喷射 🎉 🔥 ❤️ 物理表情礼花",
			icon: PartyPopper,
			iconBg: "from-amber-400 via-pink-500 to-rose-500",
			accentBorder: "border-pink-200/80",
			spine: "bg-gradient-to-b from-amber-400 via-pink-500 to-rose-500",
			led: "#ec4899",
			slotTag: "FX-02",
		};
	}
	if (id.includes("laser-pointer")) {
		return {
			category: "present" as PluginCategory,
			tagline: "1.4 秒丝滑渐隐虹彩激光指示轨迹",
			icon: Wand2,
			iconBg: "from-indigo-500 via-violet-500 to-fuchsia-500",
			accentBorder: "border-indigo-200/80",
			spine: "bg-gradient-to-b from-indigo-500 via-violet-500 to-fuchsia-500",
			led: "#7c3aed",
			slotTag: "OPT-03",
		};
	}
	if (id.includes("spotlight")) {
		return {
			category: "present" as PluginCategory,
			tagline: "全房互斥聚光灯讲解，按 Esc 柔和退出",
			icon: Flashlight,
			iconBg: "from-amber-400 via-orange-500 to-rose-500",
			accentBorder: "border-amber-200/80",
			spine: "bg-gradient-to-b from-amber-400 via-orange-500 to-rose-500",
			led: "#f59e0b",
			slotTag: "LUX-04",
		};
	}
	if (id.includes("studio-timer")) {
		return {
			category: "collab" as PluginCategory,
			tagline: "全房同步悬挂吊钟，倒计时结束礼花庆祝",
			icon: Timer,
			iconBg: "from-emerald-400 to-teal-500",
			accentBorder: "border-emerald-200/80",
			spine: "bg-gradient-to-b from-emerald-400 to-teal-500",
			led: "#10b981",
			slotTag: "CLK-05",
		};
	}
	if (id.includes("dot-voting")) {
		return {
			category: "collab" as PluginCategory,
			tagline: "在画布任意位置贴圆点投票，限票统计",
			icon: CircleDot,
			iconBg: "from-teal-400 to-cyan-500",
			accentBorder: "border-teal-200/80",
			spine: "bg-gradient-to-b from-teal-400 to-cyan-500",
			led: "#14b8a6",
			slotTag: "DOT-06",
		};
	}
	if (id.includes("poll-voting")) {
		return {
			category: "collab" as PluginCategory,
			tagline: "盲投锁定顶部选项投票，自定义配色进度条",
			icon: BarChart3,
			iconBg: "from-violet-500 to-indigo-500",
			accentBorder: "border-violet-200/80",
			spine: "bg-gradient-to-b from-violet-500 to-indigo-500",
			led: "#6366f1",
			slotTag: "POL-07",
		};
	}
	if (id.includes("studio-export")) {
		return {
			category: "craft" as PluginCategory,
			tagline: "实时高清预览、自由裁切与多页 ZIP 打包",
			icon: Download,
			iconBg: "from-sky-500 to-blue-600",
			accentBorder: "border-sky-200/80",
			spine: "bg-gradient-to-b from-sky-500 to-blue-600",
			led: "#0ea5e9",
			slotTag: "EXP-08",
		};
	}
	if (id.includes("board-templates")) {
		return {
			category: "craft" as PluginCategory,
			tagline: "一键铺设 SWOT、敏捷看板、KPT 与架构分层",
			icon: Layers,
			iconBg: "from-indigo-500 via-blue-500 to-cyan-500",
			accentBorder: "border-indigo-200/80",
			spine: "bg-gradient-to-b from-indigo-500 via-blue-500 to-cyan-500",
			led: "#6366f1",
			slotTag: "TPL-09",
		};
	}
	if (id.includes("blueprint-guides")) {
		return {
			category: "craft" as PluginCategory,
			tagline: "九宫格 / 黄金分割构图、参考线与红线测距尺",
			icon: Wand2,
			iconBg: "from-cyan-500 via-sky-500 to-indigo-500",
			accentBorder: "border-cyan-200/80",
			spine: "bg-gradient-to-b from-cyan-500 via-sky-500 to-indigo-500",
			led: "#06b6d4",
			slotTag: "CAD-10",
		};
	}
	if (id.includes("snapshot-compare")) {
		return {
			category: "craft" as PluginCategory,
			tagline: "定格改前快照，左右拖动拉帘直观对比改稿差异",
			icon: Sparkles,
			iconBg: "from-fuchsia-500 via-purple-500 to-indigo-500",
			accentBorder: "border-fuchsia-200/80",
			spine: "bg-gradient-to-b from-fuchsia-500 via-purple-500 to-indigo-500",
			led: "#d946ef",
			slotTag: "DIF-11",
		};
	}
	if (plugin.manifest.contributes.palettes?.length) {
		return {
			category: "craft" as PluginCategory,
			tagline: "扩展画室自定义调色板色卡",
			icon: Palette,
			iconBg: "from-emerald-400 to-teal-500",
			accentBorder: "border-emerald-200/80",
			spine: "bg-gradient-to-b from-emerald-400 to-teal-500",
			led: "#10b981",
			slotTag: "PAL-XX",
		};
	}
	return {
		category: "craft" as PluginCategory,
		tagline: "沙盒扩展模组",
		icon: Puzzle,
		iconBg: "from-sky-500 to-indigo-500",
		accentBorder: "border-slate-200/80",
		spine: "bg-gradient-to-b from-sky-500 to-indigo-500",
		led: "#6366f1",
		slotTag: "MOD-XX",
	};
};

const filteredExtensionPlugins = computed(() => {
	if (activeCategory.value === "all") return visibleExtensionPlugins.value;
	return visibleExtensionPlugins.value.filter((p) => getPluginMeta(p).category === activeCategory.value);
});

const activeExtensionCount = computed(() =>
	visibleExtensionPlugins.value.filter((p) => isPluginActive(p)).length
);

const handleOutsidePointerDown = (event: PointerEvent) => {
	if (!props.visible) return;
	const target = event.target as Node | null;
	if (!target) return;
	if (panelSectionRef.value?.contains(target)) return;
	emit("closePanel");
};

onMounted(() => {
	document.addEventListener("pointerdown", handleOutsidePointerDown, true);
});

onUnmounted(() => {
	document.removeEventListener("pointerdown", handleOutsidePointerDown, true);
});
</script>

<template>
	<div v-if="catalog.plugins.length" data-testid="apg-panel">
		<!-- Standalone Receipt Slip when panel is closed but a plugin returns preview output -->
		<transition
			enter-active-class="transition duration-200 ease-out"
			enter-from-class="opacity-0 -translate-y-2 scale-95"
			enter-to-class="opacity-100 translate-y-0 scale-100"
			leave-active-class="transition duration-150 ease-in"
			leave-from-class="opacity-100 translate-y-0 scale-100"
			leave-to-class="opacity-0 -translate-y-2 scale-95"
		>
			<div
				v-if="!visible && preview"
				role="status"
				class="fixed top-18 right-3.5 sm:right-5 z-70 w-80 max-w-[calc(100vw-1.75rem)] rounded-2xl border border-amber-200/90 bg-gradient-to-b from-amber-50/95 to-orange-50/90 p-3.5 text-slate-700 shadow-lg backdrop-blur-md"
			>
				<div class="mb-1.5 flex items-center justify-between gap-2 border-b border-dashed border-amber-300/80 pb-1.5">
					<span class="text-[10px] font-bold uppercase tracking-wider text-amber-700">
						插件回执 · {{ preview.pluginId }}
					</span>
					<button
						type="button"
						class="inline-flex h-5 w-5 items-center justify-center rounded-md text-amber-600 hover:bg-amber-200/60 transition-colors cursor-pointer"
						aria-label="关闭回执"
						@click="emit('close')"
					>
						<X class="h-3.5 w-3.5" />
					</button>
				</div>
				<p class="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-slate-700">{{ preview.text }}</p>
			</div>
		</transition>

		<!-- Tactile Plugin Cartridge Deck (scrollable flex layout that never gets clipped on short screens) -->
		<transition
			enter-active-class="transition duration-200 ease-out"
			enter-from-class="opacity-0 -translate-y-2 scale-95"
			enter-to-class="opacity-100 translate-y-0 scale-100"
			leave-active-class="transition duration-150 ease-in"
			leave-from-class="opacity-100 translate-y-0 scale-100"
			leave-to-class="opacity-0 -translate-y-2 scale-95"
		>
			<section
				v-if="visible"
				ref="panelSectionRef"
				aria-label="插件百宝箱"
				class="af-room-popover af-room-ribbon-bar fixed top-18 right-3.5 sm:right-5 z-80 w-[min(640px,calc(100vw-1.75rem))] max-h-[min(580px,calc(100vh-6rem))] rounded-3xl flex flex-col overflow-hidden pointer-events-auto shadow-2xl"
			>
				<!-- Deck Console Header -->
				<div class="px-4.5 pt-4.5 pb-3 bg-white/90 border-b border-slate-100 shrink-0 space-y-3">
					<div class="flex items-start justify-between gap-3">
						<div class="flex items-center gap-3 min-w-0">
							<span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500 via-purple-500 to-pink-500 text-white shadow-sm">
								<Sparkles class="h-5 w-5" />
							</span>
							<div class="min-w-0">
								<div class="flex items-center gap-2 flex-wrap">
									<h2 class="text-sm font-extrabold tracking-tight text-slate-900">Aevia 模组机架</h2>
									<span
										v-if="isOwner"
										class="inline-flex items-center gap-0.5 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-700 border border-amber-200/80"
									>
										<Crown class="h-2.5 w-2.5" />
										房主管控
									</span>
									<span
										v-else
										class="inline-flex items-center gap-0.5 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 border border-emerald-200/70"
									>
										<ShieldCheck class="h-2.5 w-2.5" />
										沙盒运行
									</span>
								</div>
								<p class="text-[11px] text-slate-400 mt-0.5">
									{{ isOwner ? "自由插拔房间模组，开关状态实时广播全房成员" : "按需插拔个人扩展模组，打造专属协作画室" }}
								</p>
							</div>
						</div>

						<!-- Live LED Matrix Strip + Close Button -->
						<div class="flex items-center gap-2 shrink-0">
							<div
								v-if="visibleExtensionPlugins.length"
								class="hidden sm:flex items-center gap-2 rounded-2xl bg-slate-900 px-3 py-1.5 shadow-inner"
								title="模组电源状态灯"
							>
								<div class="flex items-center gap-1">
									<span
										v-for="p in visibleExtensionPlugins"
										:key="p.manifest.id"
										class="h-2 w-2 rounded-full transition-all duration-300"
										:style="
											isPluginActive(p)
												? { backgroundColor: getPluginMeta(p).led, boxShadow: `0 0 6px ${getPluginMeta(p).led}` }
												: { backgroundColor: 'rgba(148, 163, 184, 0.28)' }
										"
									></span>
								</div>
								<span class="font-mono text-[10px] font-bold text-slate-200 tabular-nums">
									{{ activeExtensionCount }}/{{ visibleExtensionPlugins.length }}
								</span>
							</div>

							<button
								type="button"
								aria-label="关闭插件面板"
								class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition-colors cursor-pointer"
								@click="emit('closePanel')"
							>
								<X class="h-4 w-4" />
							</button>
						</div>
					</div>

					<!-- Category Filter Rail -->
					<div class="flex items-center gap-1.5 overflow-x-auto pb-0.5 scrollbar-hide">
						<button
							v-for="cat in CATEGORIES"
							:key="cat.id"
							type="button"
							@click="activeCategory = cat.id"
							class="rounded-xl px-2.5 py-1 text-[11px] font-bold transition-all cursor-pointer shrink-0"
							:class="
								activeCategory === cat.id
									? 'bg-indigo-600 text-white shadow-xs'
									: 'bg-slate-100/90 text-slate-500 hover:bg-slate-200/70 hover:text-slate-800'
							"
						>
							{{ cat.label }}
						</button>
					</div>
				</div>

				<!-- Scrollable Cartridge Bay -->
				<div class="flex-1 min-h-0 overflow-y-auto px-4.5 py-3.5 space-y-3.5 af-deck-scroll">
					<!-- Preview Receipt Slip inside drawer -->
					<div
						v-if="preview"
						role="status"
						class="rounded-2xl border border-amber-200/90 bg-gradient-to-b from-amber-50/95 to-orange-50/70 p-3 text-slate-700 shadow-xs"
					>
						<div class="mb-1.5 flex items-center justify-between gap-2 border-b border-dashed border-amber-300/80 pb-1.5">
							<span class="text-[10px] font-bold uppercase tracking-wider text-amber-700">
								插件回执 · {{ preview.pluginId }}
							</span>
							<button
								type="button"
								class="inline-flex h-5 w-5 items-center justify-center rounded-md text-amber-600 hover:bg-amber-200/60 transition-colors cursor-pointer"
								aria-label="关闭回执"
								@click="emit('close')"
							>
								<X class="h-3.5 w-3.5" />
							</button>
						</div>
						<p class="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-slate-700">{{ preview.text }}</p>
					</div>

					<!-- 2-Column Tactile Cartridge Grid -->
					<div v-if="filteredExtensionPlugins.length" class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
						<div
							v-for="plugin in filteredExtensionPlugins"
							:key="plugin.manifest.id"
							:data-apg-plugin="plugin.manifest.id"
							class="group relative overflow-hidden rounded-2xl border p-3.5 pl-4 transition-all duration-200 flex flex-col justify-between gap-2.5"
							:class="[
								isPluginActive(plugin)
									? getPluginMeta(plugin).accentBorder + ' bg-white shadow-[0_6px_18px_-8px_rgba(15,23,42,0.14)] hover:-translate-y-0.5'
									: 'border-slate-200/75 bg-slate-100/65 opacity-70',
							]"
						>
							<!-- Colored Cartridge Left Spine -->
							<span
								class="absolute inset-y-2.5 left-1.5 w-1 rounded-full transition-opacity duration-200"
								:class="[getPluginMeta(plugin).spine, isPluginActive(plugin) ? 'opacity-100' : 'opacity-25']"
							></span>

							<!-- Top Slot Label + Grip Notches + Power Switch -->
							<div class="flex items-start justify-between gap-2">
								<div class="flex items-center gap-2.5 min-w-0">
									<span
										class="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow-xs transition-transform duration-200"
										:class="[getPluginMeta(plugin).iconBg, isPluginActive(plugin) ? 'scale-100' : 'grayscale opacity-70 scale-95']"
									>
										<component :is="getPluginMeta(plugin).icon" class="h-4.5 w-4.5" />
									</span>
									<div class="min-w-0">
										<div class="flex items-center gap-1.5">
											<span class="truncate text-xs font-extrabold text-slate-800">{{ plugin.manifest.name }}</span>
											<span
												class="h-1.5 w-1.5 rounded-full shrink-0 transition-all"
												:style="
													isPluginActive(plugin)
														? { backgroundColor: getPluginMeta(plugin).led, boxShadow: `0 0 6px ${getPluginMeta(plugin).led}` }
														: { backgroundColor: '#cbd5e1' }
												"
											></span>
										</div>
										<div class="flex items-center gap-1.5 text-[10px] text-slate-400 mt-0.5">
											<span class="font-mono font-semibold text-slate-400/90">{{ getPluginMeta(plugin).slotTag }}</span>
											<span>·</span>
											<span>{{ plugin.manifest.scope === "user" ? "个人模组" : "房间协作" }}</span>
										</div>
									</div>
								</div>

								<!-- Owner Master Switch -->
								<button
									v-if="isOwner"
									type="button"
									role="switch"
									:aria-checked="!isDisabledByRoom(plugin.manifest.id)"
									:aria-label="(isDisabledByRoom(plugin.manifest.id) ? '在本房间启用 ' : '在本房间禁用 ') + plugin.manifest.name"
									class="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors duration-200 cursor-pointer border"
									:class="
										!isDisabledByRoom(plugin.manifest.id)
											? 'bg-indigo-600 border-indigo-600'
											: 'bg-slate-200/90 border-slate-300/80'
									"
									@click="emit('toggleRoomOwner', plugin.manifest.id, isDisabledByRoom(plugin.manifest.id))"
								>
									<span
										class="inline-block h-4.5 w-4.5 rounded-full bg-white shadow-sm transition-transform duration-200"
										:class="!isDisabledByRoom(plugin.manifest.id) ? 'translate-x-5' : 'translate-x-0'"
									></span>
								</button>

								<!-- Member Personal Switch for user-scoped plugins -->
								<button
									v-else-if="plugin.manifest.scope === 'user'"
									type="button"
									role="switch"
									:aria-checked="enabled(plugin.manifest.id)"
									:aria-label="(enabled(plugin.manifest.id) ? '关闭 ' : '开启 ') + plugin.manifest.name"
									class="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors duration-200 cursor-pointer border"
									:class="
										enabled(plugin.manifest.id)
											? 'bg-indigo-600 border-indigo-600'
											: 'bg-slate-200/90 border-slate-300/80'
									"
									@click="emit('toggle', plugin.manifest.id, !enabled(plugin.manifest.id))"
								>
									<span
										class="inline-block h-4.5 w-4.5 rounded-full bg-white shadow-sm transition-transform duration-200"
										:class="enabled(plugin.manifest.id) ? 'translate-x-5' : 'translate-x-0'"
									></span>
								</button>

								<!-- Member System-Plugin Active Status Pill -->
								<span
									v-else
									class="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200/80 px-2 py-0.5 text-[10px] font-bold text-emerald-700 shrink-0"
								>
									<Power class="h-2.5 w-2.5" />
									已就绪
								</span>
							</div>

							<!-- Cartridge Tagline + Bottom Slot Status -->
							<p class="text-[11px] text-slate-500 leading-relaxed">
								{{ getPluginMeta(plugin).tagline }}
							</p>

							<!-- Member Room-Level Override Bar (for user-scoped plugins) -->
							<div
								v-if="!isOwner && plugin.manifest.scope === 'user'"
								class="flex items-center justify-between pt-2 border-t border-slate-100 text-[10px]"
							>
								<span class="text-slate-400">
									本房间：{{
										userRoomOverride?.(plugin.manifest.id) === true
											? "强制开启"
											: userRoomOverride?.(plugin.manifest.id) === false
												? "仅本房关闭"
												: "跟随全局"
									}}
								</span>
								<button
									type="button"
									class="font-bold text-indigo-600 hover:underline cursor-pointer"
									@click="
										emit(
											'toggleUserRoomOverride',
											plugin.manifest.id,
											userRoomOverride?.(plugin.manifest.id) === null
												? !enabled(plugin.manifest.id)
												: null
										)
									"
								>
									{{ userRoomOverride?.(plugin.manifest.id) === null ? "仅本房切换" : "恢复跟随全局" }}
								</button>
							</div>
						</div>
					</div>

					<div
						v-else
						class="py-8 text-center rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 text-xs text-slate-400"
					>
						当前分类下暂无可用模组
					</div>

					<!-- Collapsible Native Core Engine Bay (keeps native DOM contract with 0 buttons inside native cards) -->
					<div v-if="nativeCorePlugins.length" class="rounded-2xl border border-slate-200/75 bg-slate-50/80 overflow-hidden">
						<button
							type="button"
							@click="nativeBayOpen = !nativeBayOpen"
							class="w-full px-3.5 py-2.5 flex items-center justify-between text-[11px] font-bold text-slate-500 hover:text-slate-700 transition-colors cursor-pointer"
						>
							<span class="inline-flex items-center gap-1.5">
								<Cpu class="h-3.5 w-3.5 text-slate-400" />
								<span>原生画室引擎舱（{{ nativeCorePlugins.length }} 项核心驱动）</span>
							</span>
							<span class="inline-flex items-center gap-1.5 text-[10px] font-medium text-slate-400">
								<Layers class="h-3 w-3" />
								<span>部署托管</span>
								<ChevronDown class="h-3.5 w-3.5 transition-transform duration-200" :class="{ 'rotate-180': nativeBayOpen }" />
							</span>
						</button>
						<div v-show="nativeBayOpen" class="px-3.5 pb-3 pt-1 grid grid-cols-2 sm:grid-cols-3 gap-1.5">
							<div
								v-for="plugin in nativeCorePlugins"
								:key="plugin.manifest.id"
								:data-apg-plugin="plugin.manifest.id"
								class="flex items-center gap-1.5 rounded-xl border border-slate-200/70 bg-white/90 px-2.5 py-1.5"
							>
								<span class="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400"></span>
								<span class="truncate text-[11px] font-semibold text-slate-600">{{ plugin.manifest.name }}</span>
							</div>
						</div>
					</div>
				</div>

				<!-- Footer Hint Bar -->
				<div
					v-if="hasCursorChatEnabled"
					class="px-4.5 py-2.5 bg-indigo-50/60 border-t border-indigo-100/80 flex items-center justify-between gap-2 text-[11px] font-medium text-indigo-700/85 shrink-0"
				>
					<span>
						画布按 <kbd class="mx-0.5 rounded bg-white px-1.5 py-0.5 font-mono text-[10px] font-bold shadow-2xs border border-indigo-200">/</kbd> 放置评论气泡 · 扩展工具位于底部「更多工具」
					</span>
					<span class="font-mono text-[10px] text-indigo-400 hidden sm:inline">AEVIA APG v2</span>
				</div>
			</section>
		</transition>
	</div>
</template>

<style scoped>
	.af-deck-scroll {
		scrollbar-width: thin;
		scrollbar-color: rgba(148, 163, 184, 0.45) transparent;
	}
	.af-deck-scroll::-webkit-scrollbar {
		width: 6px;
		height: 6px;
	}
	.af-deck-scroll::-webkit-scrollbar-track {
		background: transparent;
	}
	.af-deck-scroll::-webkit-scrollbar-thumb {
		background: rgba(148, 163, 184, 0.4);
		border-radius: 999px;
	}
	.af-deck-scroll::-webkit-scrollbar-thumb:hover {
		background: rgba(100, 116, 139, 0.6);
	}
</style>
