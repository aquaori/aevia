<script setup lang="ts">
	import { ref } from "vue";
	import { LayoutGrid, X, Plus, LoaderCircle, Maximize2, Minimize2, MousePointer2, Layers } from "lucide-vue-next";
	import type { PageOverviewItem } from "../service/pageOverviewService";

	const props = defineProps<{
		visible: boolean;
		totalPages: number;
		currentPageId: number;
		pages: PageOverviewItem[];
		loading: boolean;
		error: string;
		onClose: () => void;
		goToPage: (index: number) => void;
		onAddPage: () => void;
		canEdit: boolean;
		onRetry: () => void;
	}>();

	const expandedWall = ref(false);
	const formatPageNum = (num: number | undefined, fallback: number) => {
		const n = typeof num === "number" ? num : fallback + 1;
		return String(n).padStart(2, "0");
	};
</script>

<template>
	<transition
		enter-active-class="transition duration-250 ease-out"
		enter-from-class="opacity-0"
		enter-to-class="opacity-100"
		leave-active-class="transition duration-200 ease-in"
		leave-from-class="opacity-100"
		leave-to-class="opacity-0"
	>
		<div
			v-if="props.visible"
			class="fixed inset-0 z-90 flex flex-col justify-end"
			:class="expandedWall ? 'af-room-paper p-5 sm:p-8' : 'bg-slate-900/18 backdrop-blur-[2px] p-3 sm:p-5'"
			@click.self="props.onClose"
		>
			<section
				class="relative af-room-popover af-room-ribbon-bar flex flex-col transition-all duration-300"
				:class="
					expandedWall
						? 'w-full h-full rounded-3xl p-5 sm:p-7'
						: 'w-full max-w-6xl mx-auto rounded-3xl p-4 sm:p-5 max-h-[56vh]'
				"
			>
				<!-- Top Bar -->
				<div class="flex items-center justify-between gap-3 mb-3.5 shrink-0">
					<div class="flex items-center gap-2.5 min-w-0">
						<div class="w-8 h-8 rounded-xl bg-indigo-50 border border-indigo-100 text-indigo-600 flex items-center justify-center shrink-0">
							<Layers class="w-4 h-4" />
						</div>
						<div class="min-w-0">
							<h3 class="text-base sm:text-lg font-extrabold text-slate-900 tracking-tight flex items-center gap-2">
								<span>画板胶片墙</span>
								<span class="px-2 py-0.5 rounded-full bg-indigo-50 border border-indigo-200/80 text-[11px] font-mono font-bold text-indigo-600 tabular-nums">
									{{ props.totalPages }} 页
								</span>
							</h3>
							<p class="text-[11px] sm:text-xs text-slate-400 truncate">
								点击任意画纸即刻切换，底部胶片模式可边看画布边切页
							</p>
						</div>
					</div>

					<button
						type="button"
						@click="props.onClose"
						aria-label="关闭页面总览"
						class="w-8 h-8 rounded-full bg-slate-100/80 hover:bg-slate-200/80 text-slate-500 hover:text-slate-700 flex items-center justify-center transition-colors cursor-pointer shrink-0"
					>
						<X class="w-4 h-4" />
					</button>
				</div>

				<!-- Loading State -->
				<div
					v-if="props.loading"
					class="flex-1 flex items-center justify-center py-10 text-slate-500 gap-2.5 text-sm"
				>
					<LoaderCircle class="w-5 h-5 animate-spin text-indigo-500" />
					<span>正在展开画纸总览…</span>
				</div>

				<!-- Error State -->
				<div
					v-else-if="props.error"
					class="flex-1 flex flex-col items-center justify-center py-10 gap-3 text-center"
				>
					<p class="text-slate-600 text-sm font-medium">{{ props.error }}</p>
					<button
						type="button"
						@click="props.onRetry"
						class="af-room-primary-btn px-4 py-2 rounded-xl text-xs font-bold cursor-pointer"
					>
						重新加载
					</button>
				</div>

				<!-- Storyboard Sheets (Filmstrip or Full Wall) -->
				<div
					v-else
					class="flex-1 min-h-0"
					:class="expandedWall ? 'overflow-y-auto scrollbar-hide py-2' : 'overflow-x-auto overflow-y-hidden scrollbar-hide py-2.5'"
				>
					<div
						:class="
							expandedWall
								? 'grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4 sm:gap-5 px-1'
								: 'flex items-stretch gap-3.5 sm:gap-4 px-1 pb-1'
						"
					>
						<button
							v-for="(page, idx) in props.pages"
							:key="page.pageId"
							type="button"
							@click="props.goToPage(page.pageId)"
							class="group relative aspect-video rounded-2xl border-2 text-left p-3.5 sm:p-4 transition-all cursor-pointer flex flex-col justify-between shrink-0"
							:class="[
								expandedWall ? 'w-full' : 'w-48 sm:w-56',
								props.currentPageId === page.pageId
									? 'border-indigo-400 bg-white shadow-[0_14px_30px_-10px_rgba(79,70,229,0.28)] ring-4 ring-indigo-500/12 -translate-y-1'
									: 'border-slate-200/90 bg-white/95 hover:border-indigo-300 hover:shadow-md hover:-translate-y-1',
							]"
							style="background-image: radial-gradient(circle, rgba(148, 163, 184, 0.28) 1px, transparent 1px); background-size: 12px 12px;"
						>
							<!-- Washi Tape Pin on Active Sheet -->
							<span
								v-if="props.currentPageId === page.pageId"
								aria-hidden="true"
								class="absolute -top-2 left-1/2 -translate-x-1/2 w-14 h-3.5 rounded-sm opacity-90 shadow-xs -rotate-1 pointer-events-none"
								style="background: linear-gradient(90deg, rgba(99, 102, 241, 0.85), rgba(168, 85, 247, 0.85), rgba(236, 72, 153, 0.82));"
							></span>

							<div class="flex items-start justify-between gap-2">
								<span
									class="px-2 py-0.5 rounded-full text-[10px] font-bold tracking-wide"
									:class="
										props.currentPageId === page.pageId
											? 'bg-indigo-600 text-white shadow-xs'
											: 'bg-slate-100/90 text-slate-500 group-hover:bg-indigo-50 group-hover:text-indigo-600'
									"
								>
									{{ props.currentPageId === page.pageId ? "当前画页" : `第 ${page.pageNumber ?? idx + 1} 页` }}
								</span>

								<!-- Collaborator Live Cursor Badge -->
								<span
									v-if="(page.collaboratorCount ?? 0) > 0"
									class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-pink-50 border border-pink-200/80 text-[10px] font-bold text-pink-600 tabular-nums"
								>
									<MousePointer2 class="w-2.5 h-2.5 fill-pink-500" />
									<span>{{ page.collaboratorCount }} 人</span>
								</span>
							</div>

							<div class="flex items-end justify-between">
								<div class="font-mono text-2xl sm:text-3xl font-black tracking-tighter leading-none text-slate-800/85 group-hover:text-indigo-600 transition-colors tabular-nums">
									{{ formatPageNum(page.pageNumber, idx) }}
								</div>
								<span class="text-[10px] font-semibold text-slate-400">
									{{ (page.collaboratorCount ?? 0) > 0 ? "协作活跃" : "点击切换" }}
								</span>
							</div>
						</button>

						<!-- Add New Sheet Card -->
						<button
							v-if="props.canEdit"
							type="button"
							@click="props.onAddPage"
							class="aspect-video rounded-2xl border-2 border-dashed border-slate-300 hover:border-indigo-400 bg-slate-50/70 hover:bg-indigo-50/40 transition-all flex flex-col items-center justify-center gap-1.5 group text-slate-400 hover:text-indigo-600 cursor-pointer shrink-0"
							:class="expandedWall ? 'w-full' : 'w-44 sm:w-48'"
						>
							<div class="w-9 h-9 rounded-full bg-white shadow-xs border border-slate-200 group-hover:border-indigo-200 flex items-center justify-center group-hover:scale-110 transition-transform">
								<Plus class="w-4 h-4" />
							</div>
							<span class="font-bold text-xs">新建画页</span>
						</button>
					</div>
				</div>

				<!-- Footer Controls: Mode Switcher -->
				<div class="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between gap-3 shrink-0">
					<div class="text-[11px] font-medium text-slate-400 flex items-center gap-1.5">
						<LayoutGrid class="w-3.5 h-3.5 text-indigo-400" />
						<span>当前第 {{ props.currentPageId + 1 }} / {{ props.totalPages }} 页</span>
					</div>
					<button
						type="button"
						@click="expandedWall = !expandedWall"
						class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100/90 hover:bg-indigo-50 border border-slate-200/70 hover:border-indigo-200 text-xs font-bold text-slate-600 hover:text-indigo-600 transition-colors cursor-pointer"
					>
						<Minimize2 v-if="expandedWall" class="w-3.5 h-3.5" />
						<Maximize2 v-else class="w-3.5 h-3.5" />
						<span>{{ expandedWall ? "收起为胶片栏" : "展开全景画板墙" }}</span>
					</button>
				</div>
			</section>
		</div>
	</transition>
</template>
