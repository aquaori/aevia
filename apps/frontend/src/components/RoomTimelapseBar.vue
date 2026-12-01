<!-- File role: frontend time-lapse replay theater for the current whiteboard page's operation log. -->
<script setup lang="ts">
	import { computed, nextTick, onMounted, onUnmounted, ref, toRaw, watch } from "vue";
	import { Play, Pause, RotateCcw, X, Film } from "lucide-vue-next";
	import type { Command } from "@collaborative-whiteboard/shared";
	import { SceneEngine } from "../scene/sceneEngine";

	const props = defineProps<{
		visible: boolean;
		commands: Command[];
		pageId: number;
		onClose: () => void;
	}>();

	const SPEEDS = [2, 4, 8, 16] as const;
	const replayCanvasRef = ref<HTMLCanvasElement | null>(null);
	const isPlaying = ref(false);
	const speed = ref<(typeof SPEEDS)[number]>(4);
	const currentStep = ref(0);

	const pageCommands = computed<Command[]>(() =>
		props.commands
			.filter((cmd) => (cmd.pageId ?? 0) === props.pageId)
			.map((cmd) => ({ ...toRaw(cmd), points: cmd.points ? toRaw(cmd.points) : [] }))
	);
	const totalSteps = computed(() => pageCommands.value.length);

	const engine = new SceneEngine();
	let rafId: number | null = null;
	let lastTickAt = 0;
	let stepAccumulator = 0;

	const renderStep = (step: number) => {
		const canvas = replayCanvasRef.value;
		if (!canvas) return;
		const dpr = window.devicePixelRatio || 1;
		const width = window.innerWidth;
		const height = window.innerHeight;
		if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
			canvas.width = Math.round(width * dpr);
			canvas.height = Math.round(height * dpr);
		}
		const ctx = canvas.getContext("2d");
		if (!ctx) return;
		ctx.save();
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.clearRect(0, 0, width, height);
		const slice = pageCommands.value.slice(0, Math.max(0, Math.min(step, totalSteps.value)));
		engine.rebuildFromCommands(slice, props.pageId);
		engine.renderFull(ctx, width, height);
		ctx.restore();
	};

	const stopLoop = () => {
		if (rafId !== null) {
			cancelAnimationFrame(rafId);
			rafId = null;
		}
	};

	const tick = (now: number) => {
		if (!isPlaying.value || !props.visible) {
			rafId = null;
			return;
		}
		if (!lastTickAt) lastTickAt = now;
		const dtSec = Math.min(0.1, (now - lastTickAt) / 1000);
		lastTickAt = now;
		const baseStepsPerSec = Math.max(2.5, totalSteps.value / 14);
		stepAccumulator += dtSec * baseStepsPerSec * (speed.value / 4);
		const advance = Math.floor(stepAccumulator);
		if (advance > 0) {
			stepAccumulator -= advance;
			const next = Math.min(totalSteps.value, currentStep.value + advance);
			if (next !== currentStep.value) {
				currentStep.value = next;
				renderStep(next);
			}
			if (next >= totalSteps.value) {
				isPlaying.value = false;
				rafId = null;
				return;
			}
		}
		rafId = requestAnimationFrame(tick);
	};

	const startPlaying = () => {
		if (totalSteps.value === 0) return;
		if (currentStep.value >= totalSteps.value) currentStep.value = 0;
		isPlaying.value = true;
		lastTickAt = 0;
		stepAccumulator = 0;
		stopLoop();
		rafId = requestAnimationFrame(tick);
	};

	const togglePlay = () => {
		if (isPlaying.value) {
			isPlaying.value = false;
			stopLoop();
		} else {
			startPlaying();
		}
	};

	const restart = () => {
		currentStep.value = 0;
		renderStep(0);
		startPlaying();
	};

	const onScrub = (event: Event) => {
		const next = Number((event.target as HTMLInputElement).value);
		if (Number.isNaN(next)) return;
		isPlaying.value = false;
		stopLoop();
		currentStep.value = next;
		renderStep(next);
	};

	const handleResize = () => {
		if (props.visible) renderStep(currentStep.value);
	};

	watch(
		() => props.visible,
		async (open) => {
			if (open) {
				currentStep.value = 0;
				await nextTick();
				renderStep(0);
				if (totalSteps.value > 0) startPlaying();
			} else {
				isPlaying.value = false;
				stopLoop();
			}
		},
		{ immediate: true }
	);

	onMounted(() => window.addEventListener("resize", handleResize));
	onUnmounted(() => {
		stopLoop();
		window.removeEventListener("resize", handleResize);
	});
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
		<div v-if="props.visible" class="fixed inset-0 z-70 af-room-paper flex flex-col">
			<canvas ref="replayCanvasRef" class="absolute inset-0 w-full h-full pointer-events-none"></canvas>

			<!-- Top Theater Badge -->
			<div class="relative z-10 flex items-center justify-between px-4 sm:px-6 pt-4 pointer-events-none">
				<div class="pointer-events-auto af-room-island af-room-ribbon-bar relative flex items-center gap-2.5 px-3.5 py-2 rounded-2xl">
					<div class="w-7 h-7 rounded-xl bg-indigo-50 border border-indigo-100 text-indigo-600 flex items-center justify-center">
						<Film class="w-4 h-4" />
					</div>
					<div>
						<div class="text-sm font-extrabold text-slate-900 leading-tight">创作过程延时回放</div>
						<div class="text-[11px] font-mono font-semibold text-slate-400 tabular-nums">
							第 {{ currentStep }} / {{ totalSteps }} 步操作
						</div>
					</div>
				</div>

				<button
					type="button"
					@click="props.onClose"
					aria-label="退出延时回放"
					class="pointer-events-auto af-room-island h-10 px-4 rounded-full flex items-center gap-1.5 text-xs font-bold text-slate-700 hover:text-indigo-600 cursor-pointer active:scale-95"
				>
					<X class="w-4 h-4" />
					<span>退出回放</span>
				</button>
			</div>

			<!-- Bottom Floating Playback Bar -->
			<div class="mt-auto relative z-10 pb-5 px-4 flex justify-center pointer-events-none">
				<div class="pointer-events-auto af-room-dock w-full max-w-2xl rounded-2xl px-4 py-3 flex items-center gap-3">
					<button
						type="button"
						@click="togglePlay"
						:disabled="totalSteps === 0"
						aria-label="播放或暂停"
						class="af-room-primary-btn w-9 h-9 rounded-xl flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-40"
					>
						<Pause v-if="isPlaying" class="w-4 h-4" />
						<Play v-else class="w-4 h-4 ml-0.5" />
					</button>

					<button
						type="button"
						@click="restart"
						:disabled="totalSteps === 0"
						title="从头重放"
						class="w-9 h-9 rounded-xl bg-slate-100/90 hover:bg-indigo-50 text-slate-600 hover:text-indigo-600 flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-40"
					>
						<RotateCcw class="w-4 h-4" />
					</button>

					<div class="flex-1 flex items-center gap-2.5 min-w-0">
						<input
							type="range"
							min="0"
							:max="Math.max(1, totalSteps)"
							:value="currentStep"
							@input="onScrub"
							:disabled="totalSteps === 0"
							aria-label="回放进度"
							class="af-room-range flex-1 h-1.5 bg-slate-200 rounded-lg appearance-none cursor-pointer"
						/>
						<span class="text-xs font-mono font-bold text-slate-500 tabular-nums shrink-0 min-w-14 text-right">
							{{ totalSteps ? Math.round((currentStep / totalSteps) * 100) : 0 }}%
						</span>
					</div>

					<div class="flex items-center bg-slate-100/90 rounded-xl p-0.5 shrink-0">
						<button
							v-for="s in SPEEDS"
							:key="s"
							type="button"
							@click="speed = s"
							class="px-2 py-1 rounded-lg text-[11px] font-mono font-bold transition-all cursor-pointer"
							:class="speed === s ? 'bg-white text-indigo-600 shadow-xs' : 'text-slate-500 hover:text-slate-700'"
						>
							{{ s }}x
						</button>
					</div>
				</div>
			</div>
		</div>
	</transition>
</template>
