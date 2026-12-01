<!-- File role: host-rendered ephemeral overlay for APG plugins (reaction spray brush, cursor chat, rainbow laser, clean spotlight, custom studio timer, dot voting, and option polls). -->
<script setup lang="ts">
	import { computed, nextTick, onMounted, onUnmounted, ref } from "vue";
	import {
		BarChart3,
		Check,
		CircleDot,
		Plus,
		Timer,
		Trash2,
		X,
	} from "lucide-vue-next";
	import type { ApgEphemeralPayload } from "../service/apgRuntime";

	type OverlayMode = "none" | "laser" | "spotlight" | "cursor-chat-input" | "dot-vote" | "reaction-brush";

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
		userId: string;
		userName: string;
		text: string;
		x: number;
		y: number;
		expiresAt: number;
	}

	interface StudioTimerState {
		label: string;
		endsAt: number;
		durationMs: number;
		celebrated: boolean;
	}

	interface DotVoteSession {
		active: boolean;
		topic: string;
		maxVotes: number;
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
		votes: Record<string, number>; // userId -> optionIndex
	}

	const VOTE_COLORS = ["#6366f1", "#ec4899", "#f59e0b", "#10b981", "#3b82f6", "#a855f7"] as const;
	const POLL_PALETTE = [
		{ bar: "bg-indigo-500/20", badge: "bg-indigo-100 text-indigo-700", text: "text-indigo-600", border: "border-indigo-400" },
		{ bar: "bg-pink-500/20", badge: "bg-pink-100 text-pink-700", text: "text-pink-600", border: "border-pink-400" },
		{ bar: "bg-amber-500/22", badge: "bg-amber-100 text-amber-700", text: "text-amber-600", border: "border-amber-400" },
		{ bar: "bg-emerald-500/20", badge: "bg-emerald-100 text-emerald-700", text: "text-emerald-600", border: "border-emerald-400" },
		{ bar: "bg-sky-500/20", badge: "bg-sky-100 text-sky-700", text: "text-sky-600", border: "border-sky-400" },
		{ bar: "bg-violet-500/20", badge: "bg-violet-100 text-violet-700", text: "text-violet-600", border: "border-violet-400" },
	] as const;
	const pickVoteColor = (uid: string) => {
		let hash = 0;
		for (let i = 0; i < uid.length; i += 1) hash = (hash * 31 + uid.charCodeAt(i)) | 0;
		return VOTE_COLORS[Math.abs(hash) % VOTE_COLORS.length]!;
	};

	const props = defineProps<{
		userId: string;
		userName: string;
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
	const chatBubbles = ref<ChatBubble[]>([]);

	// Timer state + setup modal
	const studioTimer = ref<StudioTimerState | null>(null);
	const timerNowMs = ref(Date.now());
	const showTimerSetup = ref(false);
	const timerSetupTopic = ref("快闪头脑风暴");
	const timerSetupMinutes = ref(3);
	const timerSetupSeconds = ref(0);
	let timerInterval: ReturnType<typeof setInterval> | null = null;

	// Dot voting state + setup modal
	const dotVoteSession = ref<DotVoteSession>({ active: false, topic: "圆点投票", maxVotes: 3 });
	const voteDots = ref<VoteDot[]>([]);
	const showDotVoteSetup = ref(false);
	const dotVoteSetupTopic = ref("选出最赞的创意方案");
	const dotVoteSetupMax = ref(3);

	// Option Poll state + setup modal
	const pollSession = ref<PollSession | null>(null);
	const showPollSetup = ref(false);
	const pollSetupTopic = ref("大家更倾向哪个方案？");
	const pollSetupOptions = ref<string[]>(["方案 A", "方案 B", "方案 C"]);

	const particles: BurstParticle[] = [];
	const laserStrokes = new Map<string, LaserPoint[]>();
	let remoteSpotlight: { x: number; y: number; expiresAt: number } | null = null;
	let localSpotlightPos: { x: number; y: number } | null = null;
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
		activeMode.value === "reaction-brush"
	);

	const chatInputStyle = computed(() => {
		const maxW = typeof window !== "undefined" ? window.innerWidth : 1280;
		const maxH = typeof window !== "undefined" ? window.innerHeight : 720;
		return {
			left: `${Math.min(Math.max(24, props.cursorX || 320), maxW - 260)}px`,
			top: `${Math.min(Math.max(72, props.cursorY || 240), maxH - 96)}px`,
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
			return { index: idx, label, count, pct };
		});
	});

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

	const upsertBubble = (userId: string, userName: string, text: string, x: number, y: number, ttlMs = 3500) => {
		const trimmed = text.trim();
		const now = Date.now();
		if (!trimmed) {
			chatBubbles.value = chatBubbles.value.filter((b) => b.userId !== userId);
			return;
		}
		const next: ChatBubble = {
			userId,
			userName: userName || "协作者",
			text: trimmed.slice(0, 120),
			x,
			y,
			expiresAt: now + ttlMs,
		};
		chatBubbles.value = [...chatBubbles.value.filter((b) => b.userId !== userId), next];
		ensureLoop();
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
	};

	const startTimerLocal = (durationMs: number, label: string, endsAt = Date.now() + durationMs) => {
		studioTimer.value = { label: label || "协作倒计时", endsAt, durationMs, celebrated: false };
		timerNowMs.value = Date.now();
		stopTimerTick();
		timerInterval = setInterval(() => {
			timerNowMs.value = Date.now();
			if (studioTimer.value && timerNowMs.value >= studioTimer.value.endsAt && !studioTimer.value.celebrated) {
				studioTimer.value = { ...studioTimer.value, celebrated: true };
				spawnBurst(0.5, 0.14, "🎉", 12);
				spawnBurst(0.42, 0.16, "✨", 8);
				spawnBurst(0.58, 0.16, "🔔", 8);
				stopTimerTick();
			}
		}, 250);
	};

	const stopStudioTimer = (broadcast = true) => {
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
		startTimerLocal(durationMs, label, endsAt);
		props.onBroadcast({ kind: "studio-timer", action: "start", durationMs, label, endsAt, pageId: props.pageId });
	};

	const confirmStartDotVote = () => {
		const maxVotes = Math.max(1, Math.min(10, Math.round(dotVoteSetupMax.value)));
		const topic = dotVoteSetupTopic.value.trim().slice(0, 64) || "圆点投票";
		showDotVoteSetup.value = false;
		dotVoteSession.value = { active: true, topic, maxVotes };
		activeMode.value = "dot-vote";
		notifyDotVoteState();
		props.onBroadcast({ kind: "dot-vote", action: "start", maxVotes, topic, pageId: props.pageId });
	};

	const clearAllVotes = (broadcast = true) => {
		voteDots.value = voteDots.value.filter((d) => d.pageId !== props.pageId);
		dotVoteSession.value = { ...dotVoteSession.value, active: false };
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
		pollSetupOptions.value = [...pollSetupOptions.value, `选项 ${pollSetupOptions.value.length + 1}`];
	};

	const removePollOption = (idx: number) => {
		if (pollSetupOptions.value.length <= 2) return;
		pollSetupOptions.value = pollSetupOptions.value.filter((_, i) => i !== idx);
	};

	const confirmStartPoll = () => {
		const topic = pollSetupTopic.value.trim().slice(0, 64) || "团队选项投票";
		const options = pollSetupOptions.value.map((o) => o.trim().slice(0, 40)).filter(Boolean);
		if (options.length < 2) return;
		const id = `poll:${Date.now()}`;
		showPollSetup.value = false;
		pollSession.value = { id, topic, options, votes: {} };
		props.onBroadcast({ kind: "poll-vote", action: "start", pollId: id, topic, options, pageId: props.pageId });
	};

	const castPollVote = (optionIndex: number) => {
		if (!pollSession.value || hasVotedPoll.value) return;
		pollSession.value = {
			...pollSession.value,
			votes: { ...pollSession.value.votes, [props.userId]: optionIndex },
		};
		props.onBroadcast({
			kind: "poll-vote-cast",
			pollId: pollSession.value.id,
			optionIndex,
			pageId: props.pageId,
		});
	};

	const closePoll = (broadcast = true) => {
		pollSession.value = null;
		if (broadcast) {
			props.onBroadcast({ kind: "poll-vote", action: "clear", pageId: props.pageId });
		}
	};

	const drawFrame = (now: number) => {
		const canvas = canvasRef.value;
		let keepRunning = false;

		const wallNow = Date.now();
		if (chatBubbles.value.some((b) => b.expiresAt <= wallNow)) {
			chatBubbles.value = chatBubbles.value.filter((b) => b.expiresAt > wallNow);
		}
		if (chatBubbles.value.length > 0) keepRunning = true;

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

				// 1. Spotlight Mask + Crisp Clean White Ring (dark vignette mask, ZERO fuzzy shadow around the white ring)
				const spot =
					activeMode.value === "spotlight" && localSpotlightPos
						? localSpotlightPos
						: remoteSpotlight && remoteSpotlight.expiresAt > wallNow
							? remoteSpotlight
							: null;
				if (spot) {
					keepRunning = true;
					const sx = spot.x * w;
					const sy = spot.y * h;
					const radius = 92;

					// Dark spotlight backdrop with clean circular cutout
					ctx.save();
					ctx.beginPath();
					ctx.rect(0, 0, w, h);
					ctx.arc(sx, sy, radius, 0, Math.PI * 2, true);
					ctx.fillStyle = "rgba(15, 23, 42, 0.42)";
					ctx.fill("evenodd");

					// Crisp white ring with zero glow/shadow
					ctx.beginPath();
					ctx.arc(sx, sy, radius, 0, Math.PI * 2);
					ctx.strokeStyle = "rgba(255, 255, 255, 0.95)";
					ctx.lineWidth = 2.5;
					ctx.stroke();
					ctx.restore();
				}

				// 2. Rainbow Ephemeral Laser Trails (1.4s decay)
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
						const first = fresh[0]!;
						const last = fresh[fresh.length - 1]!;
						const grad = ctx.createLinearGradient(first.x * w, first.y * h, last.x * w, last.y * h);
						grad.addColorStop(0, "rgba(37, 99, 235, 0.15)");
						grad.addColorStop(0.35, "rgba(124, 58, 237, 0.72)");
						grad.addColorStop(0.7, "rgba(236, 72, 153, 0.92)");
						grad.addColorStop(1, "rgba(245, 158, 11, 1)");
						ctx.save();
						ctx.lineCap = "round";
						ctx.lineJoin = "round";
						for (let i = 1; i < fresh.length; i += 1) {
							const a = fresh[i - 1]!;
							const b = fresh[i]!;
							const age = (now - b.time) / laserTtl;
							const alpha = Math.max(0, 1 - age);
							ctx.beginPath();
							ctx.moveTo(a.x * w, a.y * h);
							ctx.lineTo(b.x * w, b.y * h);
							ctx.strokeStyle = grad;
							ctx.globalAlpha = alpha;
							ctx.lineWidth = Math.max(1.5, 7 * alpha);
							ctx.shadowColor = "rgba(236, 72, 153, 0.55)";
							ctx.shadowBlur = 12 * alpha;
							ctx.stroke();
						}
						ctx.restore();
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
			upsertBubble(props.userId, props.userName, payload.text, pos.x, pos.y, payload.ttlMs ?? 3500);
			props.onBroadcast({
				pluginId,
				kind: "cursor-chat",
				text: payload.text,
				ttlMs: payload.ttlMs ?? 3500,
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
			stopSpray();
			activeMode.value = payload.mode;
			notifyOverlayTool();
			if (payload.mode === "cursor-chat-input") {
				chatDraft.value = "";
				void nextTick(() => chatInputRef.value?.focus());
			} else if (payload.mode === "spotlight") {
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
			upsertBubble(senderId, senderName, data.text, x, y, typeof data.ttlMs === "number" ? data.ttlMs : 3500);
		} else if (data.kind === "laser-point" && typeof data.strokeId === "string") {
			appendLaserPoint(data.strokeId, x, y);
		} else if (data.kind === "spotlight-pos") {
			remoteSpotlight = { x, y, expiresAt: Date.now() + 2500 };
			ensureLoop();
		} else if (data.kind === "spotlight-clear") {
			remoteSpotlight = null;
			ensureLoop();
		} else if (data.kind === "studio-timer") {
			if (data.action === "stop") {
				stopStudioTimer(false);
			} else if (data.action === "start" && typeof data.durationMs === "number") {
				const endsAt = typeof data.endsAt === "number" ? data.endsAt : Date.now() + data.durationMs;
				startTimerLocal(data.durationMs, typeof data.label === "string" ? data.label : "协作倒计时", endsAt);
			}
		} else if (data.kind === "dot-vote") {
			if (data.action === "clear") {
				clearAllVotes(false);
			} else if (data.action === "start" && typeof data.maxVotes === "number") {
				dotVoteSession.value = {
					active: true,
					topic: typeof data.topic === "string" ? data.topic : "圆点投票",
					maxVotes: data.maxVotes,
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
				pollSession.value = {
					id: data.pollId,
					topic: data.topic,
					options: data.options.filter((o): o is string => typeof o === "string").slice(0, 6),
					votes: {},
				};
			}
		} else if (data.kind === "poll-vote-cast" && typeof data.pollId === "string" && typeof data.optionIndex === "number") {
			if (pollSession.value && pollSession.value.id === data.pollId) {
				pollSession.value = {
					...pollSession.value,
					votes: { ...pollSession.value.votes, [senderId]: data.optionIndex },
				};
			}
		}
	};

	const onOverlayPointerDown = (e: PointerEvent) => {
		if (props.onDismissMenus?.()) return;
		const pos = normalizedPos(e.clientX, e.clientY);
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

	const onChatInput = () => {
		const pos = normalizedPos(
			props.cursorX || window.innerWidth / 2,
			props.cursorY || window.innerHeight / 2
		);
		const now = performance.now();
		if (now - lastBroadcastAt > 120) {
			lastBroadcastAt = now;
			props.onBroadcast({ kind: "cursor-chat", text: chatDraft.value, ttlMs: 3500, x: pos.x, y: pos.y, pageId: props.pageId });
		}
	};

	const submitChat = () => {
		const text = chatDraft.value.trim();
		const pos = normalizedPos(
			props.cursorX || window.innerWidth / 2,
			props.cursorY || window.innerHeight / 2
		);
		if (text) {
			upsertBubble(props.userId, props.userName, text, pos.x, pos.y, 3500);
			props.onBroadcast({ kind: "cursor-chat", text, ttlMs: 3500, x: pos.x, y: pos.y, pageId: props.pageId });
		}
		chatDraft.value = "";
		activeMode.value = "none";
	};

	const onWindowKeyDown = (e: KeyboardEvent) => {
		if (e.key === "Escape") {
			if (showTimerSetup.value) { showTimerSetup.value = false; return; }
			if (showDotVoteSetup.value) { showDotVoteSetup.value = false; return; }
			if (showPollSetup.value) { showPollSetup.value = false; return; }
			if (activeMode.value === "cursor-chat-input") {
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
					class="pointer-events-auto af-room-island af-room-ribbon-bar rounded-2xl px-3.5 py-2 flex items-center gap-2.5 shadow-lg"
				>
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
						type="button"
						@click="clearAllVotes(true)"
						class="rounded-xl bg-rose-50 hover:bg-rose-100 px-2 py-1 text-[11px] font-bold text-rose-600 transition-colors cursor-pointer"
					>
						结束
					</button>
				</div>
			</transition>

			<!-- Top Option Poll Card (Blind Until Voted!) -->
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
					class="pointer-events-auto af-room-popover af-room-ribbon-bar w-80 max-w-[calc(100vw-2rem)] rounded-2xl p-3.5 pt-4 shadow-xl"
				>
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
							type="button"
							aria-label="结束选项投票"
							@click="closePoll(true)"
							class="inline-flex h-6 w-6 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600 cursor-pointer"
						>
							<X class="w-3.5 h-3.5" />
						</button>
					</div>
					<div class="flex flex-col gap-1.5">
						<button
							v-for="opt in pollOptionStats"
							:key="opt.index"
							type="button"
							:disabled="hasVotedPoll"
							@click="castPollVote(opt.index)"
							class="relative overflow-hidden rounded-xl border px-3 py-2 text-left transition-all"
							:class="[
								hasVotedPoll ? 'cursor-default' : 'cursor-pointer hover:border-indigo-300 hover:bg-slate-50 active:scale-[0.99]',
								myPollChoice === opt.index
									? POLL_PALETTE[opt.index % POLL_PALETTE.length]!.border + ' bg-white shadow-xs'
									: 'border-slate-200/80 bg-white/95',
							]"
						>
							<!-- Distinct vibrant progress bar per option ONLY revealed after user votes (and locked!) -->
							<div
								v-if="hasVotedPoll"
								class="absolute inset-y-0 left-0 transition-all duration-500"
								:class="POLL_PALETTE[opt.index % POLL_PALETTE.length]!.bar"
								:style="{ width: `${opt.pct}%` }"
							></div>
							<div class="relative flex items-center justify-between gap-2 text-xs">
								<span class="flex items-center gap-2 font-semibold text-slate-700 min-w-0">
									<span
										class="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md font-mono text-[10px] font-extrabold"
										:class="POLL_PALETTE[opt.index % POLL_PALETTE.length]!.badge"
									>
										<Check v-if="myPollChoice === opt.index" class="w-3 h-3" />
										<span v-else>{{ String.fromCharCode(65 + opt.index) }}</span>
									</span>
									<span class="truncate">{{ opt.label }}</span>
								</span>
								<span
									v-if="hasVotedPoll"
									class="shrink-0 font-mono text-[11px] font-extrabold tabular-nums"
									:class="POLL_PALETTE[opt.index % POLL_PALETTE.length]!.text"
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
			</transition>
		</div>

		<!-- Floating Cursor Chat Bubbles -->
		<div
			v-for="bubble in chatBubbles"
			:key="bubble.userId"
			class="fixed px-3 py-1.5 rounded-2xl rounded-tl-sm bg-slate-900/90 text-white text-xs font-medium shadow-lg backdrop-blur-md max-w-60 wrap-break-word transition-all duration-150"
			:style="{ left: `${bubble.x * 100}%`, top: `${bubble.y * 100}%`, transform: 'translate(14px, 14px)' }"
		>
			<div class="text-[10px] font-bold text-indigo-300 mb-0.5">{{ bubble.userName }}</div>
			<div>{{ bubble.text }}</div>
		</div>

		<!-- Live Inline Cursor Chat Input -->
		<div
			v-if="activeMode === 'cursor-chat-input'"
			class="fixed pointer-events-auto flex items-center gap-1.5 px-3 py-1.5 rounded-2xl rounded-tl-sm bg-white/95 border border-indigo-200 shadow-xl backdrop-blur-md"
			:style="chatInputStyle"
		>
			<input
				ref="chatInputRef"
				v-model="chatDraft"
				maxlength="120"
				placeholder="说点什么… (Enter 发送)"
				class="w-48 bg-transparent text-xs font-medium text-slate-800 outline-none placeholder:text-slate-400"
				@input="onChatInput"
				@keydown.enter.prevent="submitChat"
				@keydown.esc.prevent="exitMode"
			/>
			<button
				type="button"
				@click="exitMode"
				aria-label="关闭光标对话"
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

		<!-- 3. Option Poll Setup Modal -->
		<div
			v-if="showPollSetup"
			class="fixed inset-0 z-95 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-xs"
			@click.self="showPollSetup = false"
		>
			<div class="af-room-popover af-room-ribbon-bar w-full max-w-sm rounded-3xl p-5 pt-5.5 flex flex-col gap-3.5">
				<div class="flex items-center justify-between">
					<div class="flex items-center gap-2.5">
						<span class="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
							<BarChart3 class="w-4 h-4" />
						</span>
						<h3 class="text-sm font-extrabold text-slate-800">发起选项投票</h3>
					</div>
					<button type="button" @click="showPollSetup = false" class="h-7 w-7 rounded-xl text-slate-400 hover:bg-slate-100 flex items-center justify-center cursor-pointer">
						<X class="w-4 h-4" />
					</button>
				</div>
				<div>
					<label class="block text-xs font-bold text-slate-600 mb-1.5">投票主题</label>
					<input
						v-model="pollSetupTopic"
						maxlength="64"
						placeholder="例如：下周分享会选哪个主题？"
						class="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:border-indigo-400"
					/>
				</div>
				<div class="flex flex-col gap-1.5">
					<div class="flex items-center justify-between">
						<label class="text-xs font-bold text-slate-600">候选选项（2–6 个）</label>
						<button
							v-if="pollSetupOptions.length < 6"
							type="button"
							@click="addPollOption"
							class="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 hover:underline cursor-pointer"
						>
							<Plus class="w-3 h-3" /> 添加选项
						</button>
					</div>
					<div v-for="(_, idx) in pollSetupOptions" :key="idx" class="flex items-center gap-1.5">
						<input
							v-model="pollSetupOptions[idx]"
							maxlength="40"
							:placeholder="`选项 ${idx + 1}`"
							class="flex-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 outline-none focus:border-indigo-400"
						/>
						<button
							v-if="pollSetupOptions.length > 2"
							type="button"
							@click="removePollOption(idx)"
							class="h-7 w-7 rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-500 flex items-center justify-center cursor-pointer"
						>
							<Trash2 class="w-3.5 h-3.5" />
						</button>
					</div>
				</div>
				<button type="button" @click="confirmStartPoll" class="af-room-primary-btn w-full rounded-2xl py-2.5 text-xs font-bold cursor-pointer">
					发起顶部投票（投后揭晓比例）
				</button>
			</div>
		</div>
	</Teleport>
</template>
