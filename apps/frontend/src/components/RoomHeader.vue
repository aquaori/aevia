<!-- File role: room header UI for room info, live avatar stack, sharing, and collaboration entry points. -->
<script setup lang="ts">
	import { computed, onUnmounted, ref } from "vue";
	import { Users, Copy, Check, Keyboard, Settings, UserPlus, MoreHorizontal, Film, Sparkles, Download, Puzzle, Timer, Wand2 } from "lucide-vue-next";
	import aeviaIconUrl from "../assets/brand/aevia-icon.png";
	import type { ApgToolbarItemView } from "../service/apgCatalog";

	const HEADER_PLUGIN_ICONS = {
		download: Download,
		sparkles: Sparkles,
		timer: Timer,
		wand: Wand2,
		puzzle: Puzzle,
	} as const;
	const resolveHeaderPluginIcon = (icon?: string) =>
		icon ? (HEADER_PLUGIN_ICONS[icon as keyof typeof HEADER_PLUGIN_ICONS] ?? null) : null;

	const props = defineProps<{
		visible: boolean;
		canShare: boolean;
		canManageRoom: boolean;
		roomName: string;
		roomId: string;
		moreOpen: boolean;
		onlineCount: number;
		memberList?: [string, string][];
		hasCopied: boolean;
		onToggleMore: () => void;
		onCopyLink: () => void;
		onOpenMemberList: () => void;
		onOpenRoomSettings: () => void;
		onToggleShortcuts: () => void;
		onOpenTimelapse?: () => void;
		pluginCount?: number;
		onOpenPlugins?: () => void;
		headerPluginItems?: ApgToolbarItemView[];
		onRunHeaderPlugin?: (item: ApgToolbarItemView) => void;
	}>();

	const avatarPalette = [
		"from-indigo-500 to-violet-500 text-white",
		"from-pink-500 to-rose-500 text-white",
		"from-amber-400 to-orange-500 text-white",
		"from-emerald-400 to-teal-500 text-white",
		"from-sky-400 to-blue-500 text-white",
	];

	const visibleMembers = computed(() => (props.memberList ?? []).slice(0, 3));
	const overflowCount = computed(() => Math.max(0, props.onlineCount - visibleMembers.value.length));
	const formattedRoomId = computed(() => {
		const raw = (props.roomId || "").trim();
		if (raw.length === 6) return `${raw.slice(0, 3)}·${raw.slice(3)}`;
		return raw;
	});

	const copiedCode = ref(false);
	let copyTimer: ReturnType<typeof setTimeout> | null = null;
	const copyRoomCode = async () => {
		if (!props.roomId) return;
		try {
			await navigator.clipboard?.writeText(props.roomId);
			copiedCode.value = true;
			if (copyTimer) clearTimeout(copyTimer);
			copyTimer = setTimeout(() => {
				copiedCode.value = false;
			}, 1600);
		} catch {
			// Ignore clipboard failures in restricted contexts
		}
	};

	onUnmounted(() => {
		if (copyTimer) clearTimeout(copyTimer);
	});
</script>

