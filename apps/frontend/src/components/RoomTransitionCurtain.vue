<!-- File role: minimal frosted hanging signboard curtain with parallel streaming canvas replay from the last clear command. -->
<script setup lang="ts">
	import { computed, nextTick, onUnmounted, ref, toRaw, watch } from "vue";
	import { compareCommandOrder, type Command } from "@collaborative-whiteboard/shared";
	import { SceneEngine } from "../scene/sceneEngine";
	import { roomTransition, STAGE_MESSAGES, SYNC_WAIT_MESSAGES } from "../states/roomTransitionState";

	const replayCanvasRef = ref<HTMLCanvasElement | null>(null);
	const engine = new SceneEngine();

	let rafId: number | null = null;
	let replayTarget: Command[] = [];
	let replayCursor = 0;
	let appliedCount = 0;
	let appliedSignature = "";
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

	const extractVisiblePostClearCommands = (commands: Command[], pageId: number): Command[] => {
		const pageList = commands
			.filter((cmd) => (cmd.pageId ?? 0) === pageId && !cmd.isDeleted)
			.map((cmd) => ({ ...toRaw(cmd), points: cmd.points ? toRaw(cmd.points) : [] }))
			.sort(compareCommandOrder);

		// Pass 1: resolve history.toggle states FIRST so undone clears don't wipe out surviving strokes
		const historyGroupState = new Map<string, boolean>();
		for (const cmd of pageList) {
			const op = cmd.sceneOperation;
			if (op?.kind === "history.toggle") {
				historyGroupState.set(op.payload.targetHistoryGroupId, op.payload.enabled);
			}
		}

		const activeList = pageList.filter((cmd) => {
			const op = cmd.sceneOperation;
			if (!op) return true;
			if (op.kind === "history.toggle") return false;
			if (op.historyGroupId && historyGroupState.get(op.historyGroupId) === false) {
				return false;
			}
			return true;
		});

		let lastClearIndex = -1;
		for (let i = activeList.length - 1; i >= 0; i -= 1) {
			const cmd = activeList[i];
			if (cmd?.type === "clear" || cmd?.sceneOperation?.kind === "page.clear") {
				lastClearIndex = i;
				break;
			}
		}
		const activePostClear = lastClearIndex >= 0 ? activeList.slice(lastClearIndex + 1) : activeList;

		// Pass 2: collect globally deleted / whole-erased elements
		const globallyRemovedIds = new Set<string>();
		for (const cmd of activePostClear) {
			const op = cmd.sceneOperation;
			if (!op) continue;
			if (op.kind === "element.delete") {
				for (const id of op.payload.elementIds) globallyRemovedIds.add(id);
			} else if (op.kind === "element.erase") {
				for (const target of op.payload.targets) {
					if (target.eraseWhole) globallyRemovedIds.add(target.elementId);
				}
			}
		}

		// Pass 3: keep only commands contributing to surviving elements (plus partial erases on them)
		const visibleCommands: Command[] = [];
		for (const cmd of activePostClear) {
			const op = cmd.sceneOperation;
			if (!op) {
				if (!globallyRemovedIds.has(cmd.id)) visibleCommands.push(cmd);
				continue;
			}
			if (op.kind === "element.delete") continue;
			if (op.kind === "element.erase") {
				const partialTargets = op.payload.targets.filter(
					(t) => !t.eraseWhole && !globallyRemovedIds.has(t.elementId)
				);
				if (partialTargets.length === 0) continue;
				visibleCommands.push({
					...cmd,
					sceneOperation: {
						...op,
						payload: { targets: partialTargets },
					},
				});
				continue;
			}
			if (op.kind === "element.transform") {
				const survivingTargets = op.payload.targets.filter(
					(t) => !globallyRemovedIds.has(t.elementId)
				);
				if (survivingTargets.length === 0) continue;
				visibleCommands.push({
					...cmd,
					sceneOperation: {
						...op,
						payload: { targets: survivingTargets },
					},
				});
				continue;
			}
			if (globallyRemovedIds.has(op.elementId)) continue;
			visibleCommands.push(cmd);
		}
		return visibleCommands;
	};

	const renderReplaySlice = (count: number, finalize = false) => {
		const canvas = replayCanvasRef.value;
		if (!canvas || (count === lastRenderStep && !finalize)) return;
		lastRenderStep = count;
		const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
		const width = typeof window !== "undefined" ? window.innerWidth : 1280;
		const height = typeof window !== "undefined" ? window.innerHeight : 720;
		const targetW = Math.round(width * dpr);
		const targetH = Math.round(height * dpr);
		if (canvas.width !== targetW || canvas.height !== targetH) {
			canvas.width = targetW;
			canvas.height = targetH;
		}
		const ctx = canvas.getContext("2d");
		if (!ctx) return;

		const clamped = Math.max(0, Math.min(count, replayTarget.length));
		const nextSig = replayTarget[0]?.id ?? "";
		const canStepIncrementally =
			appliedCount <= clamped &&
			appliedSignature === nextSig &&
			replayTarget.slice(appliedCount, clamped).every((c) => Boolean(c.sceneOperation));

		if (canStepIncrementally) {
			if (appliedCount === 0) {
				engine.reset(roomTransition.replayPageId.value);
			}
			for (let i = appliedCount; i < clamped; i += 1) {
				const op = replayTarget[i]?.sceneOperation;
				if (op) engine.applyOperation(op);
			}
			appliedCount = clamped;
			appliedSignature = nextSig;
		} else {
			engine.rebuildFromCommands(replayTarget.slice(0, clamped), roomTransition.replayPageId.value);
			appliedCount = clamped;
			appliedSignature = nextSig;
		}

		if (finalize) {
			engine.finishAllOpenStrokes();
		}

		ctx.save();
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.clearRect(0, 0, width, height);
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
		// Smooth full-range replay across all surviving commands (never skip early history)
		const targetDurationMs = total <= 12 ? 720 : total <= 80 ? 920 : 1120;
		const elapsed = Math.max(0, now - replayStartedAt);
		const progress = Math.min(1, elapsed / targetDurationMs);
		// Gentle ease-out curve so strokes flow naturally from start to finish
		const eased = 1 - Math.pow(1 - progress, 1.85);
		const desired = Math.max(1, Math.round(total * eased));

		if (desired > replayCursor) {
			replayCursor = Math.min(total, desired);
			renderReplaySlice(replayCursor, replayCursor >= total && progress >= 1);
		}

		if (replayCursor >= total && progress >= 1) {
			renderReplaySlice(total, true);
			rafId = null;
			roomTransition.notifyReplayCompleted();
			return;
		}
		rafId = requestAnimationFrame(tickReplay);
	};

	const syncStreamingReplay = () => {
		if (!visible.value || roomTransition.isReducedMotion.value) return;
		const nextSlice = extractVisiblePostClearCommands(
			roomTransition.replayCommands.value,
			roomTransition.replayPageId.value
		);
		if (nextSlice.length === 0) return;

		replayTarget = nextSlice;
		if (!replayStartedNotified) {
			replayStartedNotified = true;
			replayCursor = 0;
			appliedCount = 0;
			appliedSignature = "";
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
			appliedCount = 0;
			appliedSignature = "";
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
		opacity: 1;
		transition: opacity 340ms cubic-bezier(0.22, 1, 0.36, 1);
	}

	.af-curtain-root.is-focusing {
		pointer-events: none;
		opacity: 0;
	}

	.af-curtain-replay-canvas {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		background-color: #f8fafc;
		background-image: radial-gradient(rgba(148, 163, 184, 0.34) 1.25px, transparent 1.25px);
		background-size: 24px 24px;
	}

	.af-curtain-backdrop {
		position: absolute;
		inset: 0;
		background: rgba(248, 250, 252, 0.42);
		backdrop-filter: blur(8px) saturate(1.06);
		-webkit-backdrop-filter: blur(8px) saturate(1.06);
		transition:
			backdrop-filter 340ms cubic-bezier(0.22, 1, 0.36, 1),
			-webkit-backdrop-filter 340ms cubic-bezier(0.22, 1, 0.36, 1);
	}

	.af-curtain-root.is-focusing .af-curtain-backdrop {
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
		transform-origin: 50% -48px;
		animation:
			af-signboard-drop-swing 860ms cubic-bezier(0.22, 1, 0.36, 1) forwards,
			af-signboard-sway 4.4s ease-in-out 860ms infinite;
		transition:
			transform 320ms cubic-bezier(0.4, 0, 0.2, 1),
			opacity 240ms ease;
	}

	.af-curtain-root.is-focusing .af-signboard-assembly {
		animation: none;
		transform: translateY(-34px) scale(0.95);
		opacity: 0;
	}

	.af-signboard-cords {
		display: flex;
		justify-content: space-between;
		width: 176px;
		padding: 0 22px;
		margin-top: -84px;
		pointer-events: none;
	}

	.af-cord {
		width: 1.75px;
		height: 122px;
		border-radius: 999px;
		background: linear-gradient(180deg, rgba(148, 163, 184, 0.35) 0%, rgba(100, 116, 139, 0.72) 100%);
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

	@keyframes af-signboard-drop-swing {
		0% {
			opacity: 0;
			transform: translateY(-130px) rotate(-3.2deg);
		}
		28% {
			opacity: 1;
			transform: translateY(10px) rotate(2.6deg);
		}
		52% {
			transform: translateY(-4px) rotate(-1.7deg);
		}
		74% {
			transform: translateY(2px) rotate(0.9deg);
		}
		90% {
			transform: translateY(-1px) rotate(-0.35deg);
		}
		100% {
			opacity: 1;
			transform: translateY(0) rotate(0deg);
		}
	}

	@keyframes af-signboard-sway {
		0%,
		100% {
			transform: translateY(0) rotate(-1.05deg);
		}
		50% {
			transform: translateY(1px) rotate(1.05deg);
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
