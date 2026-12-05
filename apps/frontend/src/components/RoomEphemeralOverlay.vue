<!-- File role: host-rendered ephemeral overlay for APG plugins (reaction spray brush, cursor chat, rainbow laser, clean spotlight, custom studio timer, dot voting, and option polls). -->
<script setup lang="ts">
	import { computed, nextTick, onMounted, onUnmounted, ref } from "vue";
	import { toast } from "vue-sonner";
	import {
		BarChart3,
		Check,
		CircleDot,
		Palette,
		Plus,
		Timer,
		Trash2,
		X,
	} from "lucide-vue-next";
	import type { ApgEphemeralPayload } from "../service/apgRuntime";

	type OverlayMode = "none" | "laser" | "spotlight" | "cursor-chat-place" | "cursor-chat-input" | "dot-vote" | "reaction-brush";

	interface BurstParticle {
		x: number;
		y: number;
		vx: number;
		vy: number;
		rot: number;
		vrot: number;
		emoji: string;
		bornAt: number;
		ttl: number;
		size: number;
	}

	interface LaserPoint {
		x: number;
		y: number;
		time: number;
	}

	interface ChatBubble {
		id: string;
		userId: string;
		userName: string;
		text: string;
		x: number;
		y: number;
		pageId: number;
	}

	interface StudioTimerState {
		label: string;
		endsAt: number;
		durationMs: number;
		celebrated: boolean;
		initiatorId: string;
		initiatorName: string;
	}

	interface DotVoteSession {
		active: boolean;
		topic: string;
		maxVotes: number;
		initiatorId: string;
		initiatorName: string;
	}

	interface VoteDot {
		id: string;
		userId: string;
		userName: string;
		color: string;
		x: number;
		y: number;
		pageId: number;
	}

	interface PollSession {
		id: string;
		topic: string;
		options: string[];
		colors: string[];
		votes: Record<string, number>; // userId -> optionIndex
		initiatorId: string;
		initiatorName: string;
	}

	interface PollSetupOption {
		label: string;
		color: string;
	}

	const VOTE_COLORS = ["#6366f1", "#ec4899", "#f59e0b", "#10b981", "#3b82f6", "#a855f7"] as const;
	const POLL_COLOR_SWATCHES = [
		"#6366f1", // indigo
		"#ec4899", // pink
		"#f59e0b", // amber
		"#10b981", // emerald
		"#0ea5e9", // sky
		"#8b5cf6", // violet
		"#ef4444", // rose-red
		"#14b8a6", // teal
	] as const;

	const hexToRgba = (hex: string, alpha: number) => {
		const clean = hex.replace("#", "");
		const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean;
		const num = Number.parseInt(full, 16);
		if (!Number.isFinite(num)) return `rgba(99, 102, 241, ${alpha})`;
		const r = (num >> 16) & 255;
		const g = (num >> 8) & 255;
		const b = num & 255;
		return `rgba(${r}, ${g}, ${b}, ${alpha})`;
	};

	const pickVoteColor = (uid: string) => {
		let hash = 0;
		for (let i = 0; i < uid.length; i += 1) hash = (hash * 31 + uid.charCodeAt(i)) | 0;
		return VOTE_COLORS[Math.abs(hash) % VOTE_COLORS.length]!;
	};

	const props = defineProps<{
		userId: string;
		userName: string;
		isOwner?: boolean;
		pageId: number;
		cursorX: number;
		cursorY: number;
		onBroadcast: (data: Record<string, unknown>) => void;
		onDotVoteStateChange?: (state: { active: boolean; brushing: boolean; remaining: number; topic: string }) => void;
		onOverlayToolChange?: (state: { mode: "none" | "laser" | "spotlight" | "reaction-brush"; emoji?: string }) => void;
		onDismissMenus?: () => boolean;
	}>();

	const canvasRef = ref<HTMLCanvasElement | null>(null);
	const chatInputRef = ref<HTMLInputElement | null>(null);
	const activeMode = ref<OverlayMode>("none");
	const reactionBrushEmoji = ref("🎉");
	const chatDraft = ref("");
	const pinnedChatPos = ref<{ x: number; y: number } | null>(null);
	const chatBubbles = ref<ChatBubble[]>([]);
	const dismissedCommentIds = ref<Set<string>>(new Set());

	const visibleChatBubbles = computed(() =>
		chatBubbles.value.filter((b) => b.pageId === props.pageId && !dismissedCommentIds.value.has(b.id))
	);

	// Timer state + setup modal
	const studioTimer = ref<StudioTimerState | null>(null);
	const timerNowMs = ref(Date.now());
	const showTimerSetup = ref(false);
	const timerSetupTopic = ref("快闪头脑风暴");
	const timerSetupMinutes = ref(3);
	const timerSetupSeconds = ref(0);
	let timerInterval: ReturnType<typeof setInterval> | null = null;
	let timerAutoDismissTimeout: ReturnType<typeof setTimeout> | null = null;

	// Dot voting state + setup modal
	const dotVoteSession = ref<DotVoteSession>({ active: false, topic: "圆点投票", maxVotes: 3, initiatorId: "", initiatorName: "" });
	const voteDots = ref<VoteDot[]>([]);
	const showDotVoteSetup = ref(false);
	const dotVoteSetupTopic = ref("选出最赞的创意方案");
	const dotVoteSetupMax = ref(3);

	// Option Poll state + setup modal
	const pollSession = ref<PollSession | null>(null);
	const pollBarsRevealed = ref(false);
	const showPollSetup = ref(false);
	const activeColorPickerIdx = ref<number | null>(null);
	const pollSetupTopic = ref("大家更倾向哪个方案？");
	const pollSetupOptions = ref<PollSetupOption[]>([
		{ label: "方案 A", color: POLL_COLOR_SWATCHES[0] },
		{ label: "方案 B", color: POLL_COLOR_SWATCHES[1] },
		{ label: "方案 C", color: POLL_COLOR_SWATCHES[3] },
	]);

	const canStopTimer = computed(() =>
		!studioTimer.value?.initiatorId || studioTimer.value.initiatorId === props.userId || !!props.isOwner
	);
	const canStopDotVote = computed(() =>
		!dotVoteSession.value.initiatorId || dotVoteSession.value.initiatorId === props.userId || !!props.isOwner
	);
	const canStopPoll = computed(() =>
		!pollSession.value?.initiatorId || pollSession.value.initiatorId === props.userId || !!props.isOwner
	);

	const particles: BurstParticle[] = [];
	const laserStrokes = new Map<string, LaserPoint[]>();
	let remoteSpotlight: { userId: string; userName: string; x: number; y: number; expiresAt: number } | null = null;
	let localSpotlightPos: { x: number; y: number } | null = null;
	// Smooth iris-in / iris-out spotlight animation state
	let spotlightIris = {
		active: false,
		closing: false,
		x: 0.5,
		y: 0.5,
		startedAt: 0,
		fromProgress: 0,
		currentProgress: 0,
	};
	let localLaserDrawing = false;
	let localLaserStrokeId = "";
	let localSprayDown = false;
	let localSprayPos: { x: number; y: number } = { x: 0.5, y: 0.5 };
	let sprayTimer: ReturnType<typeof setInterval> | null = null;
	let lastBroadcastAt = 0;
	let rafId: number | null = null;

	const visibleVoteDots = computed(() => voteDots.value.filter((d) => d.pageId === props.pageId));
	const myVoteCount = computed(() => visibleVoteDots.value.filter((d) => d.userId === props.userId).length);
	const remainingVotes = computed(() => Math.max(0, dotVoteSession.value.maxVotes - myVoteCount.value));

	const notifyOverlayTool = () => {
		if (activeMode.value === "laser" || activeMode.value === "spotlight") {
			props.onOverlayToolChange?.({ mode: activeMode.value });
		} else if (activeMode.value === "reaction-brush") {
			props.onOverlayToolChange?.({ mode: "reaction-brush", emoji: reactionBrushEmoji.value });
		} else {
			props.onOverlayToolChange?.({ mode: "none" });
		}
	};

	const notifyDotVoteState = () => {
		props.onDotVoteStateChange?.({
			active: dotVoteSession.value.active,
			brushing: activeMode.value === "dot-vote",
			remaining: remainingVotes.value,
			topic: dotVoteSession.value.topic,
		});
		notifyOverlayTool();
	};

	const isInteractiveCanvasMode = computed(() =>
		activeMode.value === "laser" ||
		activeMode.value === "spotlight" ||
		activeMode.value === "dot-vote" ||
		activeMode.value === "reaction-brush" ||
		activeMode.value === "cursor-chat-place"
	);

	const chatInputStyle = computed(() => {
		const maxW = typeof window !== "undefined" ? window.innerWidth : 1280;
		const maxH = typeof window !== "undefined" ? window.innerHeight : 720;
		const px = pinnedChatPos.value ? pinnedChatPos.value.x * maxW : (props.cursorX || 320);
		const py = pinnedChatPos.value ? pinnedChatPos.value.y * maxH : (props.cursorY || 240);
		return {
			left: `${Math.min(Math.max(24, px), maxW - 280)}px`,
			top: `${Math.min(Math.max(72, py), maxH - 110)}px`,
		};
	});

	const timerRemainingMs = computed(() =>
		studioTimer.value ? Math.max(0, studioTimer.value.endsAt - timerNowMs.value) : 0
	);
	const timerFormatted = computed(() => {
		const totalSec = Math.ceil(timerRemainingMs.value / 1000);
		const m = Math.floor(totalSec / 60);
		const s = totalSec % 60;
		return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
	});
	const timerProgressPct = computed(() => {
		if (!studioTimer.value || studioTimer.value.durationMs <= 0) return 0;
		return Math.max(0, Math.min(100, (timerRemainingMs.value / studioTimer.value.durationMs) * 100));
	});

	const pollTotalVotes = computed(() => (pollSession.value ? Object.keys(pollSession.value.votes).length : 0));
	const myPollChoice = computed(() =>
		pollSession.value && Object.prototype.hasOwnProperty.call(pollSession.value.votes, props.userId)
			? pollSession.value.votes[props.userId]
			: null
	);
	const hasVotedPoll = computed(() => myPollChoice.value !== null);
	const pollOptionStats = computed(() => {
		const session = pollSession.value;
		if (!session) return [];
		const total = pollTotalVotes.value;
		return session.options.map((label, idx) => {
			let count = 0;
			for (const choice of Object.values(session.votes)) {
				if (choice === idx) count += 1;
			}
			const pct = total > 0 ? Math.round((count / total) * 100) : 0;
			const color = session.colors[idx] ?? POLL_COLOR_SWATCHES[idx % POLL_COLOR_SWATCHES.length]!;
			return { index: idx, label, count, pct, color };
		});
	});

	const triggerPollBarsReveal = () => {
		pollBarsRevealed.value = false;
		if (typeof requestAnimationFrame !== "undefined") {
			requestAnimationFrame(() => {
				requestAnimationFrame(() => {
					pollBarsRevealed.value = true;
				});
			});
		} else {
			pollBarsRevealed.value = true;
		}
	};

	const normalizedPos = (clientX: number, clientY: number) => ({
		x: Math.max(0, Math.min(1, clientX / Math.max(1, window.innerWidth))),
		y: Math.max(0, Math.min(1, clientY / Math.max(1, window.innerHeight))),
	});

	const spawnBurst = (normX: number, normY: number, emoji: string, count = 8) => {
		const w = window.innerWidth || 1280;
		const h = window.innerHeight || 720;
		const originX = normX * w;
		const originY = normY * h;
		const now = performance.now();
		const clamped = Math.max(1, Math.min(12, count));
		for (let i = 0; i < clamped; i += 1) {
			const angle = -Math.PI / 2 + (Math.random() - 0.5) * 1.85;
			const speed = 135 + Math.random() * 200;
			particles.push({
				x: originX + (Math.random() - 0.5) * 16,
				y: originY + (Math.random() - 0.5) * 12,
				vx: Math.cos(angle) * speed,
				vy: Math.sin(angle) * speed - 50,
				rot: (Math.random() - 0.5) * 0.5,
				vrot: (Math.random() - 0.5) * 4.5,
				emoji,
				bornAt: now,
				ttl: 850 + Math.random() * 450,
				size: 18 + Math.random() * 11,
			});
		}
		ensureLoop();
	};

	const stopSpray = () => {
		localSprayDown = false;
		if (sprayTimer) {
			clearInterval(sprayTimer);
			sprayTimer = null;
		}
	};

	const emitSprayTick = () => {
		spawnBurst(localSprayPos.x, localSprayPos.y, reactionBrushEmoji.value, 3);
		props.onBroadcast({
			kind: "reaction-burst",
			emoji: reactionBrushEmoji.value,
			count: 3,
			x: localSprayPos.x,
			y: localSprayPos.y,
			pageId: props.pageId,
		});
	};

	const addCommentPin = (
		id: string,
		userId: string,
		userName: string,
		text: string,
		x: number,
		y: number,
		pageId = props.pageId
	) => {
		const trimmed = text.trim();
		if (!trimmed) return;
		if (chatBubbles.value.some((b) => b.id === id)) return;
		const next: ChatBubble = {
			id,
			userId,
			userName: userName || "协作者",
			text: trimmed.slice(0, 160),
			x,
			y,
			pageId,
		};
		chatBubbles.value = [...chatBubbles.value, next];
	};

	const dismissCommentLocal = (id: string) => {
		const next = new Set(dismissedCommentIds.value);
		next.add(id);
		dismissedCommentIds.value = next;
	};

	const appendLaserPoint = (strokeId: string, x: number, y: number) => {
		const now = performance.now();
		const list = laserStrokes.get(strokeId) ?? [];
		list.push({ x, y, time: now });
		if (list.length > 90) list.shift();
		laserStrokes.set(strokeId, list);
		ensureLoop();
	};

	const stopTimerTick = () => {
		if (timerInterval) {
			clearInterval(timerInterval);
			timerInterval = null;
		}
		if (timerAutoDismissTimeout) {
			clearTimeout(timerAutoDismissTimeout);
			timerAutoDismissTimeout = null;
		}
	};

	const startTimerLocal = (
		durationMs: number,
		label: string,
		endsAt = Date.now() + durationMs,
		initiatorId = props.userId,
		initiatorName = props.userName || "协作者"
	) => {
		studioTimer.value = {
			label: label || "协作倒计时",
			endsAt,
			durationMs,
			celebrated: false,
			initiatorId,
			initiatorName,
		};
		timerNowMs.value = Date.now();
		stopTimerTick();
		timerInterval = setInterval(() => {
			timerNowMs.value = Date.now();
			if (studioTimer.value && timerNowMs.value >= studioTimer.value.endsAt && !studioTimer.value.celebrated) {
				studioTimer.value = { ...studioTimer.value, celebrated: true };
				spawnBurst(0.5, 0.14, "🎉", 12);
				spawnBurst(0.42, 0.16, "✨", 8);
				spawnBurst(0.58, 0.16, "🔔", 8);
				if (timerInterval) {
					clearInterval(timerInterval);
					timerInterval = null;
				}
				// Stay visible briefly on "时间到!" then auto-dismiss cleanly
				timerAutoDismissTimeout = setTimeout(() => {
					timerAutoDismissTimeout = null;
					studioTimer.value = null;
				}, 5000);
			}
		}, 250);
	};

	const stopStudioTimer = (broadcast = true) => {
		if (broadcast && !canStopTimer.value) return;
		studioTimer.value = null;
		stopTimerTick();
		if (broadcast) {
			props.onBroadcast({ kind: "studio-timer", action: "stop", pageId: props.pageId });
		}
	};

	const confirmStartTimer = () => {
		const totalSec = Math.max(10, Math.min(3600, timerSetupMinutes.value * 60 + timerSetupSeconds.value));
		const durationMs = totalSec * 1000;
		const label = timerSetupTopic.value.trim().slice(0, 48) || "协作倒计时";
		const endsAt = Date.now() + durationMs;
		showTimerSetup.value = false;
		startTimerLocal(durationMs, label, endsAt, props.userId, props.userName);
		props.onBroadcast({
			kind: "studio-timer",
			action: "start",
			durationMs,
			label,
			endsAt,
			initiatorId: props.userId,
			initiatorName: props.userName,
			pageId: props.pageId,
		});
	};

	const confirmStartDotVote = () => {
		const maxVotes = Math.max(1, Math.min(10, Math.round(dotVoteSetupMax.value)));
		const topic = dotVoteSetupTopic.value.trim().slice(0, 64) || "圆点投票";
		showDotVoteSetup.value = false;
		dotVoteSession.value = {
			active: true,
			topic,
			maxVotes,
			initiatorId: props.userId,
			initiatorName: props.userName,
		};
		activeMode.value = "dot-vote";
		notifyDotVoteState();
		props.onBroadcast({
			kind: "dot-vote",
			action: "start",
			maxVotes,
			topic,
			initiatorId: props.userId,
			initiatorName: props.userName,
			pageId: props.pageId,
		});
	};

	const clearAllVotes = (broadcast = true) => {
		if (broadcast && !canStopDotVote.value) return;
		voteDots.value = voteDots.value.filter((d) => d.pageId !== props.pageId);
		dotVoteSession.value = { ...dotVoteSession.value, active: false, initiatorId: "", initiatorName: "" };
		if (activeMode.value === "dot-vote") activeMode.value = "none";
		notifyDotVoteState();
		if (broadcast) {
			props.onBroadcast({ kind: "dot-vote", action: "clear", pageId: props.pageId });
		}
	};

	const removeOwnDot = (dot: VoteDot) => {
		if (dot.userId !== props.userId) return;
		voteDots.value = voteDots.value.filter((d) => d.id !== dot.id);
		notifyDotVoteState();
		props.onBroadcast({ kind: "dot-vote-remove", dotId: dot.id, pageId: props.pageId });
	};

	const toggleDotVoteBrush = () => {
		if (!dotVoteSession.value.active) return;
		activeMode.value = activeMode.value === "dot-vote" ? "none" : "dot-vote";
		notifyDotVoteState();
	};

	const addPollOption = () => {
		if (pollSetupOptions.value.length >= 6) return;
		const nextIdx = pollSetupOptions.value.length;
		pollSetupOptions.value = [
			...pollSetupOptions.value,
			{
				label: `选项 ${String.fromCharCode(65 + nextIdx)}`,
				color: POLL_COLOR_SWATCHES[nextIdx % POLL_COLOR_SWATCHES.length]!,
			},
		];
	};

	const removePollOption = (idx: number) => {
		if (pollSetupOptions.value.length <= 2) return;
		pollSetupOptions.value = pollSetupOptions.value.filter((_, i) => i !== idx);
		if (activeColorPickerIdx.value === idx) activeColorPickerIdx.value = null;
	};

	const setPollOptionColor = (idx: number, color: string) => {
		const target = pollSetupOptions.value[idx];
		if (!target) return;
		target.color = color;
		activeColorPickerIdx.value = null;
	};

	const confirmStartPoll = () => {
		const topic = pollSetupTopic.value.trim().slice(0, 64) || "团队选项投票";
		const cleaned = pollSetupOptions.value
			.map((o) => ({ label: o.label.trim().slice(0, 40), color: o.color }))
			.filter((o) => o.label.length > 0);
		if (cleaned.length < 2) return;
		const id = `poll:${Date.now()}`;
		const options = cleaned.map((o) => o.label);
		const colors = cleaned.map((o) => o.color);
		showPollSetup.value = false;
		activeColorPickerIdx.value = null;
		pollBarsRevealed.value = false;
		pollSession.value = {
			id,
			topic,
			options,
			colors,
			votes: {},
			initiatorId: props.userId,
			initiatorName: props.userName,
		};
		props.onBroadcast({
			kind: "poll-vote",
			action: "start",
			pollId: id,
			topic,
			options,
			colors,
			initiatorId: props.userId,
			initiatorName: props.userName,
			pageId: props.pageId,
		});
	};

	const castPollVote = (optionIndex: number) => {
		if (!pollSession.value || hasVotedPoll.value) return;
		pollSession.value = {
			...pollSession.value,
			votes: { ...pollSession.value.votes, [props.userId]: optionIndex },
		};
		triggerPollBarsReveal();
		props.onBroadcast({
			kind: "poll-vote-cast",
			pollId: pollSession.value.id,
			optionIndex,
			pageId: props.pageId,
		});
	};

	const closePoll = (broadcast = true) => {
		if (broadcast && !canStopPoll.value) return;
		pollSession.value = null;
		pollBarsRevealed.value = false;
		if (broadcast) {
			props.onBroadcast({ kind: "poll-vote", action: "clear", pageId: props.pageId });
		}
	};

	// Stable age-based rainbow color sampling (0 = tail blue -> 0.35 violet -> 0.7 pink -> 1.0 head amber)
	// Never depends on stroke bounding-box or tail->head vector, so colors NEVER flicker or jump on curves/loops.
	const sampleLaserRgba = (t: number, alpha: number) => {
		const clamped = Math.max(0, Math.min(1, t));
		const stops: [number, number, number, number][] = [
			[0, 37, 99, 235],
			[0.35, 124, 58, 237],
			[0.7, 236, 72, 153],
			[1, 245, 158, 11],
		];
		let s0 = stops[0]!;
		let s1 = stops[stops.length - 1]!;
		for (let i = 0; i < stops.length - 1; i += 1) {
			if (clamped >= stops[i]![0] && clamped <= stops[i + 1]![0]) {
				s0 = stops[i]!;
				s1 = stops[i + 1]!;
				break;
			}
		}
		const span = Math.max(0.0001, s1[0] - s0[0]);
		const f = (clamped - s0[0]) / span;
		const r = Math.round(s0[1] + (s1[1] - s0[1]) * f);
		const g = Math.round(s0[2] + (s1[2] - s0[2]) * f);
		const b = Math.round(s0[3] + (s1[3] - s0[3]) * f);
		return `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`;
	};

	const drawFrame = (now: number) => {
		const canvas = canvasRef.value;
		let keepRunning = false;

		const wallNow = Date.now();

		if (canvas) {
			const dpr = window.devicePixelRatio || 1;
			const w = window.innerWidth;
			const h = window.innerHeight;
			if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
				canvas.width = Math.round(w * dpr);
				canvas.height = Math.round(h * dpr);
			}
			const ctx = canvas.getContext("2d");
			if (ctx) {
				ctx.save();
				ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
				ctx.clearRect(0, 0, w, h);

				// 1. Spotlight Mask + Crisp Clean White Ring with smooth Iris-In / Iris-Out animation
				const activeSpot =
					activeMode.value === "spotlight" && localSpotlightPos
						? localSpotlightPos
						: remoteSpotlight && remoteSpotlight.expiresAt > wallNow
							? remoteSpotlight
							: null;
				if (activeSpot) {
					if (!spotlightIris.active || spotlightIris.closing) {
						spotlightIris = {
							active: true,
							closing: false,
							x: activeSpot.x,
							y: activeSpot.y,
							startedAt: now,
							fromProgress: spotlightIris.currentProgress,
							currentProgress: spotlightIris.currentProgress,
						};
					} else {
						spotlightIris.x = activeSpot.x;
						spotlightIris.y = activeSpot.y;
					}
				} else if (spotlightIris.active && !spotlightIris.closing) {
					spotlightIris.closing = true;
					spotlightIris.startedAt = now;
					spotlightIris.fromProgress = spotlightIris.currentProgress;
				}

				if (spotlightIris.active) {
					const animDuration = spotlightIris.closing ? 240 : 280;
					const rawT = Math.min(1, Math.max(0, (now - spotlightIris.startedAt) / animDuration));
					const eased = 1 - Math.pow(1 - rawT, 3);
					spotlightIris.currentProgress = spotlightIris.closing
						? spotlightIris.fromProgress * (1 - eased)
						: spotlightIris.fromProgress + (1 - spotlightIris.fromProgress) * eased;

					if (spotlightIris.closing && rawT >= 1) {
						spotlightIris.active = false;
						spotlightIris.closing = false;
						spotlightIris.currentProgress = 0;
					} else {
						keepRunning = true;
						const sx = spotlightIris.x * w;
						const sy = spotlightIris.y * h;
						const maxRadius = Math.hypot(Math.max(sx, w - sx), Math.max(sy, h - sy)) + 24;
						const targetRadius = 92;
						const p = spotlightIris.currentProgress;
						const radius = maxRadius - (maxRadius - targetRadius) * p;
						const maskAlpha = 0.44 * p;

						ctx.save();
						ctx.beginPath();
						ctx.rect(0, 0, w, h);
						ctx.arc(sx, sy, Math.max(targetRadius, radius), 0, Math.PI * 2, true);
						ctx.fillStyle = `rgba(15, 23, 42, ${maskAlpha.toFixed(3)})`;
						ctx.fill("evenodd");

						// Crisp white ring with zero glow/shadow (fades smoothly with iris)
						if (p > 0.15) {
							ctx.beginPath();
							ctx.arc(sx, sy, Math.max(targetRadius, radius), 0, Math.PI * 2);
							ctx.strokeStyle = `rgba(255, 255, 255, ${(0.95 * p).toFixed(3)})`;
							ctx.lineWidth = 2.5;
							ctx.stroke();
						}
						ctx.restore();
					}
				}

				// 2. Smooth Continuous Tapered Rainbow Laser Trail (quadratic spline ribbon — ZERO joint beads!)
				const laserTtl = 1400;
				for (const [strokeId, pts] of laserStrokes.entries()) {
					const fresh = pts.filter((pt) => now - pt.time < laserTtl);
					if (fresh.length === 0) {
						laserStrokes.delete(strokeId);
						continue;
					}
					laserStrokes.set(strokeId, fresh);
					keepRunning = true;
					if (fresh.length >= 2) {
						// Build smooth quadratic midpoint samples
						const sampled: Array<{ x: number; y: number; alpha: number }> = [];
						for (let i = 0; i < fresh.length; i += 1) {
							const curr = fresh[i]!;
							const currAlpha = Math.max(0, 1 - (now - curr.time) / laserTtl);
							const cx = curr.x * w;
							const cy = curr.y * h;
							if (i === 0) {
								sampled.push({ x: cx, y: cy, alpha: currAlpha });
							} else if (i === fresh.length - 1) {
								const prev = fresh[i - 1]!;
								const px = prev.x * w;
								const py = prev.y * h;
								const prevAlpha = Math.max(0, 1 - (now - prev.time) / laserTtl);
								sampled.push({ x: (px + cx) * 0.5, y: (py + cy) * 0.5, alpha: (prevAlpha + currAlpha) * 0.5 });
								sampled.push({ x: cx, y: cy, alpha: currAlpha });
							} else {
								const prev = fresh[i - 1]!;
								const next = fresh[i + 1]!;
								const p0x = (prev.x * w + cx) * 0.5;
								const p0y = (prev.y * h + cy) * 0.5;
								const p2x = (cx + next.x * w) * 0.5;
								const p2y = (cy + next.y * h) * 0.5;
								const prevAlpha = Math.max(0, 1 - (now - prev.time) / laserTtl);
								const nextAlpha = Math.max(0, 1 - (now - next.time) / laserTtl);
								const a0 = (prevAlpha + currAlpha) * 0.5;
								const a2 = (currAlpha + nextAlpha) * 0.5;
								for (let s = 0; s <= 3; s += 1) {
									const t = s / 3;
									const inv = 1 - t;
									const qx = inv * inv * p0x + 2 * inv * t * cx + t * t * p2x;
									const qy = inv * inv * p0y + 2 * inv * t * cy + t * t * p2y;
									const qa = a0 + (a2 - a0) * t;
									sampled.push({ x: qx, y: qy, alpha: qa });
								}
							}
						}

						if (sampled.length >= 2) {
							const leftEdge: Array<{ x: number; y: number }> = [];
							const rightEdge: Array<{ x: number; y: number }> = [];
							const coreLeft: Array<{ x: number; y: number }> = [];
							const coreRight: Array<{ x: number; y: number }> = [];

							for (let i = 0; i < sampled.length; i += 1) {
								const p = sampled[i]!;
								const prev = sampled[Math.max(0, i - 1)]!;
								const next = sampled[Math.min(sampled.length - 1, i + 1)]!;
								const dx = next.x - prev.x;
								const dy = next.y - prev.y;
								const len = Math.hypot(dx, dy) || 1;
								const nx = -dy / len;
								const ny = dx / len;
								const taper = i / (sampled.length - 1);
								const halfW = Math.max(0.6, 4.2 * p.alpha * (0.25 + 0.75 * taper));
								const coreW = halfW * 0.36;
								leftEdge.push({ x: p.x + nx * halfW, y: p.y + ny * halfW });
								rightEdge.push({ x: p.x - nx * halfW, y: p.y - ny * halfW });
								coreLeft.push({ x: p.x + nx * coreW, y: p.y + ny * coreW });
								coreRight.push({ x: p.x - nx * coreW, y: p.y - ny * coreW });
							}

							ctx.save();
							// Seamless abutting age-colored trapezoidal quads:
							// - Zero overlapping round caps (no beads)
							// - Pure age-driven color (no tail->head gradient flipping / color flicker!)
							for (let i = 0; i < sampled.length - 1; i += 1) {
								const pA = sampled[i]!;
								const pB = sampled[i + 1]!;
								const segAlpha = Math.max(0, Math.min(1, (pA.alpha + pB.alpha) * 0.5));
								if (segAlpha <= 0.01) continue;
								ctx.beginPath();
								ctx.moveTo(leftEdge[i]!.x, leftEdge[i]!.y);
								ctx.lineTo(leftEdge[i + 1]!.x, leftEdge[i + 1]!.y);
								ctx.lineTo(rightEdge[i + 1]!.x, rightEdge[i + 1]!.y);
								ctx.lineTo(rightEdge[i]!.x, rightEdge[i]!.y);
								ctx.closePath();
								ctx.fillStyle = sampleLaserRgba(segAlpha, Math.min(1, segAlpha * 0.95));
								ctx.fill();
							}

							// Crisp white inner highlight core
							const head = sampled[sampled.length - 1]!;
							ctx.beginPath();
							ctx.moveTo(coreLeft[0]!.x, coreLeft[0]!.y);
							for (let i = 1; i < coreLeft.length; i += 1) {
								ctx.lineTo(coreLeft[i]!.x, coreLeft[i]!.y);
							}
							for (let i = coreRight.length - 1; i >= 0; i -= 1) {
								ctx.lineTo(coreRight[i]!.x, coreRight[i]!.y);
							}
							ctx.closePath();
							ctx.fillStyle = `rgba(255, 255, 255, ${(0.52 * head.alpha).toFixed(3)})`;
							ctx.fill();
							ctx.restore();
						}
					}
				}

				// 3. Physics Emoji Reaction Bursts & Spray Brush
				for (let i = particles.length - 1; i >= 0; i -= 1) {
					const p = particles[i]!;
					const elapsed = now - p.bornAt;
					if (elapsed >= p.ttl) {
						particles.splice(i, 1);
						continue;
					}
					keepRunning = true;
					const t = elapsed / 1000;
					const progress = elapsed / p.ttl;
					const px = p.x + p.vx * t;
					const py = p.y + p.vy * t + 0.5 * 520 * t * t;
					const alpha = progress < 0.7 ? 1 : Math.max(0, 1 - (progress - 0.7) / 0.3);
					const scale = progress < 0.15 ? 0.5 + (progress / 0.15) * 0.65 : 1.15 - progress * 0.25;
					ctx.save();
					ctx.globalAlpha = alpha;
					ctx.translate(px, py);
					ctx.rotate(p.rot + p.vrot * t);
					ctx.scale(scale, scale);
					ctx.font = `${Math.round(p.size)}px "Segoe UI Emoji", "Apple Color Emoji", sans-serif`;
					ctx.textAlign = "center";
					ctx.textBaseline = "middle";
					ctx.fillText(p.emoji, 0, 0);
					ctx.restore();
				}

				ctx.restore();
			}
		}

		if (keepRunning) {
			rafId = requestAnimationFrame(drawFrame);
		} else {
			rafId = null;
		}
	};

	const ensureLoop = () => {
		if (rafId === null && typeof requestAnimationFrame !== "undefined") {
			rafId = requestAnimationFrame(drawFrame);
		}
	};

	const exitMode = () => {
		const prev = activeMode.value;
		activeMode.value = "none";
		localLaserDrawing = false;
		localSpotlightPos = null;
		pinnedChatPos.value = null;
		chatDraft.value = "";
		stopSpray();
		if (prev === "spotlight") {
			props.onBroadcast({ kind: "spotlight-clear", pageId: props.pageId });
		}
		if (prev === "dot-vote") {
			notifyDotVoteState();
		} else {
			notifyOverlayTool();
		}
		ensureLoop();
	};

	const dispatchLocalEffect = (pluginId: string, payload: ApgEphemeralPayload) => {
		const pos = normalizedPos(
			props.cursorX || window.innerWidth / 2,
			props.cursorY || window.innerHeight / 2
		);
		if (payload.kind === "reaction-burst") {
			spawnBurst(pos.x, pos.y, payload.emoji, payload.count ?? 8);
			props.onBroadcast({
				pluginId,
				kind: "reaction-burst",
				emoji: payload.emoji,
				count: payload.count ?? 8,
				x: pos.x,
				y: pos.y,
				pageId: props.pageId,
			});
			return;
		}
		if (payload.kind === "reaction-brush") {
			stopSpray();
			reactionBrushEmoji.value = payload.emoji;
			activeMode.value = "reaction-brush";
			notifyOverlayTool();
			return;
		}
		if (payload.kind === "cursor-chat") {
			const commentId = `comment:${props.userId}:${Date.now()}`;
			addCommentPin(commentId, props.userId, props.userName, payload.text, pos.x, pos.y, props.pageId);
			props.onBroadcast({
				pluginId,
				kind: "cursor-chat",
				commentId,
				text: payload.text,
				x: pos.x,
				y: pos.y,
				pageId: props.pageId,
			});
			return;
		}
		if (payload.kind === "overlay-mode") {
			if (payload.mode === "none") {
				exitMode();
				return;
			}
			if (
				payload.mode === "spotlight" &&
				remoteSpotlight &&
				remoteSpotlight.expiresAt > Date.now() &&
				remoteSpotlight.userId !== props.userId
			) {
				toast.info(`当前由 ${remoteSpotlight.userName} 正在使用聚光灯讲解`);
				return;
			}
			stopSpray();
			if (payload.mode === "cursor-chat-input") {
				// Figma-style comment flow: enter placement mode first so user clicks canvas to pin location
				pinnedChatPos.value = null;
				chatDraft.value = "";
				activeMode.value = "cursor-chat-place";
				notifyOverlayTool();
				toast.info("点击画布任意位置放置评论气泡");
				return;
			}
			activeMode.value = payload.mode;
			notifyOverlayTool();
			if (payload.mode === "spotlight") {
				localSpotlightPos = pos;
				props.onBroadcast({ pluginId, kind: "spotlight-pos", x: pos.x, y: pos.y, pageId: props.pageId });
				ensureLoop();
			}
			return;
		}
		if (payload.kind === "studio-timer") {
			if (payload.action === "setup") {
				showTimerSetup.value = true;
				return;
			}
			if (payload.action === "stop") {
				stopStudioTimer(true);
				return;
			}
			const durationMs = payload.durationMs ?? 180_000;
			const label = payload.label || "协作倒计时";
			const endsAt = Date.now() + durationMs;
			startTimerLocal(durationMs, label, endsAt);
			props.onBroadcast({ pluginId, kind: "studio-timer", action: "start", durationMs, label, endsAt, pageId: props.pageId });
			return;
		}
		if (payload.kind === "dot-vote") {
			if (payload.action === "setup") {
				showDotVoteSetup.value = true;
				return;
			}
			if (payload.action === "clear") {
				clearAllVotes(true);
				return;
			}
			dotVoteSession.value = {
				active: true,
				topic: payload.topic || "圆点投票",
				maxVotes: payload.maxVotes ?? 3,
				initiatorId: props.userId,
				initiatorName: props.userName,
			};
			activeMode.value = "dot-vote";
			notifyDotVoteState();
			props.onBroadcast({
				pluginId,
				kind: "dot-vote",
				action: "start",
				maxVotes: dotVoteSession.value.maxVotes,
				topic: dotVoteSession.value.topic,
				pageId: props.pageId,
			});
			return;
		}
		if (payload.kind === "poll-vote") {
			if (payload.action === "clear") {
				closePoll(true);
				return;
			}
			showPollSetup.value = true;
		}
	};

	const handleRemoteEphemeral = (raw: unknown) => {
		if (!raw || typeof raw !== "object") return;
		const data = raw as Record<string, unknown>;
		if (typeof data.pageId === "number" && data.pageId !== props.pageId) return;
		const senderId = typeof data.userId === "string" ? data.userId : "remote";
		const senderName = typeof data.userName === "string" ? data.userName : "协作者";
		const x = typeof data.x === "number" ? Math.max(0, Math.min(1, data.x)) : 0.5;
		const y = typeof data.y === "number" ? Math.max(0, Math.min(1, data.y)) : 0.5;

		if (data.kind === "reaction-burst" && typeof data.emoji === "string") {
			spawnBurst(x, y, data.emoji, typeof data.count === "number" ? data.count : 8);
		} else if (data.kind === "cursor-chat" && typeof data.text === "string") {
			const commentId =
				typeof data.commentId === "string" && data.commentId
					? data.commentId
					: `comment:${senderId}:${x.toFixed(4)}:${y.toFixed(4)}:${data.text.slice(0, 16)}`;
			addCommentPin(commentId, senderId, senderName, data.text, x, y, props.pageId);
		} else if (data.kind === "laser-point" && typeof data.strokeId === "string") {
			appendLaserPoint(data.strokeId, x, y);
		} else if (data.kind === "spotlight-pos") {
			if (senderId !== props.userId && activeMode.value === "spotlight") {
				// Another user owns the room spotlight — yield local spotlight
				activeMode.value = "none";
				localSpotlightPos = null;
				notifyOverlayTool();
				toast.info(`当前由 ${senderName} 正在使用聚光灯讲解`);
			}
			remoteSpotlight = { userId: senderId, userName: senderName, x, y, expiresAt: Date.now() + 30_000 };
			ensureLoop();
		} else if (data.kind === "spotlight-clear") {
			if (!remoteSpotlight || remoteSpotlight.userId === senderId) {
				remoteSpotlight = null;
			}
			ensureLoop();
		} else if (data.kind === "studio-timer") {
			if (data.action === "stop") {
				stopStudioTimer(false);
			} else if (data.action === "start" && typeof data.durationMs === "number") {
				const endsAt = typeof data.endsAt === "number" ? data.endsAt : Date.now() + data.durationMs;
				const initiatorId = typeof data.initiatorId === "string" ? data.initiatorId : senderId;
				const initiatorName = typeof data.initiatorName === "string" ? data.initiatorName : senderName;
				startTimerLocal(
					data.durationMs,
					typeof data.label === "string" ? data.label : "协作倒计时",
					endsAt,
					initiatorId,
					initiatorName
				);
			}
		} else if (data.kind === "dot-vote") {
			if (data.action === "clear") {
				clearAllVotes(false);
			} else if (data.action === "start" && typeof data.maxVotes === "number") {
				dotVoteSession.value = {
					active: true,
					topic: typeof data.topic === "string" ? data.topic : "圆点投票",
					maxVotes: data.maxVotes,
					initiatorId: typeof data.initiatorId === "string" ? data.initiatorId : senderId,
					initiatorName: typeof data.initiatorName === "string" ? data.initiatorName : senderName,
				};
				notifyDotVoteState();
			}
		} else if (data.kind === "dot-vote-add" && typeof data.dotId === "string") {
			if (!voteDots.value.some((d) => d.id === data.dotId)) {
				voteDots.value = [
					...voteDots.value,
					{
						id: data.dotId,
						userId: senderId,
						userName: senderName,
						color: typeof data.color === "string" ? data.color : pickVoteColor(senderId),
						x,
						y,
						pageId: props.pageId,
					},
				];
				notifyDotVoteState();
			}
		} else if (data.kind === "dot-vote-remove" && typeof data.dotId === "string") {
			voteDots.value = voteDots.value.filter((d) => d.id !== data.dotId);
			notifyDotVoteState();
		} else if (data.kind === "poll-vote") {
			if (data.action === "clear") {
				closePoll(false);
			} else if (
				data.action === "start" &&
				typeof data.pollId === "string" &&
				typeof data.topic === "string" &&
				Array.isArray(data.options)
			) {
				const opts = data.options.filter((o): o is string => typeof o === "string").slice(0, 6);
				const incomingColors = Array.isArray(data.colors)
					? data.colors.filter((c): c is string => typeof c === "string")
					: [];
				const colors = opts.map((_, idx) => incomingColors[idx] ?? POLL_COLOR_SWATCHES[idx % POLL_COLOR_SWATCHES.length]!);
				pollBarsRevealed.value = false;
				pollSession.value = {
					id: data.pollId,
					topic: data.topic,
					options: opts,
					colors,
					votes: {},
					initiatorId: typeof data.initiatorId === "string" ? data.initiatorId : senderId,
					initiatorName: typeof data.initiatorName === "string" ? data.initiatorName : senderName,
				};
			}
		} else if (data.kind === "poll-vote-cast" && typeof data.pollId === "string" && typeof data.optionIndex === "number") {
			if (pollSession.value && pollSession.value.id === data.pollId) {
				pollSession.value = {
					...pollSession.value,
					votes: { ...pollSession.value.votes, [senderId]: data.optionIndex },
				};
				if (senderId === props.userId) {
					triggerPollBarsReveal();
				}
			}
		}
	};

	const onOverlayPointerDown = (e: PointerEvent) => {
		if (props.onDismissMenus?.()) return;
		const pos = normalizedPos(e.clientX, e.clientY);
		if (activeMode.value === "cursor-chat-place") {
			pinnedChatPos.value = pos;
			chatDraft.value = "";
			activeMode.value = "cursor-chat-input";
			notifyOverlayTool();
			void nextTick(() => chatInputRef.value?.focus());
			return;
		}
		if (activeMode.value === "reaction-brush") {
			localSprayDown = true;
			localSprayPos = pos;
			emitSprayTick();
			if (sprayTimer) clearInterval(sprayTimer);
			sprayTimer = setInterval(() => {
				if (localSprayDown) emitSprayTick();
			}, 115);
			return;
		}
		if (activeMode.value === "dot-vote") {
			if (remainingVotes.value <= 0) return;
			const dot: VoteDot = {
				id: `${props.userId}:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`,
				userId: props.userId,
				userName: props.userName || "我",
				color: pickVoteColor(props.userId),
				x: pos.x,
				y: pos.y,
				pageId: props.pageId,
			};
			voteDots.value = [...voteDots.value, dot];
			notifyDotVoteState();
			spawnBurst(pos.x, pos.y, "✨", 3);
			props.onBroadcast({
				kind: "dot-vote-add",
				dotId: dot.id,
				color: dot.color,
				x: dot.x,
				y: dot.y,
				pageId: props.pageId,
			});
			return;
		}
		if (activeMode.value !== "laser") return;
		localLaserDrawing = true;
		localLaserStrokeId = `${props.userId}:${Date.now()}`;
		appendLaserPoint(localLaserStrokeId, pos.x, pos.y);
		props.onBroadcast({ kind: "laser-point", strokeId: localLaserStrokeId, x: pos.x, y: pos.y, pageId: props.pageId });
	};

	const onOverlayPointerMove = (e: PointerEvent) => {
		const pos = normalizedPos(e.clientX, e.clientY);
		const now = performance.now();
		if (activeMode.value === "reaction-brush" && localSprayDown) {
			localSprayPos = pos;
			return;
		}
		if (activeMode.value === "laser" && localLaserDrawing) {
			appendLaserPoint(localLaserStrokeId, pos.x, pos.y);
			if (now - lastBroadcastAt > 28) {
				lastBroadcastAt = now;
				props.onBroadcast({ kind: "laser-point", strokeId: localLaserStrokeId, x: pos.x, y: pos.y, pageId: props.pageId });
			}
		} else if (activeMode.value === "spotlight") {
			localSpotlightPos = pos;
			ensureLoop();
			if (now - lastBroadcastAt > 40) {
				lastBroadcastAt = now;
				props.onBroadcast({ kind: "spotlight-pos", x: pos.x, y: pos.y, pageId: props.pageId });
			}
		}
	};

	const onOverlayPointerUp = () => {
		localLaserDrawing = false;
		stopSpray();
	};

	const submitChat = () => {
		const text = chatDraft.value.trim();
		const pos = pinnedChatPos.value ?? normalizedPos(
			props.cursorX || window.innerWidth / 2,
			props.cursorY || window.innerHeight / 2
		);
		if (text) {
			const commentId = `comment:${props.userId}:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`;
			addCommentPin(commentId, props.userId, props.userName, text, pos.x, pos.y, props.pageId);
			props.onBroadcast({
				kind: "cursor-chat",
				commentId,
				text,
				x: pos.x,
				y: pos.y,
				pageId: props.pageId,
			});
		}
		chatDraft.value = "";
		pinnedChatPos.value = null;
		activeMode.value = "none";
		notifyOverlayTool();
	};

	const onWindowKeyDown = (e: KeyboardEvent) => {
		if (e.key === "Escape") {
			if (showTimerSetup.value) { showTimerSetup.value = false; return; }
			if (showDotVoteSetup.value) { showDotVoteSetup.value = false; return; }
			if (showPollSetup.value) { showPollSetup.value = false; activeColorPickerIdx.value = null; return; }
			if (
				activeMode.value === "cursor-chat-input" ||
				activeMode.value === "cursor-chat-place" ||
				activeMode.value === "spotlight"
			) {
				e.preventDefault();
				exitMode();
			}
		}
	};

	onMounted(() => window.addEventListener("keydown", onWindowKeyDown));
	onUnmounted(() => {
		window.removeEventListener("keydown", onWindowKeyDown);
		stopTimerTick();
		stopSpray();
		if (rafId !== null) cancelAnimationFrame(rafId);
	});

	defineExpose({ dispatchLocalEffect, handleRemoteEphemeral, exitMode, toggleDotVoteBrush });