<template>
	<transition
		enter-active-class="transition duration-300"
		enter-from-class="-translate-y-full opacity-0"
		enter-to-class="translate-y-0 opacity-100"
		leave-active-class="transition duration-300"
		leave-from-class="translate-y-0 opacity-100"
		leave-to-class="-translate-y-full opacity-0"
	>
		<div
			v-if="props.visible"
			class="absolute top-0 left-0 right-0 h-16 px-3.5 sm:px-5 flex justify-between items-center z-20 pointer-events-none"
		>
			<!-- Left: Aevia Studio Room Plaque -->
			<div
				class="relative pointer-events-auto af-room-island af-room-ribbon-bar flex items-center gap-2.5 px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-2xl max-w-[52vw] sm:max-w-md"
			>
				<div
					class="w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-white border border-slate-200/85 flex items-center justify-center shadow-xs shrink-0 overflow-hidden p-0.5"
				>
					<img :src="aeviaIconUrl" alt="Aevia" class="w-full h-full object-contain" />
				</div>
				<div class="min-w-0 flex items-center gap-2">
					<div class="font-extrabold text-slate-900 text-sm sm:text-[15px] leading-tight tracking-tight truncate">
						{{ props.roomName || "协作画布" }}
					</div>
					<button
						v-if="props.roomId"
						type="button"
						@click="copyRoomCode"
						class="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100/90 hover:bg-indigo-50 border border-slate-200/70 hover:border-indigo-200 text-[11px] font-mono font-bold text-slate-500 hover:text-indigo-600 transition-all cursor-pointer active:scale-95 shrink-0 tabular-nums"
						title="点击复制房间号"
					>
						<Check v-if="copiedCode" class="w-3 h-3 text-emerald-500" />
						<Copy v-else class="w-2.5 h-2.5 opacity-60" />
						<span>{{ copiedCode ? "已复制" : `#${formattedRoomId}` }}</span>
					</button>
				</div>
			</div>

			<!-- Right: Live Collaboration Hub -->
			<div class="pointer-events-auto flex items-center gap-2">
				<!-- Live Avatar Stack -->
				<button
					type="button"
					@click="props.onOpenMemberList"
					class="group af-room-island flex items-center gap-2 h-10 px-2.5 sm:px-3 rounded-full cursor-pointer active:scale-95"
					title="查看在线协作成员"
				>
					<div v-if="visibleMembers.length > 0" class="flex items-center -space-x-2">
						<div
							v-for="(member, idx) in visibleMembers"
							:key="member[0] || idx"
							class="w-6 h-6 rounded-full bg-linear-to-br flex items-center justify-center text-[10px] font-black ring-2 ring-white shadow-xs transition-transform group-hover:-translate-y-0.5"
							:class="avatarPalette[idx % avatarPalette.length]"
							:title="member[1]"
						>
							{{ member[1] ? member[1].charAt(0).toUpperCase() : "?" }}
						</div>
						<div
							v-if="overflowCount > 0"
							class="w-6 h-6 rounded-full bg-slate-100 text-slate-600 text-[10px] font-extrabold flex items-center justify-center ring-2 ring-white tabular-nums"
						>
							+{{ overflowCount }}
						</div>
					</div>
					<div v-else class="relative flex items-center justify-center w-6 h-6 rounded-full bg-indigo-50 text-indigo-600">
						<Users class="w-3.5 h-3.5" />
					</div>
					<div class="flex items-center gap-1.5 pr-0.5">
						<span class="relative flex h-2 w-2">
							<span class="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
							<span class="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
						</span>
						<span class="text-xs font-bold text-slate-700 group-hover:text-indigo-600 transition-colors tabular-nums">
							{{ props.onlineCount }}
							<span class="hidden md:inline font-semibold text-slate-500 group-hover:text-indigo-500">人协作中</span>
						</span>
					</div>
				</button>

				<!-- Direct Invite Capsule -->
				<button
					v-if="props.canShare"
					type="button"
					@click="props.onCopyLink"
					class="af-room-primary-btn h-10 px-3.5 sm:px-4 rounded-full flex items-center gap-1.5 text-xs sm:text-[13px] font-bold cursor-pointer shrink-0"
				>
					<Check v-if="props.hasCopied" class="w-3.5 h-3.5" />
					<UserPlus v-else class="w-3.5 h-3.5" />
					<span class="hidden sm:inline">邀请协作</span>
					<span class="sm:hidden">邀请</span>
				</button>

				<!-- Compact More Menu Trigger -->
				<div class="relative z-20">
					<button
						type="button"
						@click="props.onToggleMore"
						aria-label="更多房间菜单"
						class="af-room-island w-10 h-10 rounded-full flex items-center justify-center text-slate-600 hover:text-indigo-600 cursor-pointer active:scale-95"
						:class="{ 'ring-4 ring-indigo-500/12 border-indigo-300 text-indigo-600 bg-white': props.moreOpen }"
					>
						<MoreHorizontal class="w-4 h-4" />
					</button>

					<transition
						enter-active-class="transition duration-200 ease-out"
						enter-from-class="opacity-0 scale-95 translate-y-2"
						enter-to-class="opacity-100 scale-100 translate-y-0"
						leave-active-class="transition duration-150 ease-in"
						leave-from-class="opacity-100 scale-100 translate-y-0"
						leave-to-class="opacity-0 scale-95 translate-y-2"
					>
						<div
							v-if="props.moreOpen"
							class="af-room-popover af-room-ribbon-bar absolute top-full right-0 mt-2.5 w-60 rounded-2xl origin-top-right p-1.5 pt-2 flex flex-col gap-1 z-50"
						>
							<button
								v-if="props.canManageRoom"
								type="button"
								@click="props.onOpenRoomSettings"
								class="flex items-center gap-3 w-full p-2.5 rounded-xl hover:bg-purple-50/75 group text-left transition-colors cursor-pointer"
							>
								<div class="w-8 h-8 rounded-xl bg-purple-50 text-purple-600 border border-purple-100 flex items-center justify-center group-hover:bg-purple-100 transition-colors shrink-0">
									<Settings class="w-4 h-4" />
								</div>
								<div class="flex-1 min-w-0">
									<div class="text-sm font-bold text-slate-800">房间设置</div>
									<div class="text-[11px] text-slate-400">权限、密码与成员管理</div>
								</div>
							</button>

							<button
								type="button"
								@click="props.onOpenMemberList"
								class="flex items-center gap-3 w-full p-2.5 rounded-xl hover:bg-emerald-50/75 group text-left transition-colors cursor-pointer"
							>
								<div class="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-600 border border-emerald-100 flex items-center justify-center group-hover:bg-emerald-100 transition-colors shrink-0">
									<Users class="w-4 h-4" />
								</div>
								<div class="flex-1 min-w-0">
									<div class="text-sm font-bold text-slate-800">在线小队</div>
									<div class="text-[11px] text-slate-400 tabular-nums">{{ props.onlineCount }} 人正在画布中</div>
								</div>
							</button>

							<!-- Plugin-Contributed Header Menu Items (placement: "header-menu") -->
							<button
								v-for="item in props.headerPluginItems || []"
								:key="item.pluginId + ':' + item.id"
								:data-apg-toolbar-item="item.pluginId + ':' + item.id"
								:data-apg-command="item.kind === 'command' && item.command ? item.pluginId + ':' + item.command : undefined"
								type="button"
								@click="props.onRunHeaderPlugin?.(item)"
								class="flex items-center gap-3 w-full p-2.5 rounded-xl hover:bg-sky-50/75 group text-left transition-colors cursor-pointer"
							>
								<div class="w-8 h-8 rounded-xl bg-sky-50 text-sky-600 border border-sky-100 flex items-center justify-center group-hover:bg-sky-100 transition-colors shrink-0">
									<component v-if="resolveHeaderPluginIcon(item.icon)" :is="resolveHeaderPluginIcon(item.icon)" class="w-4 h-4" />
									<span v-else class="text-sm leading-none">{{ item.icon || '✨' }}</span>
								</div>
								<div class="flex-1 min-w-0">
									<div class="text-sm font-bold text-slate-800 truncate">{{ item.label }}</div>
									<div class="text-[11px] text-slate-400 truncate">{{ item.description || item.pluginName }}</div>
								</div>
							</button>

							<button
								v-if="props.onOpenPlugins && (props.pluginCount ?? 0) > 0"
								type="button"
								data-testid="header-open-plugins"
								@click="props.onOpenPlugins"
								class="flex items-center gap-3 w-full p-2.5 rounded-xl hover:bg-pink-50/75 group text-left transition-colors cursor-pointer"
							>
								<div class="w-8 h-8 rounded-xl bg-gradient-to-br from-indigo-500/15 to-pink-500/15 text-pink-600 border border-pink-100 flex items-center justify-center group-hover:from-indigo-500/20 group-hover:to-pink-500/20 transition-colors shrink-0">
									<Sparkles class="w-4 h-4" />
								</div>
								<div class="flex-1 min-w-0">
									<div class="text-sm font-bold text-slate-800">插件百宝箱</div>
									<div class="text-[11px] text-slate-400 tabular-nums">开关管理与扩展 · {{ props.pluginCount }} 个已装载</div>
								</div>
							</button>

							<button
								v-if="props.onOpenTimelapse"
								type="button"
								@click="props.onOpenTimelapse"
								class="flex items-center gap-3 w-full p-2.5 rounded-xl hover:bg-indigo-50/75 group text-left transition-colors cursor-pointer"
							>
								<div class="w-8 h-8 rounded-xl bg-indigo-50 text-indigo-600 border border-indigo-100 flex items-center justify-center group-hover:bg-indigo-100 transition-colors shrink-0">
									<Film class="w-4 h-4" />
								</div>
								<div class="flex-1 min-w-0">
									<div class="text-sm font-bold text-slate-800">延时摄影回放</div>
									<div class="text-[11px] text-slate-400">重放本页从零创作过程</div>
								</div>
							</button>

							<button
								type="button"
								@click="props.onToggleShortcuts"
								class="flex items-center gap-3 w-full p-2.5 rounded-xl hover:bg-amber-50/75 group text-left transition-colors cursor-pointer"
							>
								<div class="w-8 h-8 rounded-xl bg-amber-50 text-amber-600 border border-amber-100 flex items-center justify-center group-hover:bg-amber-100 transition-colors shrink-0">
									<Keyboard class="w-4 h-4" />
								</div>
								<div class="flex-1 min-w-0">
									<div class="text-sm font-bold text-slate-800">快捷键桌垫</div>
									<div class="text-[11px] text-slate-400">查看并测试实体键帽</div>
								</div>
							</button>
						</div>
					</transition>
				</div>
			</div>
		</div>
	</transition>
</template>
