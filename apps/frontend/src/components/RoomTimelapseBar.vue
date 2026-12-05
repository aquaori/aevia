<!-- File role: frontend time-lapse replay theater for the current whiteboard page's operation log with speed popover and video export. -->
<script setup lang="ts">
	import { computed, nextTick, onMounted, onUnmounted, ref, toRaw, watch } from "vue";
	import { Check, ChevronUp, Download, Film, Gauge, Loader2, Pause, Play, RotateCcw, X } from "lucide-vue-next";
	import { toast } from "vue-sonner";
	import type { Command } from "@collaborative-whiteboard/shared";
	import { SceneEngine } from "../scene/sceneEngine";

	const props = defineProps<{
		visible: boolean;
		commands: Command[];
		pageId: number;
		onClose: () => void;
	}>();

	const SPEEDS = [0.5, 1, 2, 4, 8, 16] as const;
	const replayCanvasRef = ref<HTMLCanvasElement | null>(null);
	const speedMenuRef = ref<HTMLElement | null>(null);
	const isPlaying = ref(false);
	const speed = ref<(typeof SPEEDS)[number]>(4);
	const speedMenuOpen = ref(false);
	const currentStep = ref(0);
	const isExportingVideo = ref(false);
	const exportProgressPct = ref(0);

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
	let activeRecorder: MediaRecorder | null = null;
	let exportAborted = false;

	const paintPaperBackground = (ctx: CanvasRenderingContext2D, width: number, height: number) => {
		ctx.fillStyle = "#f8fafc";
		ctx.fillRect(0, 0, width, height);
		ctx.fillStyle = "rgba(148, 163, 184, 0.34)";
		const gap = 24;
		for (let y = 12; y < height; y += gap) {
			for (let x = 12; x < width; x += gap) {
				ctx.beginPath();
				ctx.arc(x, y, 1.1, 0, Math.PI * 2);
				ctx.fill();
			}
		}
	};

	const renderStep = (step: number, bakePaper = false) => {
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
		if (bakePaper) {
			paintPaperBackground(ctx, width, height);
		}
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
				renderStep(next, isExportingVideo.value);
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
		if (totalSteps.value === 0 || isExportingVideo.value) return;
		if (currentStep.value >= totalSteps.value) currentStep.value = 0;
		isPlaying.value = true;
		lastTickAt = 0;
		stepAccumulator = 0;
		stopLoop();
		rafId = requestAnimationFrame(tick);
	};

	const togglePlay = () => {
		if (isExportingVideo.value) return;
		if (isPlaying.value) {
			isPlaying.value = false;
			stopLoop();
		} else {
			startPlaying();
		}
	};

	const restart = () => {
		if (isExportingVideo.value) return;
		currentStep.value = 0;
		renderStep(0);
		startPlaying();
	};

	const onScrub = (event: Event) => {
		if (isExportingVideo.value) return;
		const next = Number((event.target as HTMLInputElement).value);
		if (Number.isNaN(next)) return;
		isPlaying.value = false;
		stopLoop();
		currentStep.value = next;
		renderStep(next);
	};

	const selectSpeed = (s: (typeof SPEEDS)[number]) => {
		speed.value = s;
		speedMenuOpen.value = false;
	};

	const exportTimelapseVideo = async () => {
		const canvas = replayCanvasRef.value;
		if (!canvas || totalSteps.value === 0 || isExportingVideo.value) return;
		if (typeof MediaRecorder === "undefined" || typeof canvas.captureStream !== "function") {
			toast.error("当前浏览器不支持画布视频录制导出");
			return;
		}
		const mimeCandidates = [
			"video/webm;codecs=vp9",
			"video/webm;codecs=vp8",
			"video/webm",
		];
		const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? "";

		isPlaying.value = false;
		stopLoop();
		speedMenuOpen.value = false;
		isExportingVideo.value = true;
		exportAborted = false;
		exportProgressPct.value = 0;

		try {
			renderStep(0, true);
			const stream = canvas.captureStream(60);
			const chunks: BlobPart[] = [];
			const recorder = new MediaRecorder(
				stream,
				mimeType ? { mimeType, videoBitsPerSecond: 6_000_000 } : { videoBitsPerSecond: 6_000_000 }
			);
			activeRecorder = recorder;
			recorder.ondataavailable = (ev) => {
				if (ev.data && ev.data.size > 0) chunks.push(ev.data);
			};

			const stopped = new Promise<void>((resolve) => {
				recorder.onstop = () => resolve();
			});

			recorder.start(120);

			// Drive recording smoothly at the user's chosen speed
			const total = totalSteps.value;
			const baseStepsPerSec = Math.max(3, total / 12);
			const stepsPerSec = Math.max(1, baseStepsPerSec * (speed.value / 4));
			let step = 0;
			let acc = 0;
			let prevTime = performance.now();

			await new Promise<void>((resolve) => {
				const pump = (now: number) => {
					if (exportAborted || !props.visible) {
						resolve();
						return;
					}
					const dt = Math.min(0.08, (now - prevTime) / 1000);
					prevTime = now;
					acc += dt * stepsPerSec;
					const adv = Math.floor(acc);
					if (adv > 0) {
						acc -= adv;
						step = Math.min(total, step + adv);
						currentStep.value = step;
						exportProgressPct.value = Math.round((step / total) * 100);
						renderStep(step, true);
					}
					if (step >= total) {
						// Hold final frame briefly so viewers can appreciate the finished board
						setTimeout(resolve, 550);
						return;
					}
					requestAnimationFrame(pump);
				};
				requestAnimationFrame(pump);
			});

			if (recorder.state !== "inactive") recorder.stop();
			await stopped;
			stream.getTracks().forEach((t) => t.stop());

			if (!exportAborted && chunks.length > 0) {
				const blob = new Blob(chunks, { type: mimeType || "video/webm" });
				const url = URL.createObjectURL(blob);
				const a = document.createElement("a");
				a.href = url;
				a.download = `aevia-timelapse-p${props.pageId + 1}-${speed.value}x.webm`;
				document.body.appendChild(a);
				a.click();
				document.body.removeChild(a);
				setTimeout(() => URL.revokeObjectURL(url), 1000);
				toast.success("延时回放视频已导出");
			}
		} catch {
			toast.error("视频导出失败，请重试");
		} finally {
			activeRecorder = null;
			isExportingVideo.value = false;
			exportProgressPct.value = 0;
		}
	};

	const handleResize = () => {
		if (props.visible && !isExportingVideo.value) renderStep(currentStep.value);
	};

	const onDocPointerDown = (e: PointerEvent) => {
		if (!speedMenuOpen.value) return;
		if (speedMenuRef.value && !speedMenuRef.value.contains(e.target as Node)) {
			speedMenuOpen.value = false;
		}
	};

	watch(
		() => props.visible,
		async (open) => {
			if (open) {
				currentStep.value = 0;
				speedMenuOpen.value = false;
				await nextTick();
				renderStep(0);
				if (totalSteps.value > 0) startPlaying();
			} else {
				exportAborted = true;
				if (activeRecorder && activeRecorder.state !== "inactive") {
					activeRecorder.stop();
				}
				isPlaying.value = false;
				speedMenuOpen.value = false;
				stopLoop();
			}
		},
		{ immediate: true }
	);

	onMounted(() => {
		window.addEventListener("resize", handleResize);
		document.addEventListener("pointerdown", onDocPointerDown, true);
	});
	onUnmounted(() => {
		exportAborted = true;
		stopLoop();
		window.removeEventListener("resize", handleResize);
		document.removeEventListener("pointerdown", onDocPointerDown, true);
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
				<div class="pointer-events-auto af-room-dock w-full max-w-2xl rounded-2xl px-4 py-3 flex items-center gap-2.5">
					<button
						type="button"
						@click="togglePlay"
						:disabled="totalSteps === 0 || isExportingVideo"
						aria-label="播放或暂停"
						class="af-room-primary-btn w-9 h-9 rounded-xl flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-40"
					>
						<Pause v-if="isPlaying" class="w-4 h-4" />
						<Play v-else class="w-4 h-4 ml-0.5" />
					</button>

					<button
						type="button"
						@click="restart"
						:disabled="totalSteps === 0 || isExportingVideo"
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
							:disabled="totalSteps === 0 || isExportingVideo"
							aria-label="回放进度"
							class="af-room-range flex-1 h-1.5 bg-slate-200 rounded-lg appearance-none cursor-pointer"
						/>
						<span class="text-xs font-mono font-bold text-slate-500 tabular-nums shrink-0 min-w-10 text-right">
							{{ totalSteps ? Math.round((currentStep / totalSteps) * 100) : 0 }}%
						</span>
					</div>

					<!-- Tier-2 Speed Popover Button -->
					<div ref="speedMenuRef" class="relative shrink-0">
						<button
							type="button"
							:disabled="isExportingVideo"
							@click="speedMenuOpen = !speedMenuOpen"
							aria-label="切换回放倍速"
							:aria-expanded="speedMenuOpen"
							class="h-9 px-3 rounded-xl border text-xs font-mono font-extrabold flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-40"
							:class="
								speedMenuOpen
									? 'bg-indigo-50 border-indigo-300 text-indigo-700'
									: 'bg-slate-100/90 border-slate-200/70 text-slate-700 hover:bg-white hover:border-indigo-200'
							"
						>
							<Gauge class="w-3.5 h-3.5 text-indigo-500" />
							<span>{{ speed }}x</span>
							<ChevronUp
								class="w-3 h-3 text-slate-400 transition-transform duration-150"
								:class="{ 'rotate-180 text-indigo-500': speedMenuOpen }"
							/>
						</button>

						<transition
							enter-active-class="transition duration-150 ease-out"
							enter-from-class="opacity-0 translate-y-1 scale-95"
							enter-to-class="opacity-100 translate-y-0 scale-100"
							leave-active-class="transition duration-100 ease-in"
							leave-from-class="opacity-100 translate-y-0 scale-100"
							leave-to-class="opacity-0 translate-y-1 scale-95"
						>
							<div
								v-if="speedMenuOpen"
								class="af-room-popover absolute bottom-[calc(100%+10px)] right-0 z-30 w-28 rounded-2xl p-1.5 shadow-xl flex flex-col gap-0.5"
							>
								<button
									v-for="s in SPEEDS"
									:key="s"
									type="button"
									@click="selectSpeed(s)"
									class="w-full rounded-xl px-2.5 py-1.5 font-mono text-xs font-bold flex items-center justify-between transition-colors cursor-pointer"
									:class="speed === s ? 'bg-indigo-50 text-indigo-700' : 'text-slate-600 hover:bg-slate-50'"
								>
									<span>{{ s }}x</span>
									<Check v-if="speed === s" class="w-3.5 h-3.5 text-indigo-600" />
								</button>
							</div>
						</transition>
					</div>

					<!-- Export Video Button -->
					<button
						type="button"
						:disabled="totalSteps === 0 || isExportingVideo"
						@click="exportTimelapseVideo"
						class="h-9 px-3.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 shrink-0 transition-all cursor-pointer disabled:opacity-60"
						:class="
							isExportingVideo
								? 'bg-indigo-600 border-indigo-600 text-white'
								: 'bg-white border-slate-200/90 text-slate-700 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700'
						"
					>
						<Loader2 v-if="isExportingVideo" class="w-3.5 h-3.5 animate-spin" />
						<Download v-else class="w-3.5 h-3.5" />
						<span class="tabular-nums">{{ isExportingVideo ? `录制 ${exportProgressPct}%` : "导出视频" }}</span>
					</button>
				</div>
			</div>
		</div>
	</transition>
</template>
