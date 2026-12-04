<script setup lang="ts">
	import { Plus, ChevronLeft, ChevronRight, Layers } from "lucide-vue-next";

	const props = defineProps<{
		currentPageId: number;
		totalPages: number;
		showPageOverview: boolean;
		canEdit: boolean;
		prevPage: () => void;
		nextPage: () => void;
		openOverview: () => void;
	}>();
</script>

<template>
	<div
		class="af-room-island fixed bottom-3 hmd:bottom-4 right-3 hmd:right-4 z-50 flex items-center gap-0.5 hmd:gap-1 p-1 hmd:p-1.5 rounded-2xl touch-none select-none"
	>
		<button
			type="button"
			@click="props.prevPage"
			:disabled="props.currentPageId === 0"
			class="p-1.5 hmd:p-2 rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-700 active:scale-95 transition-all cursor-pointer disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-slate-500"
			title="上一页"
		>
			<ChevronLeft class="w-4 h-4 hmd:w-5 hmd:h-5" />
		</button>

		<button
			type="button"
			@click="props.openOverview"
			class="px-2.5 hmd:px-3 font-mono text-xs hmd:text-sm font-bold flex items-center justify-center min-w-12 gap-1.5 rounded-xl py-1.5 transition-all relative cursor-pointer tabular-nums active:scale-95"
			:class="
				props.showPageOverview
					? 'af-room-tool-active'
					: 'text-slate-700 hover:bg-indigo-50/70 hover:text-indigo-600'
			"
			title="页面概览"
		>
			<Layers class="w-3.5 h-3.5 text-indigo-500 shrink-0" />
			<span>{{ props.currentPageId + 1 }}</span>
			<span class="text-slate-300 text-[10px] hmd:text-xs">/</span>
			<span class="text-slate-400">{{ props.totalPages }}</span>
		</button>

		<button
			type="button"
			@click="props.nextPage"
			:disabled="!props.canEdit && props.currentPageId === props.totalPages - 1"
			class="p-1.5 hmd:p-2 rounded-xl transition-all relative group cursor-pointer active:scale-95 disabled:cursor-not-allowed disabled:opacity-30"
			:class="
				props.currentPageId === props.totalPages - 1
					? 'af-room-tool-active hover:brightness-95'
					: 'text-slate-500 hover:bg-slate-100 hover:text-slate-700'
			"
			:title="props.currentPageId === props.totalPages - 1 ? '新建页面' : '下一页'"
		>
			<Plus
				v-if="props.currentPageId === props.totalPages - 1"
				class="w-4 h-4 hmd:w-5 hmd:h-5 group-hover:scale-110 transition-transform"
			/>
			<ChevronRight v-else class="w-4 h-4 hmd:w-5 hmd:h-5" />
		</button>
	</div>
</template>