</script>

<template>
	<!-- Layer 1 (z-[15]): Interactive Ephemeral Canvas — BELOW RoomToolbar/RoomHeader (z-20) so UI is ALWAYS clickable! -->
	<div class="fixed inset-0 z-[15] pointer-events-none select-none">
		<canvas
			ref="canvasRef"
			class="absolute inset-0 w-full h-full"
			:class="isInteractiveCanvasMode ? 'pointer-events-auto cursor-crosshair' : 'pointer-events-none'"
			@pointerdown="onOverlayPointerDown"
			@pointermove="onOverlayPointerMove"
			@pointerup="onOverlayPointerUp"
			@pointercancel="onOverlayPointerUp"
		></canvas>
	</div>

	<!-- Layer 2 (z-30): Non-blocking HUD Plaques, Vote Dots, Chat Bubbles, Poll Card -->
	<div class="fixed inset-0 z-30 pointer-events-none select-none">
		<!-- Top-Center Hanging Plaques Stack (Timer + Dot-Vote Topic + Option Poll) -->
		<div class="fixed top-2 left-1/2 -translate-x-1/2 flex flex-col items-center gap-2 max-w-[calc(100vw-2rem)]">
			<!-- Hanging Studio Timer Plaque -->
			<transition
				enter-active-class="transition duration-300 ease-out"
				enter-from-class="opacity-0 -translate-y-6 scale-95"
				enter-to-class="opacity-100 translate-y-0 scale-100"
				leave-active-class="transition duration-200 ease-in"
				leave-from-class="opacity-100 translate-y-0 scale-100"
				leave-to-class="opacity-0 -translate-y-6 scale-95"
			>
				<div
					v-if="studioTimer"
					data-testid="studio-timer-plaque"
					class="pointer-events-auto flex flex-col items-center"
				>
					<div class="flex items-center justify-between w-28 px-3">
						<span class="w-px h-2.5 bg-slate-300/90"></span>
						<span class="w-px h-2.5 bg-slate-300/90"></span>
					</div>
					<div
						class="af-room-island af-room-ribbon-bar relative overflow-hidden rounded-2xl px-4 py-2 flex items-center gap-3 shadow-lg"
						:class="{ 'ring-2 ring-rose-400/70': timerRemainingMs > 0 && timerRemainingMs <= 10_000 }"
					>
						<span
							class="flex h-7 w-7 items-center justify-center rounded-xl"
							:class="
								timerRemainingMs === 0
									? 'bg-emerald-100 text-emerald-600'
									: timerRemainingMs <= 10_000
										? 'bg-rose-100 text-rose-600 animate-pulse'
										: 'bg-indigo-50 text-indigo-600'
							"
						>
							<Timer class="w-4 h-4" />
						</span>
						<div class="flex flex-col">
							<span class="text-[11px] font-bold text-slate-500 leading-none">{{ studioTimer.label }}</span>
							<span
								class="font-mono text-lg font-extrabold tracking-tight tabular-nums leading-tight mt-0.5"
								:class="
									timerRemainingMs === 0
										? 'text-emerald-600'
										: timerRemainingMs <= 10_000
											? 'text-rose-600'
											: 'text-slate-800'
								"
							>
								{{ timerRemainingMs === 0 ? "时间到!" : timerFormatted }}
							</span>
						</div>
						<button
							v-if="canStopTimer"
							type="button"
							aria-label="停止倒计时"
							@click="stopStudioTimer(true)"
							class="ml-1 inline-flex h-6 w-6 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition-colors cursor-pointer"
						>
							<X class="w-3.5 h-3.5" />
						</button>
						<div class="absolute bottom-0 inset-x-0 h-1 bg-slate-100/90">
							<div
								class="h-full transition-all duration-300"
								:class="timerRemainingMs <= 10_000 ? 'bg-rose-500' : 'bg-gradient-to-r from-indigo-500 via-purple-500 to-pink-500'"
								:style="{ width: `${timerProgressPct}%` }"
							></div>
						</div>
					</div>
				</div>
			</transition>

			<!-- Hanging Dot-Voting Topic Plaque -->
			<transition
				enter-active-class="transition duration-250 ease-out"
				enter-from-class="opacity-0 -translate-y-4 scale-95"
				enter-to-class="opacity-100 translate-y-0 scale-100"
				leave-active-class="transition duration-150 ease-in"
				leave-from-class="opacity-100 translate-y-0 scale-100"
				leave-to-class="opacity-0 -translate-y-4 scale-95"
			>
				<div
					v-if="dotVoteSession.active"
					data-testid="dot-vote-plaque"
					class="pointer-events-auto flex flex-col items-center"
				>
					<div class="flex items-center justify-between w-36 px-4">
						<span class="w-px h-3 bg-slate-300/90"></span>
						<span class="w-px h-3 bg-slate-300/90"></span>
					</div>
					<div class="af-room-island af-room-ribbon-bar rounded-2xl px-3.5 py-2 flex items-center gap-2.5 shadow-lg">
						<span class="flex h-6 w-6 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600">
							<CircleDot class="w-3.5 h-3.5" />
						</span>
						<div class="flex flex-col">
							<span class="text-xs font-extrabold text-slate-800 leading-tight">{{ dotVoteSession.topic }}</span>
							<span class="text-[10px] font-semibold text-slate-400 tabular-nums">
								剩余 {{ remainingVotes }} / {{ dotVoteSession.maxVotes }} 票 · 共 {{ visibleVoteDots.length }} 枚贴点
							</span>
						</div>
						<button
							type="button"
							@click="toggleDotVoteBrush"
							class="rounded-xl px-2.5 py-1 text-[11px] font-bold transition-colors cursor-pointer"
							:class="activeMode === 'dot-vote' ? 'bg-indigo-600 text-white' : 'bg-indigo-50 text-indigo-600 hover:bg-indigo-100'"
						>
							{{ activeMode === "dot-vote" ? "正在贴点…" : "开始贴点" }}
						</button>
						<button
							v-if="canStopDotVote"
							type="button"
							@click="clearAllVotes(true)"
							class="rounded-xl bg-rose-50 hover:bg-rose-100 px-2 py-1 text-[11px] font-bold text-rose-600 transition-colors cursor-pointer"
						>
							结束
						</button>
					</div>
				</div>
			</transition>

			<!-- Top Option Poll Card (Hanging Cords + Blind Until Voted + Custom Animated Bars) -->
			<transition
				enter-active-class="transition duration-250 ease-out"
				enter-from-class="opacity-0 -translate-y-4 scale-95"
				enter-to-class="opacity-100 translate-y-0 scale-100"
				leave-active-class="transition duration-150 ease-in"
				leave-from-class="opacity-100 translate-y-0 scale-100"
				leave-to-class="opacity-0 -translate-y-4 scale-95"
			>
				<div
					v-if="pollSession"
					data-testid="option-poll-card"
					class="pointer-events-auto flex flex-col items-center"
				>
					<div class="flex items-center justify-between w-44 px-5">
						<span class="w-px h-3 bg-slate-300/90"></span>
						<span class="w-px h-3 bg-slate-300/90"></span>
					</div>
					<div class="af-room-popover af-room-ribbon-bar w-84 max-w-[calc(100vw-2rem)] rounded-2xl p-3.5 pt-4 shadow-xl">
						<div class="mb-2.5 flex items-start justify-between gap-2">
							<div class="flex items-center gap-2 min-w-0">
								<span class="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
									<BarChart3 class="w-4 h-4" />
								</span>
								<div class="min-w-0">
									<div class="text-xs font-extrabold text-slate-800 truncate">{{ pollSession.topic }}</div>
									<div class="text-[10px] text-slate-400">
										{{ hasVotedPoll ? `已投 · 共 ${pollTotalVotes} 人参与` : "点击选项投票后揭晓实时比例" }}
									</div>
								</div>
							</div>
							<button
								v-if="canStopPoll"
								type="button"
								aria-label="结束选项投票"
								@click="closePoll(true)"
								class="inline-flex h-6 w-6 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600 cursor-pointer"
							>
								<X class="w-3.5 h-3.5" />
							</button>
						</div>
						<div class="flex flex-col gap-2">
							<button
								v-for="opt in pollOptionStats"
								:key="opt.index"
								type="button"
								:disabled="hasVotedPoll"
								@click="castPollVote(opt.index)"
								class="relative overflow-hidden rounded-xl border px-3 py-2 text-left transition-all"
								:class="hasVotedPoll ? 'cursor-default bg-white/95' : 'cursor-pointer hover:bg-slate-50 active:scale-[0.99] border-slate-200/80 bg-white/95'"
								:style="
									hasVotedPoll
										? {
												borderColor: myPollChoice === opt.index ? opt.color : hexToRgba(opt.color, 0.35),
												backgroundColor: hexToRgba(opt.color, 0.04),
											}
										: undefined
								"
							>
								<!-- Animated custom-color progress bar from 0% -> pct% for ALL options after voting -->
								<div
									v-if="hasVotedPoll"
									class="absolute inset-y-0 left-0 rounded-r-lg transition-[width] duration-600 ease-[cubic-bezier(0.22,1,0.36,1)]"
									:style="{
										width: pollBarsRevealed ? `${Math.max(opt.pct, opt.count === 0 ? 2 : opt.pct)}%` : '0%',
										backgroundColor: hexToRgba(opt.color, opt.count === 0 ? 0.14 : 0.22),
										borderRight: opt.count > 0 ? `2px solid ${hexToRgba(opt.color, 0.65)}` : 'none',
									}"
								></div>
								<div class="relative flex items-center justify-between gap-2 text-xs">
									<span class="flex items-center gap-2 font-semibold text-slate-700 min-w-0">
										<span
											class="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md font-mono text-[10px] font-extrabold transition-colors"
											:style="{
												backgroundColor: myPollChoice === opt.index ? opt.color : hexToRgba(opt.color, 0.16),
												color: myPollChoice === opt.index ? '#ffffff' : opt.color,
											}"
										>
											<Check v-if="myPollChoice === opt.index" class="w-3 h-3" />
											<span v-else>{{ String.fromCharCode(65 + opt.index) }}</span>
										</span>
										<span class="truncate">{{ opt.label }}</span>
									</span>
									<span
										v-if="hasVotedPoll"
										class="shrink-0 font-mono text-[11px] font-extrabold tabular-nums"
										:style="{ color: opt.color }"
									>
										{{ opt.pct }}% <span class="text-[10px] font-semibold opacity-75">({{ opt.count }})</span>
									</span>
								</div>
							</button>
						</div>
						<p v-if="hasVotedPoll" class="mt-2 text-[10px] text-center text-slate-400">
							投票已锁定 · 实时统计中
						</p>
					</div>
				</div>
			</transition>
		</div>

		<!-- Figma-Style Pinned Canvas Comment Bubbles (persistent until locally dismissed by each user) -->
		<div
			v-for="bubble in visibleChatBubbles"
			:key="bubble.id"
			class="fixed pointer-events-auto group flex items-start gap-2 rounded-2xl rounded-tl-sm bg-white/96 border border-slate-200/90 px-3 py-2 text-slate-800 shadow-[0_12px_28px_-10px_rgba(15,23,42,0.22)] backdrop-blur-md max-w-64 wrap-break-word transition-all duration-150"
			:style="{ left: `${bubble.x * 100}%`, top: `${bubble.y * 100}%`, transform: 'translate(6px, 6px)' }"
		>
			<span
				class="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-extrabold text-white shadow-xs"
				:style="{ backgroundColor: pickVoteColor(bubble.userId) }"
			>
				{{ (bubble.userName || "评").slice(0, 1).toUpperCase() }}
			</span>
			<div class="min-w-0 flex-1">
				<div class="text-[10px] font-bold text-slate-500 leading-tight mb-0.5">{{ bubble.userName }}</div>
				<div class="text-xs font-medium text-slate-800 leading-snug">{{ bubble.text }}</div>
			</div>
			<button
				type="button"
				@click.stop="dismissCommentLocal(bubble.id)"
				aria-label="在我的画布隐藏此评论"
				title="在我的画布隐藏此评论"
				class="h-5 w-5 shrink-0 rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-600 flex items-center justify-center transition-colors cursor-pointer"
			>
				<X class="w-3 h-3" />
			</button>
		</div>

		<!-- Pinned Comment Composer (mouse moves freely once pinned; switching tools discards empty draft) -->
		<div
			v-if="activeMode === 'cursor-chat-input' && pinnedChatPos"
			class="fixed pointer-events-auto flex items-center gap-1.5 px-3 py-2 rounded-2xl rounded-tl-sm bg-white/98 border border-indigo-300 shadow-xl backdrop-blur-md"
			:style="chatInputStyle"
		>
			<span
				class="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-extrabold text-white"
				:style="{ backgroundColor: pickVoteColor(props.userId) }"
			>
				{{ (props.userName || "我").slice(0, 1).toUpperCase() }}
			</span>
			<input
				ref="chatInputRef"
				v-model="chatDraft"
				maxlength="160"
				placeholder="输入评论内容… (Enter 发布)"
				class="w-48 bg-transparent text-xs font-medium text-slate-800 outline-none placeholder:text-slate-400"
				@keydown.enter.prevent="submitChat"
				@keydown.esc.prevent="exitMode"
			/>
			<button
				type="button"
				@click="submitChat"
				:disabled="!chatDraft.trim()"
				class="px-2 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-[11px] font-bold text-white transition-colors cursor-pointer disabled:opacity-40"
			>
				发布
			</button>
			<button
				type="button"
				@click="exitMode"
				aria-label="取消评论"
				class="w-5 h-5 rounded-full hover:bg-slate-100 text-slate-400 flex items-center justify-center cursor-pointer"
			>
				<X class="w-3.5 h-3.5" />
			</button>
		</div>

		<!-- Tactile Dot-Voting Stickers -->
		<button
			v-for="dot in visibleVoteDots"
			:key="dot.id"
			type="button"
			:title="dot.userId === props.userId ? `${dot.userName} 的投票（点击可撤回）` : `${dot.userName} 的投票`"
			@click.stop="removeOwnDot(dot)"
			class="fixed pointer-events-auto flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white text-[10px] font-extrabold text-white shadow-md transition-transform hover:scale-115"
			:class="dot.userId === props.userId ? 'cursor-pointer' : 'cursor-default'"
			:style="{ left: `${dot.x * 100}%`, top: `${dot.y * 100}%`, backgroundColor: dot.color }"
		>
			{{ (dot.userName || "投").slice(0, 1).toUpperCase() }}
		</button>
	</div>

	<!-- Setup Modals (Teleported cleanly at z-95) -->
	<Teleport to="body">
		<!-- 1. Custom Timer Setup Modal -->
		<div
			v-if="showTimerSetup"
			class="fixed inset-0 z-95 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-xs"
			@click.self="showTimerSetup = false"
		>
			<div class="af-room-popover af-room-ribbon-bar w-full max-w-sm rounded-3xl p-5 pt-5.5 flex flex-col gap-4">
				<div class="flex items-center justify-between">
					<div class="flex items-center gap-2.5">
						<span class="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
							<Timer class="w-4 h-4" />
						</span>
						<h3 class="text-sm font-extrabold text-slate-800">发起协作倒计时</h3>
					</div>
					<button type="button" @click="showTimerSetup = false" class="h-7 w-7 rounded-xl text-slate-400 hover:bg-slate-100 flex items-center justify-center cursor-pointer">
						<X class="w-4 h-4" />
					</button>
				</div>
				<div>
					<label class="block text-xs font-bold text-slate-600 mb-1.5">倒计时主题</label>
					<input
						v-model="timerSetupTopic"
						maxlength="48"
						placeholder="例如：首页方案头脑风暴"
						class="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:border-indigo-400"
					/>
				</div>
				<div>
					<label class="block text-xs font-bold text-slate-600 mb-1.5">时长设置（分 : 秒）</label>
					<div class="flex items-center gap-2 mb-2.5">
						<input
							v-model.number="timerSetupMinutes"
							type="number"
							min="0"
							max="59"
							class="w-20 rounded-xl border border-slate-200 bg-white px-3 py-2 text-center font-mono text-base font-bold text-slate-800 outline-none focus:border-indigo-400"
						/>
						<span class="font-mono font-bold text-slate-400">分</span>
						<input
							v-model.number="timerSetupSeconds"
							type="number"
							min="0"
							max="59"
							class="w-20 rounded-xl border border-slate-200 bg-white px-3 py-2 text-center font-mono text-base font-bold text-slate-800 outline-none focus:border-indigo-400"
						/>
						<span class="font-mono font-bold text-slate-400">秒</span>
					</div>
					<div class="flex flex-wrap gap-1.5">
						<button
							v-for="m in [1, 3, 5, 10, 15]"
							:key="m"
							type="button"
							@click="timerSetupMinutes = m; timerSetupSeconds = 0"
							class="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-bold text-slate-600 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-600 cursor-pointer"
						>{{ m }} 分钟</button>
					</div>
				</div>
				<button type="button" @click="confirmStartTimer" class="af-room-primary-btn w-full rounded-2xl py-2.5 text-xs font-bold cursor-pointer">
					悬挂倒计时吊钟
				</button>
			</div>
		</div>

		<!-- 2. Custom Dot-Vote Setup Modal -->
		<div
			v-if="showDotVoteSetup"
			class="fixed inset-0 z-95 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-xs"
			@click.self="showDotVoteSetup = false"
		>
			<div class="af-room-popover af-room-ribbon-bar w-full max-w-sm rounded-3xl p-5 pt-5.5 flex flex-col gap-4">
				<div class="flex items-center justify-between">
					<div class="flex items-center gap-2.5">
						<span class="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
							<CircleDot class="w-4 h-4" />
						</span>
						<h3 class="text-sm font-extrabold text-slate-800">发起圆点投票</h3>
					</div>
					<button type="button" @click="showDotVoteSetup = false" class="h-7 w-7 rounded-xl text-slate-400 hover:bg-slate-100 flex items-center justify-center cursor-pointer">
						<X class="w-4 h-4" />
					</button>
				</div>
				<div>
					<label class="block text-xs font-bold text-slate-600 mb-1.5">投票主题（将悬挂在画布顶部）</label>
					<input
						v-model="dotVoteSetupTopic"
						maxlength="64"
						placeholder="例如：选出最赞的三个方案"
						class="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:border-indigo-400"
					/>
				</div>
				<div>
					<div class="flex items-center justify-between mb-1.5">
						<label class="text-xs font-bold text-slate-600">每人可用票数</label>
						<span class="font-mono text-xs font-extrabold text-indigo-600">{{ dotVoteSetupMax }} 票</span>
					</div>
					<div class="grid grid-cols-5 gap-1.5">
						<button
							v-for="n in [1, 2, 3, 5, 8]"
							:key="n"
							type="button"
							@click="dotVoteSetupMax = n"
							class="rounded-xl border py-1.5 font-mono text-xs font-bold cursor-pointer"
							:class="dotVoteSetupMax === n ? 'border-indigo-500 bg-indigo-600 text-white' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'"
						>{{ n }} 票</button>
					</div>
				</div>
				<button type="button" @click="confirmStartDotVote" class="af-room-primary-btn w-full rounded-2xl py-2.5 text-xs font-bold cursor-pointer">
					发起投票并在工具栏启用投票工具
				</button>
			</div>
		</div>

		<!-- 3. Redesigned Option Poll Setup Modal with Per-Option Custom Color Pickers -->
		<div
			v-if="showPollSetup"
			class="fixed inset-0 z-95 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-xs"
			@click.self="showPollSetup = false; activeColorPickerIdx = null"
		>
			<div class="af-room-popover af-room-ribbon-bar w-full max-w-md rounded-3xl p-5 pt-5.5 flex flex-col gap-4 shadow-2xl">
				<div class="flex items-center justify-between gap-3">
					<div class="flex items-center gap-3">
						<span class="flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500 via-violet-500 to-fuchsia-500 text-white shadow-sm">
							<BarChart3 class="w-5 h-5" />
						</span>
						<div>
							<h3 class="text-base font-extrabold tracking-tight text-slate-900">发起选项投票</h3>
							<p class="text-[11px] text-slate-400">盲投锁定 · 为每个选项自定义专属进度条色彩</p>
						</div>
					</div>
					<button
						type="button"
						@click="showPollSetup = false; activeColorPickerIdx = null"
						class="h-8 w-8 rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-600 flex items-center justify-center transition-colors cursor-pointer"
					>
						<X class="w-4 h-4" />
					</button>
				</div>

				<div class="rounded-2xl bg-slate-50/85 border border-slate-200/70 p-3">
					<label class="block text-[11px] font-bold text-slate-500 mb-1.5">投票主题</label>
					<input
						v-model="pollSetupTopic"
						maxlength="64"
						placeholder="例如：下周分享会选哪个主题？"
						class="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-bold text-slate-800 outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-500/10 transition-all"
					/>
				</div>

				<div class="flex flex-col gap-2">
					<div class="flex items-center justify-between px-0.5">
						<span class="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600">
							<Palette class="w-3.5 h-3.5 text-indigo-500" />
							候选选项与专属配色（{{ pollSetupOptions.length }}/6）
						</span>
						<button
							v-if="pollSetupOptions.length < 6"
							type="button"
							@click="addPollOption"
							class="inline-flex items-center gap-1 rounded-lg bg-indigo-50 px-2.5 py-1 text-[11px] font-bold text-indigo-600 hover:bg-indigo-100 transition-colors cursor-pointer"
						>
							<Plus class="w-3 h-3" /> 添加选项
						</button>
					</div>

					<div class="flex flex-col gap-2 max-h-60 overflow-y-auto pr-0.5">
						<div
							v-for="(opt, idx) in pollSetupOptions"
							:key="idx"
							class="rounded-2xl border bg-white/95 p-2 transition-all"
							:style="{ borderColor: hexToRgba(opt.color, 0.35) }"
						>
							<div class="flex items-center gap-2">
								<button
									type="button"
									:title="'选择选项 ' + String.fromCharCode(65 + idx) + ' 颜色'"
									@click="activeColorPickerIdx = activeColorPickerIdx === idx ? null : idx"
									class="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl font-mono text-xs font-extrabold text-white shadow-xs transition-transform hover:scale-105 cursor-pointer"
									:style="{ backgroundColor: opt.color }"
								>
									{{ String.fromCharCode(65 + idx) }}
								</button>
								<input
									v-model="opt.label"
									maxlength="40"
									:placeholder="`选项 ${String.fromCharCode(65 + idx)}`"
									class="flex-1 bg-transparent px-1 py-1 text-xs font-semibold text-slate-800 outline-none placeholder:text-slate-400"
								/>
								<button
									type="button"
									@click="activeColorPickerIdx = activeColorPickerIdx === idx ? null : idx"
									class="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 border-white shadow-xs ring-1 ring-slate-200 transition-transform hover:scale-110 cursor-pointer"
									:style="{ backgroundColor: opt.color }"
									aria-label="切换选项颜色"
								></button>
								<button
									v-if="pollSetupOptions.length > 2"
									type="button"
									@click="removePollOption(idx)"
									class="h-7 w-7 shrink-0 rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-500 flex items-center justify-center transition-colors cursor-pointer"
								>
									<Trash2 class="w-3.5 h-3.5" />
								</button>
							</div>
							<!-- Inline color swatch picker -->
							<div v-if="activeColorPickerIdx === idx" class="mt-2 pt-2 border-t border-slate-100 flex items-center gap-1.5 px-1">
								<span class="text-[10px] font-semibold text-slate-400 mr-1">配色</span>
								<button
									v-for="swatch in POLL_COLOR_SWATCHES"
									:key="swatch"
									type="button"
									@click="setPollOptionColor(idx, swatch)"
									class="h-5 w-5 rounded-full transition-transform hover:scale-115 cursor-pointer flex items-center justify-center"
									:style="{ backgroundColor: swatch }"
									:class="opt.color === swatch ? 'ring-2 ring-offset-1 ring-slate-700 scale-110' : ''"
								>
									<Check v-if="opt.color === swatch" class="w-3 h-3 text-white" />
								</button>
							</div>
						</div>
					</div>
				</div>

				<button type="button" @click="confirmStartPoll" class="af-room-primary-btn w-full rounded-2xl py-3 text-xs font-bold shadow-md cursor-pointer">
					悬挂顶部投票（投后锁定并揭晓比例）
				</button>
			</div>
		</div>
	</Teleport>
</template>
