<!-- File role: cross-route frosted stagehand signboard curtain with playful multiplayer cursor construction crew and camera focus-pull reveal. -->
<script setup lang="ts">
	import { computed } from "vue";
	import "../entry.css";
	import aeviaIconUrl from "../assets/brand/aevia-icon.png";
	import { roomTransition, STAGE_MESSAGES } from "../states/roomTransitionState";

	const formatRoomCode = (code: string) => {
		if (!code || code.length !== 6) return code;
		return `${code.slice(0, 3)}·${code.slice(3)}`;
	};

	const roomBadgeText = computed(() => {
		const code = formatRoomCode(roomTransition.targetRoomId.value);
		const name = roomTransition.targetRoomName.value;
		if (name && code) return `${name} · #${code}`;
		if (name) return name;
		if (code) return `房间 #${code}`;
		return "Aevia 创作工坊";
	});

	const stageSubtitle = computed(
		() => STAGE_MESSAGES[roomTransition.stageStepIndex.value] ?? STAGE_MESSAGES[0],
	);
</script>

<template>
	<div
		v-if="roomTransition.isCurtainVisible.value"
		class="af-transition-curtain"
		:class="{ 'is-focusing': roomTransition.isFocusingOut.value }"
		role="status"
		aria-live="polite"
	>
		<!-- Live Stagehand Construction Crew (lightly defocused behind frosted tracing veil) -->
		<div class="af-backstage-workshop" aria-hidden="true">
			<!-- Studio Alignment Crop Marks -->
			<div class="af-egg-corners">
				<span class="af-egg-corner tl"></span>
				<span class="af-egg-corner tr"></span>
				<span class="af-egg-corner bl"></span>
				<span class="af-egg-corner br"></span>
			</div>

			<!-- 1. Fresh Paper Unroll Wave (vertical paper tube rolling smoothly across the canvas) -->
			<div class="af-egg-roller">
				<div class="af-paper-sheen"></div>
				<div class="af-paper-tube">
					<span class="af-tube-cap top"></span>
					<span class="af-tube-body"></span>
					<span class="af-tube-cap bottom"></span>
				</div>
			</div>

			<!-- 2. Crew Member 「小粉」: Pinning Miniature RoomHeader + Sweeping Aevia Ribbon -->
			<div class="af-egg-knock k2">
				<div class="af-mini-header-prop">
					<span class="af-mini-dot"></span>
					<span class="af-mini-bar long"></span>
					<span class="af-mini-bar short"></span>
					<span class="af-align-badge">✓ 挂好啦</span>
				</div>

				<svg class="af-ribbon-flourish" viewBox="0 0 280 96" fill="none">
					<defs>
						<linearGradient id="afStageFlourish" x1="10" y1="60" x2="270" y2="24" gradientUnits="userSpaceOnUse">
							<stop offset="0%" stop-color="#3B82F6" />
							<stop offset="40%" stop-color="#8B5CF6" />
							<stop offset="75%" stop-color="#EC4899" />
							<stop offset="100%" stop-color="#F59E0B" />
						</linearGradient>
					</defs>
					<path
						class="af-flourish-path"
						d="M14 68 C 66 12, 118 86, 178 36 C 212 8, 242 36, 266 22"
						stroke="url(#afStageFlourish)"
						stroke-width="7"
						stroke-linecap="round"
					/>
				</svg>

				<div class="af-egg-worker w-pink">
					<svg width="24" height="24" viewBox="0 0 20 20" fill="none">
						<path d="M3 2L17 9.5L10.2 11.4L7.8 18L3 2Z" fill="#EC4899" stroke="#FFFFFF" stroke-width="1.6" stroke-linejoin="round" />
					</svg>
					<span class="af-worker-tag pink">小粉 · 刷彩带</span>
				</div>
			</div>

			<!-- 3. Crew Member 「阿蓝」: Pushing Miniature RoomToolbar Into Bottom-Center Alignment -->
			<div class="af-egg-knock k1">
				<div class="af-mini-toolbar-prop">
					<span class="af-mt-tool active"></span>
					<span class="af-mt-tool"></span>
					<span class="af-mt-tool"></span>
					<span class="af-mt-sep"></span>
					<span class="af-mt-swatch c1"></span>
					<span class="af-mt-swatch c2"></span>
					<span class="af-mt-swatch c3"></span>
					<span class="af-align-spark s-left"></span>
					<span class="af-align-spark s-right"></span>
				</div>

				<div class="af-egg-worker w-indigo">
					<svg width="24" height="24" viewBox="0 0 20 20" fill="none">
						<path d="M3 2L17 9.5L10.2 11.4L7.8 18L3 2Z" fill="#4F46E5" stroke="#FFFFFF" stroke-width="1.6" stroke-linejoin="round" />
					</svg>
					<span class="af-worker-tag indigo">阿蓝 · 摆工具栏</span>
				</div>
			</div>

			<!-- 4. Crew Member 「阿黄」: Slapping Washi-Taped Sticky Notes & Stamping Sparkle Sticker -->
			<div class="af-crew-right">
				<div class="af-egg-sticky s1">
					<span class="af-egg-tape"></span>
					<span class="af-egg-note-title">画笔已削尖</span>
					<span class="af-egg-line l1"></span>
					<span class="af-egg-line l2"></span>
				</div>

				<div class="af-egg-sticky s2">
					<span class="af-egg-tape"></span>
					<span class="af-egg-note-title">灵感 +100%</span>
					<span class="af-egg-line l1"></span>
					<span class="af-egg-sticker-stamp">✨</span>
				</div>

				<div class="af-egg-worker w-amber">
					<svg width="24" height="24" viewBox="0 0 20 20" fill="none">
						<path d="M3 2L17 9.5L10.2 11.4L7.8 18L3 2Z" fill="#D97706" stroke="#FFFFFF" stroke-width="1.6" stroke-linejoin="round" />
					</svg>
					<span class="af-worker-tag amber">阿黄 · 贴便签</span>
				</div>
			</div>
		</div>

		<!-- Shallow Depth-of-Field Frosted Tracing Veil (3px bokeh -> 0px focus pull) -->
		<div class="af-curtain-glass" aria-hidden="true"></div>

		<!-- Style ①: Centered Suspended Frosted Studio Signboard (clear of top-center toasts) -->
		<div class="af-hanging-rig">
			<div class="af-hanging-cords" aria-hidden="true">
				<span class="af-cord left"></span>
				<span class="af-cord right"></span>
			</div>

			<div class="af-hanging-board">
				<div class="af-ribbon-lip" aria-hidden="true"></div>

				<div class="af-board-grommets" aria-hidden="true">
					<span class="af-grommet"></span>
					<span class="af-grommet"></span>
				</div>

				<div class="af-board-body">
					<div class="af-board-room-pill">
						<span class="af-live-dot" aria-hidden="true"></span>
						<span>{{ roomBadgeText }}</span>
					</div>

					<div class="af-board-emblem-wrap" aria-hidden="true">
						<span class="af-board-halo"></span>
						<div class="af-board-emblem">
							<img :src="aeviaIconUrl" alt="" />
						</div>
					</div>

					<h2 class="af-board-title">正在准备画布</h2>
					<p class="af-board-subtitle">{{ stageSubtitle }}</p>

					<div class="af-board-steps" aria-hidden="true">
						<span
							v-for="idx in 3"
							:key="idx"
							class="af-board-step-dot"
							:class="{ active: roomTransition.stageStepIndex.value >= idx - 1 }"
						></span>
					</div>

					<div class="af-board-shimmer" aria-hidden="true">
						<span></span>
					</div>
				</div>
			</div>
		</div>
	</div>
</template>
