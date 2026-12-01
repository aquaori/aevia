<script setup lang="ts">
import { computed } from "vue";
import {
	BarChart3,
	Cpu,
	Crown,
	Download,
	Layers,
	Palette,
	PartyPopper,
	Puzzle,
	ShieldCheck,
	Sparkles,
	Timer,
	Wand2,
	X,
} from "lucide-vue-next";
import type { ApgCatalog, ApgCatalogPlugin } from "../service/apgCatalog";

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

const isNativeCorePlugin = (plugin: ApgCatalogPlugin) =>
	plugin.manifest.id.startsWith("aevia.native-") && !(plugin.manifest.contributes.commands?.length);

const isDisabledByRoom = (id: string) => !!props.roomDisabledIds?.has(id);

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
	props.catalog.plugins.some((p) => p.manifest.id === "aevia.cursor-reactions" && props.enabled(p.manifest.id))
);

const getPluginTheme = (plugin: ApgCatalogPlugin) => {
	const id = plugin.manifest.id;
	if (id.includes("cursor-reactions")) {
		return {
			icon: PartyPopper,
			iconBg: "from-amber-400 via-pink-500 to-rose-500",
			accentBorder: "border-pink-200/70",
			spine: "bg-gradient-to-b from-amber-400 via-pink-500 to-rose-500",
			badgeBg: "bg-pink-50 text-pink-600 border-pink-200/70",
		};
	}
	if (id.includes("laser-pointer")) {
		return {
			icon: Wand2,
			iconBg: "from-indigo-500 via-violet-500 to-fuchsia-500",
			accentBorder: "border-indigo-200/70",
			spine: "bg-gradient-to-b from-indigo-500 via-violet-500 to-fuchsia-500",
			badgeBg: "bg-indigo-50 text-indigo-600 border-indigo-200/70",
		};
	}
	if (id.includes("studio-timer")) {
		return {
			icon: Timer,
			iconBg: "from-emerald-400 to-teal-500",
			accentBorder: "border-emerald-200/70",
			spine: "bg-gradient-to-b from-emerald-400 to-teal-500",
			badgeBg: "bg-emerald-50 text-emerald-600 border-emerald-200/70",
		};
	}
	if (id.includes("poll-voting")) {
		return {
			icon: BarChart3,
			iconBg: "from-violet-500 to-indigo-500",
			accentBorder: "border-violet-200/70",
			spine: "bg-gradient-to-b from-violet-500 to-indigo-500",
			badgeBg: "bg-violet-50 text-violet-600 border-violet-200/70",
		};
	}
	if (id.includes("studio-export")) {
		return {
			icon: Download,
			iconBg: "from-sky-500 to-blue-600",
			accentBorder: "border-sky-200/70",
			spine: "bg-gradient-to-b from-sky-500 to-blue-600",
			badgeBg: "bg-sky-50 text-sky-600 border-sky-200/70",
		};
	}
	if (plugin.manifest.contributes.palettes?.length) {
		return {
			icon: Palette,
			iconBg: "from-emerald-400 to-teal-500",
			accentBorder: "border-emerald-200/70",
			spine: "bg-gradient-to-b from-emerald-400 to-teal-500",
			badgeBg: "bg-emerald-50 text-emerald-600 border-emerald-200/70",
		};
	}
	return {
		icon: Puzzle,
		iconBg: "from-sky-500 to-indigo-500",
		accentBorder: "border-slate-200/80",
		spine: "bg-gradient-to-b from-sky-500 to-indigo-500",
		badgeBg: "bg-slate-100 text-slate-600 border-slate-200/80",
	};
};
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

		<!-- Plugin Manager Drawer (opened from top-right header dropdown menu) -->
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
				aria-label="插件百宝箱"
				class="af-room-popover af-room-ribbon-bar fixed top-18 right-3.5 sm:right-5 z-80 w-[352px] max-w-[calc(100vw-1.75rem)] max-h-[74vh] overflow-y-auto scrollbar-hide rounded-3xl p-4 pt-4.5 flex flex-col gap-3 pointer-events-auto"
			>
				<!-- Drawer Header -->
				<div class="flex items-center justify-between gap-2">
					<div class="flex items-center gap-2.5 min-w-0">
						<span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 via-purple-500 to-pink-500 text-white shadow-xs">
							<Sparkles class="h-4 w-4" />
						</span>
						<div class="min-w-0">
							<div class="flex items-center gap-1.5">
								<h2 class="text-sm font-extrabold tracking-tight text-slate-800">插件百宝箱</h2>
								<span
									v-if="isOwner"
									class="inline-flex items-center gap-0.5 rounded-full bg-amber-50 px-1.5 py-0.5 text-[9px] font-bold text-amber-700 border border-amber-200/80"
								>
									<Crown class="h-2.5 w-2.5" />
									房主管控
								</span>
								<span
									v-else
									class="inline-flex items-center gap-0.5 rounded-full bg-emerald-50 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-700 border border-emerald-200/70"
								>
									<ShieldCheck class="h-2.5 w-2.5" />
									沙盒
								</span>
							</div>
							<p class="text-[10px] text-slate-400">
								{{ isOwner ? "房主可控制本房间全部插件（高于成员个人配置）" : "仅展示本房间已启用的插件" }}
							</p>
						</div>
					</div>
					<button
						type="button"
						aria-label="关闭插件面板"
						class="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition-colors cursor-pointer"
						@click="emit('closePanel')"
					>
						<X class="h-4 w-4" />
					</button>
				</div>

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

				<!-- Section 1: Extension Cartridges (Owner Room Control + Member Personal Global/Room Toggle) -->
				<div v-if="visibleExtensionPlugins.length" class="flex flex-col gap-2.5">
					<div
						v-for="plugin in visibleExtensionPlugins"
						:key="plugin.manifest.id"
						:data-apg-plugin="plugin.manifest.id"
						class="relative overflow-hidden rounded-2xl border bg-white/90 p-3 pl-4 transition-all duration-200"
						:class="[
							enabled(plugin.manifest.id) && !isDisabledByRoom(plugin.manifest.id)
								? getPluginTheme(plugin).accentBorder + ' shadow-[0_4px_14px_-6px_rgba(15,23,42,0.12)]'
								: 'border-slate-200/70 bg-slate-50/70 opacity-75',
						]"
					>
						<span
							class="absolute inset-y-2 left-1.5 w-1 rounded-full transition-opacity"
							:class="[
								getPluginTheme(plugin).spine,
								enabled(plugin.manifest.id) && !isDisabledByRoom(plugin.manifest.id) ? 'opacity-100' : 'opacity-25',
							]"
						></span>

						<div class="flex items-center justify-between gap-2">
							<div class="flex items-center gap-2.5 min-w-0">
								<span
									class="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow-xs"
									:class="getPluginTheme(plugin).iconBg"
								>
									<component :is="getPluginTheme(plugin).icon" class="h-4 w-4" />
								</span>
								<div class="min-w-0">
									<div class="truncate text-xs font-bold text-slate-800">{{ plugin.manifest.name }}</div>
									<div class="flex items-center gap-1.5 text-[10px] text-slate-400">
										<span class="font-mono">v{{ plugin.manifest.version }}</span>
										<span>·</span>
										<span>{{ plugin.manifest.scope === "user" ? "个人可用" : "房间协作" }}</span>
									</div>
								</div>
							</div>

							<!-- Owner: room-level master switch for ALL extension plugins -->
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

							<!-- Member: personal switch for user-scoped plugins (or active badge for system plugins) -->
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
							<span
								v-else
								class="shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold"
								:class="getPluginTheme(plugin).badgeBg"
							>
								房间已开启
							</span>
						</div>

						<!-- Member personal scope selector: Global Default vs Current Room Override -->
						<div
							v-if="!isOwner && plugin.manifest.scope === 'user' && userRoomOverride"
							class="mt-2 flex items-center justify-between gap-2 rounded-xl bg-slate-50/90 px-2.5 py-1.5 text-[10px]"
						>
							<span class="text-slate-500">
								{{
									userRoomOverride(plugin.manifest.id) === null
										? `跟随个人默认（${userGlobalEnabled?.(plugin.manifest.id) ? "开启" : "关闭"}）`
										: `仅本房间覆盖为：${userRoomOverride(plugin.manifest.id) ? "开启" : "关闭"}`
								}}
							</span>
							<button
								type="button"
								class="font-bold text-indigo-600 hover:underline cursor-pointer"
								@click="
									emit(
										'toggleUserRoomOverride',
										plugin.manifest.id,
										userRoomOverride(plugin.manifest.id) === null ? !enabled(plugin.manifest.id) : null
									)
								"
							>
								{{ userRoomOverride(plugin.manifest.id) === null ? "仅改本房间" : "恢复跟随默认" }}
							</button>
						</div>

						<!-- Owner disabled notice -->
						<div
							v-if="isOwner && isDisabledByRoom(plugin.manifest.id)"
							class="mt-2 rounded-xl bg-rose-50/80 px-2.5 py-1.5 text-[10px] font-semibold text-rose-600"
						>
							已在本房间强制禁用 · 所有成员均不可见与使用
						</div>
					</div>
				</div>

				<!-- Section 2: Native Core Modules (Compact Hardware Chip Grid, zero buttons inside native cards) -->
				<div v-if="nativeCorePlugins.length" class="border-t border-slate-200/70 pt-2.5">
					<div class="mb-2 flex items-center justify-between px-0.5">
						<span class="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
							<Cpu class="h-3 w-3" />
							原生画室组件
						</span>
						<span class="inline-flex items-center gap-1 text-[10px] font-medium text-slate-400">
							<Layers class="h-3 w-3" />
							部署托管
						</span>
					</div>
					<div class="grid grid-cols-2 gap-1.5">
						<div
							v-for="plugin in nativeCorePlugins"
							:key="plugin.manifest.id"
							:data-apg-plugin="plugin.manifest.id"
							class="flex items-center gap-1.5 rounded-xl border border-slate-200/70 bg-slate-50/85 px-2.5 py-1.5"
						>
							<span class="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.8)]"></span>
							<span class="truncate text-[11px] font-semibold text-slate-600">{{ plugin.manifest.name }}</span>
						</div>
					</div>
				</div>

				<!-- Helpful Tip Footer -->
				<div class="flex items-center justify-between rounded-xl bg-indigo-50/60 border border-indigo-100/80 px-2.5 py-1.5 text-[10px] font-medium text-indigo-700">
					<span v-if="hasCursorChatEnabled">
						画布按 <kbd class="mx-0.5 rounded border border-indigo-200 bg-white px-1 font-mono font-bold text-indigo-600">/</kbd> 发光标气泡 · 扩展工具位于底部「更多工具」
					</span>
					<span v-else>已启用的扩展工具位于底部「更多工具」抽屉</span>
				</div>
			</section>
		</transition>
	</div>
</template>
