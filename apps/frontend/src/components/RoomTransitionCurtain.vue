<!-- File role: minimal frosted hanging signboard curtain with parallel streaming canvas replay from the last clear command. -->
<script setup lang="ts">
	import { computed, nextTick, onUnmounted, ref, toRaw, watch } from "vue";
	import type { Command } from "@collaborative-whiteboard/shared";
	import { SceneEngine } from "../scene/sceneEngine";
	import { roomTransition, STAGE_MESSAGES, SYNC_WAIT_MESSAGES } from "../states/roomTransitionState";

	const replayCanvasRef = ref<HTMLCanvasElement | null>(null);
	const engine = new SceneEngine();

	let rafId: number | null = null;
	let replayTarget: Command[] = [];
	let replayCursor = 0;
	let replayStartedAt = 0;
	let replayStartedNotified = false;
	let lastRenderStep = -1;

	const visible = computed(() => roomTransition.isCurtainVisible.value);
	const focusing = computed(() => roomTransition.isFocusingOut.value);
	const subtitle = computed(() => {
		if (roomTransition.isWaitingForFinalSync.value) {
			return SYNC_WAIT_MESSAGES[roomTransition.stageStepIndex.value % SYNC_WAIT_MESSAGES.length];
		}
		return STAGE_MESSAGES[roomTransition.stageStepIndex.value % STAGE_MESSAGES.length];
	});

	const formattedRoomId = computed(() => {
		const raw = roomTransition.targetRoomId.value;
		if (raw.length === 6) return `#${raw.slice(0, 3)}·${raw.slice(3)}`;
		return raw ? `#${raw}` : "";
	});

	const roomBadgeText = computed(() => {
		const name = roomTransition.targetRoomName.value;
		const id = formattedRoomId.value;
		if (name && id) return `${name} · ${id}`;
		return name || id || "Aevia 协作画室";
	});

	const extractPostClearCommands = (commands: Command[], pageId: number): Command[] => {
		const pageList = commands
			.filter((cmd) => (cmd.pageId ?? 0) === pageId)
			.map((cmd) => ({ ...toRaw(cmd), points: cmd.points ? toRaw(cmd.points) : [] }));
		let lastClearIndex = -1;
		for (let i = pageList.length - 1; i >= 0; i -= 1) {
			if (pageList[i]?.type === "clear") {
				lastClearIndex = i;
				break;
			}
		}
		return lastClearIndex >= 0 ? pageList.slice(lastClearIndex + 1) : pageList;
	};

	const renderReplaySlice = (count: number) => {
		const canvas = replayCanvasRef.value;
		if (!canvas || count === lastRenderStep) return;
		lastRenderStep = count;
		const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
		const width = typeof window !== "undefined" ? window.innerWidth : 1280;
		const height = typeof window !== "undefined" ? window.innerHeight : 720;
		if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
			canvas.width = Math.round(width * dpr);
			canvas.height = Math.round(height * dpr);
		}
		const ctx = canvas.getContext("2d");
		if (!ctx) return;
		ctx.save();
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.clearRect(0, 0, width, height);
		const slice = replayTarget.slice(0, Math.max(0, Math.min(count, replayTarget.length)));
		engine.rebuildFromCommands(slice, roomTransition.replayPageId.value);
		engine.renderFull(ctx, width, height);
		ctx.restore();
	};

	const stopReplayLoop = () => {
		if (rafId !== null) {
			cancelAnimationFrame(rafId);
			rafId = null;
		}
	};

	const tickReplay = (now: number) => {
		if (!visible.value) {
			stopReplayLoop();
			return;
		}
		const total = replayTarget.length;
		if (total === 0) {
			rafId = null;
			return;
		}
		// Adaptive duration: slow enough to feel alive for small boards (~680ms), capped (~1050ms) for large boards.
		const targetDurationMs = total <= 12 ? 680 : total <= 60 ? 860 : 1020;
		const startFloor = total > 360 ? total - 120 : 0;
		if (replayCursor < startFloor) replayCursor = startFloor;

		const elapsed = Math.max(0, now - replayStartedAt);
		const progress = Math.min(1, elapsed / targetDurationMs);
		// Ease-out curve so the final strokes land gently before the blur lifts
		const eased = 1 - Math.pow(1 - progress, 2.2);
		const desired = Math.max(startFloor + 1, Math.round(startFloor + (total - startFloor) * eased));

		if (desired > replayCursor) {
			replayCursor = Math.min(total, desired);
			renderReplaySlice(replayCursor);
		}

		if (replayCursor >= total && progress >= 1) {
			rafId = null;
			roomTransition.notifyReplayCompleted();
			return;
		}
		rafId = requestAnimationFrame(tickReplay);
	};

	const syncStreamingReplay = () => {
		if (!visible.value || roomTransition.isReducedMotion.value) return;
		const nextSlice = extractPostClearCommands(roomTransition.replayCommands.value, roomTransition.replayPageId.value);
		if (nextSlice.length === 0) return;

		replayTarget = nextSlice;
		if (!replayStartedNotified) {
			replayStartedNotified = true;
			replayCursor = 0;
			lastRenderStep = -1;
			replayStartedAt = performance.now();
			roomTransition.notifyReplayStarted();
		}
		if (rafId === null && typeof requestAnimationFrame !== "undefined") {
			rafId = requestAnimationFrame(tickReplay);
		}
	};

	watch(visible, (isVisible) => {
		if (!isVisible) {
			stopReplayLoop();
			replayTarget = [];
			replayCursor = 0;
			lastRenderStep = -1;
			replayStartedNotified = false;
			return;
		}
		void nextTick(syncStreamingReplay);
	});

	watch(
		() => [roomTransition.replayCommands.value.length, roomTransition.replayPageId.value],
		() => {
			if (visible.value) syncStreamingReplay();
		}
	);

	onUnmounted(() => {
		stopReplayLoop();
	});
