<script setup lang="ts">
	import { Users, X } from "lucide-vue-next";

	const props = defineProps<{
		visible: boolean;
		onlineCount: number;
		memberList: [string, string][];
		currentUserId: string;
		isOwner: boolean;
		onGuestAction: (userId: string, action: string) => void;
		onClose: () => void;
	}>();

	const avatarTones = [
		"from-indigo-500 to-violet-500 text-white shadow-indigo-200/70",
		"from-pink-500 to-rose-500 text-white shadow-pink-200/70",
		"from-amber-400 to-orange-500 text-white shadow-amber-200/70",
		"from-emerald-400 to-teal-500 text-white shadow-emerald-200/70",
		"from-sky-400 to-blue-500 text-white shadow-sky-200/70",
	];
</script>

<template>
	<transition
		enter-active-class="transition duration-250 ease-out"
		enter-from-class="opacity-0 translate-y-2 scale-95"
		enter-to-class="opacity-100 translate-y-0 scale-100"
		leave-active-class="transition duration-180 ease-in"
		leave-from-class="opacity-100 translate-y-0 scale-100"
		leave-to-class="opacity-0 translate-y-2 scale-95"
	>
		<div
			v-if="props.visible"
			class="af-room-popover af-room-ribbon-bar fixed top-18 right-3.5 sm:right-5 w-72 sm:w-80 max-h-[68vh] rounded-3xl z-80 flex flex-col pointer-events-auto"
		>
			<div class="flex items-center justify-between px-4 py-3.5 border-b border-slate-100 shrink-0">
				<div class="flex items-center gap-2.5">
					<div class="w-7 h-7 rounded-xl bg-emerald-50 border border-emerald-100 text-emerald-600 flex items-center justify-center">
						<Users class="w-4 h-4" />
					</div>
					<div>
						<h3 class="text-sm font-extrabold text-slate-900 leading-tight flex items-center gap-2">
							在线协作成员
							<span class="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200/80 text-emerald-700 text-[10px] font-bold tabular-nums">
								{{ props.onlineCount }}
							</span>
						</h3>
						<p class="text-[11px] text-slate-400 mt-0.5">实时同步画布光标与笔迹</p>
					</div>
				</div>
				<button
					type="button"
					@click="props.onClose"
					aria-label="关闭成员列表"
					class="w-7 h-7 rounded-full hover:bg-slate-100 text-slate-400 hover:text-slate-600 flex items-center justify-center transition-colors cursor-pointer"
				>
					<X class="w-4 h-4" />
				</button>
			</div>

			<div class="flex-1 overflow-y-auto p-3 space-y-2 min-h-0 scrollbar-hide">
				<div
					v-if="props.memberList.length === 0"
					class="flex flex-col items-center justify-center py-8 text-slate-400 gap-2"
				>
					<div class="w-5 h-5 border-2 border-indigo-200 border-t-indigo-500 rounded-full animate-spin"></div>
					<span class="text-xs font-medium">正在同步在线小队…</span>
				</div>

				<div
					v-for="(member, index) in props.memberList"
					v-else
					:key="member[0] || index"
					class="p-2.5 rounded-2xl bg-slate-50/75 hover:bg-white border border-slate-200/50 hover:border-indigo-200/70 hover:shadow-xs transition-all group"
				>
					<div class="flex items-center gap-2.5">
						<div
							class="relative w-9 h-9 shrink-0 rounded-full bg-linear-to-br flex items-center justify-center font-black text-xs shadow-sm group-hover:scale-105 transition-transform"
							:class="avatarTones[index % avatarTones.length]"
						>
							{{ member[1] ? member[1].charAt(0).toUpperCase() : "?" }}
							<span class="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 bg-emerald-500 border-2 border-white rounded-full"></span>
						</div>
						<div class="flex-1 min-w-0">
							<div class="font-bold text-slate-800 text-[13px] truncate flex items-center gap-1.5">
								<span class="truncate">{{ member[1] }}</span>
								<span
									v-if="member[0] === props.currentUserId"
									class="px-1.5 py-px rounded-md shrink-0 text-[10px] bg-emerald-50 text-emerald-700 font-bold border border-emerald-200/80"
								>
									我
								</span>
							</div>
							<div class="text-[11px] text-slate-400 mt-0.5 flex items-center gap-1">
								<span class="w-1.5 h-1.5 rounded-full bg-emerald-400 inline-block"></span>
								<span>正在画布中</span>
							</div>
						</div>
					</div>

					<div
						v-if="props.isOwner && member[0].length === 32 && member[0] !== props.currentUserId"
						class="mt-2.5 pt-2 border-t border-slate-200/60 flex items-center gap-1.5"
					>
						<button
							type="button"
							class="flex-1 py-1 rounded-lg bg-white hover:bg-indigo-50 border border-slate-200/80 hover:border-indigo-200 text-[11px] font-semibold text-slate-600 hover:text-indigo-600 transition-colors cursor-pointer"
							@click="props.onGuestAction(member[0], 'viewer')"
						>
							只读
						</button>
						<button
							type="button"
							class="flex-1 py-1 rounded-lg bg-white hover:bg-indigo-50 border border-slate-200/80 hover:border-indigo-200 text-[11px] font-semibold text-slate-600 hover:text-indigo-600 transition-colors cursor-pointer"
							@click="props.onGuestAction(member[0], 'editor')"
						>
							编辑
						</button>
						<button
							type="button"
							class="flex-1 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200/80 text-[11px] font-semibold text-rose-600 transition-colors cursor-pointer"
							@click="props.onGuestAction(member[0], 'kick')"
						>
							踢出
						</button>
					</div>
				</div>
			</div>
		</div>
	</transition>
</template>
