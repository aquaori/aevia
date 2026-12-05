<script setup lang="ts">
	import { RotateCw, X } from "lucide-vue-next";

	const props = defineProps<{
		isReconnecting: boolean;
		reconnectCount: number;
		maxReconnect: number;
		reconnectFailed: boolean;
		reconnectFailureMessage?: string;
		onRetryReconnect: () => void;
		onBackHome: () => void;
	}>();
</script>

<template>
	<div
		v-if="props.isReconnecting"
		class="fixed inset-0 z-100 bg-slate-900/35 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4"
	>
		<div
			class="relative af-room-popover af-room-ribbon-bar rounded-3xl p-5 sm:p-8 max-h-full overflow-y-auto max-w-sm w-full flex flex-col items-center text-center"
		>
			<RotateCw
				class="w-8 h-8 sm:w-11 sm:h-11 text-indigo-600 animate-[spin_2s_linear_infinite] mb-2 sm:mb-4"
			/>
			<h3 class="text-lg sm:text-xl font-bold text-slate-900 mb-1 sm:mb-2">正在尝试重连...</h3>
			<p class="text-slate-500 mb-3 sm:mb-4 text-xs sm:text-base">与服务器的连接已断开</p>
			<div class="w-full bg-slate-100 rounded-full h-1.5 sm:h-2 mb-2 overflow-hidden items-start flex">
				<div
					class="h-1.5 sm:h-2 rounded-full transition-all duration-300"
					:style="{ width: (props.reconnectCount / props.maxReconnect) * 100 + '%', background: 'var(--af-ribbon-gradient)' }"
				></div>
			</div>
			<p class="text-xs sm:text-sm font-medium text-slate-400 tabular-nums">
				第 {{ props.reconnectCount }} / {{ props.maxReconnect }} 次尝试
			</p>
		</div>
	</div>

	<div
		v-if="props.reconnectFailed"
		class="fixed inset-0 z-100 bg-slate-900/45 backdrop-blur-md flex items-center justify-center p-2 sm:p-4"
	>
		<div
			class="relative af-room-popover af-room-ribbon-bar rounded-3xl p-5 sm:p-8 max-h-full overflow-y-auto max-w-sm w-full flex flex-col items-center text-center pointer-events-auto"
		>
			<div
				class="w-12 h-12 sm:w-16 sm:h-16 bg-rose-50 border border-rose-100 text-rose-500 rounded-2xl flex items-center justify-center mb-3 sm:mb-6"
			>
				<X class="w-6 h-6 sm:w-8 sm:h-8" />
			</div>
			<h3 class="text-lg sm:text-xl font-bold text-slate-900 mb-1 sm:mb-2">连接失败</h3>
			<p class="text-slate-500 mb-4 sm:mb-6 text-xs sm:text-base">
				{{ props.reconnectFailureMessage || "服务器连接超时，请返回首页或重新尝试连接。" }}
			</p>
			<div class="flex gap-2 sm:gap-3 w-full">
				<button
					@click="props.onBackHome"
					class="flex-1 py-2 sm:py-3 px-2 sm:px-4 text-sm sm:text-base bg-slate-100 text-slate-700 hover:bg-slate-200 font-bold rounded-xl transition-colors cursor-pointer"
				>
					返回首页
				</button>
				<button
					@click="props.onRetryReconnect"
					class="af-room-primary-btn flex-1 py-2 sm:py-3 px-2 sm:px-4 text-sm sm:text-base font-bold rounded-xl cursor-pointer"
				>
					重试连接
				</button>
			</div>
		</div>
	</div>
</template>