</script>

<template>
	<div
		v-if="visible"
		class="af-curtain-root"
		:class="{ 'is-focusing': focusing }"
		role="status"
		aria-live="polite"
		aria-busy="true"
	>
		<!-- Parallel Live Replay Canvas behind the frosted glass -->
		<canvas ref="replayCanvasRef" class="af-curtain-replay-canvas"></canvas>

		<!-- Frosted Blur Veil (dissolves cleanly from blur -> clear on reveal) -->
		<div class="af-curtain-backdrop" aria-hidden="true"></div>

		<!-- Minimal Hanging Signboard -->
		<div class="af-signboard-assembly">
			<div class="af-signboard-cords" aria-hidden="true">
				<span class="af-cord"></span>
				<span class="af-cord"></span>
			</div>

			<div class="af-signboard">
				<div class="af-signboard-ribbon" aria-hidden="true"></div>

				<div class="af-signboard-header">
					<span class="af-signboard-dot" aria-hidden="true"></span>
					<span class="af-signboard-badge">{{ roomBadgeText }}</span>
				</div>

				<div class="af-signboard-title">正在准备画布…</div>
				<p class="af-signboard-subtitle">{{ subtitle }}</p>
			</div>
		</div>
	</div>
</template>

<style scoped>
	.af-curtain-root {
		position: fixed;
		inset: 0;
		z-index: 65;
		display: flex;
		align-items: flex-start;
		justify-content: center;
		pointer-events: auto;
		overflow: hidden;
	}

	.af-curtain-root.is-focusing {
		pointer-events: none;
	}

	.af-curtain-replay-canvas {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		background-color: #f8fafc;
		background-image: radial-gradient(rgba(148, 163, 184, 0.34) 1.25px, transparent 1.25px);
		background-size: 24px 24px;
		transition: opacity 280ms ease;
	}

	.af-curtain-root.is-focusing .af-curtain-replay-canvas {
		opacity: 0;
	}

	.af-curtain-backdrop {
		position: absolute;
		inset: 0;
		background: rgba(248, 250, 252, 0.42);
		backdrop-filter: blur(8px) saturate(1.06);
		-webkit-backdrop-filter: blur(8px) saturate(1.06);
		transition:
			opacity 360ms cubic-bezier(0.22, 1, 0.36, 1),
			backdrop-filter 360ms cubic-bezier(0.22, 1, 0.36, 1),
			-webkit-backdrop-filter 360ms cubic-bezier(0.22, 1, 0.36, 1);
	}

	.af-curtain-root.is-focusing .af-curtain-backdrop {
		opacity: 0;
		backdrop-filter: blur(0px) saturate(1);
		-webkit-backdrop-filter: blur(0px) saturate(1);
	}

	.af-signboard-assembly {
		position: relative;
		z-index: 2;
		display: flex;
		flex-direction: column;
		align-items: center;
		margin-top: 0;
		transform-origin: top center;
		animation: af-signboard-drop 460ms cubic-bezier(0.22, 1, 0.36, 1) both;
		transition:
			transform 360ms cubic-bezier(0.4, 0, 0.2, 1),
			opacity 260ms ease;
	}

	.af-curtain-root.is-focusing .af-signboard-assembly {
		transform: translateY(-28px) scale(0.95);
		opacity: 0;
	}

	.af-signboard-cords {
		display: flex;
		justify-content: space-between;
		width: 170px;
		padding: 0 22px;
	}

	.af-cord {
		width: 1.5px;
		height: 36px;
		background: linear-gradient(180deg, rgba(148, 163, 184, 0.25), rgba(148, 163, 184, 0.72));
	}

	.af-signboard {
		position: relative;
		width: min(320px, calc(100vw - 32px));
		padding: 18px 22px 20px;
		border-radius: 22px;
		background: rgba(255, 255, 255, 0.9);
		border: 1px solid rgba(255, 255, 255, 0.96);
		box-shadow:
			0 20px 44px -18px rgba(15, 23, 42, 0.16),
			0 8px 18px -10px rgba(79, 70, 229, 0.14);
		backdrop-filter: blur(16px);
		-webkit-backdrop-filter: blur(16px);
		text-align: center;
		overflow: hidden;
	}

	.af-signboard-ribbon {
		position: absolute;
		top: 0;
		left: 0;
		right: 0;
		height: 3px;
		background: linear-gradient(90deg, #2563eb 0%, #7c3aed 40%, #ec4899 75%, #f59e0b 100%);
	}

	.af-signboard-header {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 3px 10px;
		border-radius: 999px;
		background: rgba(241, 245, 249, 0.9);
		border: 1px solid rgba(226, 232, 240, 0.9);
		margin-bottom: 10px;
	}

	.af-signboard-dot {
		width: 6px;
		height: 6px;
		border-radius: 999px;
		background: #6366f1;
		animation: af-dot-pulse 1.4s ease-in-out infinite;
	}

	.af-signboard-badge {
		font-size: 11px;
		font-weight: 700;
		color: #475569;
		max-width: 220px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.af-signboard-title {
		font-size: 16px;
		font-weight: 800;
		color: #0f172a;
		letter-spacing: -0.02em;
	}

	.af-signboard-subtitle {
		margin: 6px 0 0;
		font-size: 12px;
		font-weight: 600;
		color: #64748b;
	}

	@keyframes af-signboard-drop {
		from {
			opacity: 0;
			transform: translateY(-24px) scale(0.96);
		}
		to {
			opacity: 1;
			transform: translateY(0) scale(1);
		}
	}

	@keyframes af-dot-pulse {
		0%,
		100% {
			opacity: 0.45;
			transform: scale(0.9);
		}
		50% {
			opacity: 1;
			transform: scale(1.2);
		}
	}
</style>
