<script setup lang="ts">
	import { computed, onUnmounted, ref, watch } from "vue";
	import {
		Eraser,
		Flashlight,
		Keyboard,
		Maximize,
		MessageCircle,
		Palette,
		Pencil,
		RotateCcw,
		RotateCw,
		Sparkles,
		Trophy,
		Volume2,
		VolumeX,
		X,
	} from "lucide-vue-next";

	const props = defineProps<{
		visible: boolean;
		onClose: () => void;
	}>();

	const pressedKeys = ref<Set<string>>(new Set());
	const discoveredIds = ref<Set<string>>(new Set());
	const lastTriggeredLabel = ref<string>("");
	const comboCount = ref(0);
	const soundEnabled = ref(true);

	let audioCtx: AudioContext | null = null;
	const playThockSound = (pitch = 1) => {
		if (!soundEnabled.value || typeof window === "undefined") return;
		try {
			const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
			if (!Ctor) return;
			audioCtx ??= new Ctor();
			if (audioCtx.state === "suspended") void audioCtx.resume();
			const now = audioCtx.currentTime;
			const osc = audioCtx.createOscillator();
			const gain = audioCtx.createGain();
			osc.type = "triangle";
			osc.frequency.setValueAtTime(220 * pitch, now);
			osc.frequency.exponentialRampToValueAtTime(75, now + 0.045);
			gain.gain.setValueAtTime(0.09, now);
			gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
			osc.connect(gain);
			gain.connect(audioCtx.destination);
			osc.start(now);
			osc.stop(now + 0.055);
		} catch {
			// Ignore audio errors on restricted environments
		}
	};

	const ALL_SHORTCUTS = [
		{ id: "pen", group: "tool", label: "画笔工具", desc: "切换或调节笔迹", keys: ["p"], display: ["P"], icon: Pencil, tone: "bg-indigo-50 text-indigo-600 border-indigo-200/70", accent: "#6366f1" },
		{ id: "eraser", group: "tool", label: "橡皮擦", desc: "局部/整体擦除", keys: ["e"], display: ["E"], icon: Eraser, tone: "bg-pink-50 text-pink-600 border-pink-200/70", accent: "#ec4899" },
		{ id: "palette", group: "tool", label: "调色盘", desc: "展开工作室色板", keys: ["c"], display: ["C"], icon: Palette, tone: "bg-amber-50 text-amber-600 border-amber-200/70", accent: "#f59e0b" },
		{ id: "chat", group: "tool", label: "光标气泡", desc: "随手打字互动", keys: ["/"], display: ["/"], icon: MessageCircle, tone: "bg-teal-50 text-teal-600 border-teal-200/70", accent: "#14b8a6" },
		{ id: "fullscreen", group: "canvas", label: "全屏专注", desc: "沉浸式白板画布", keys: ["f"], display: ["F"], icon: Maximize, tone: "bg-sky-50 text-sky-600 border-sky-200/70", accent: "#0ea5e9" },
		{ id: "spotlight-esc", group: "canvas", label: "退出聚光灯", desc: "柔和收起遮罩", keys: ["escape"], display: ["Esc"], icon: Flashlight, tone: "bg-purple-50 text-purple-600 border-purple-200/70", accent: "#a855f7" },
		{ id: "undo", group: "canvas", label: "撤销一步", desc: "回退上次绘制", keys: ["ctrl", "z"], display: ["Ctrl", "Z"], icon: RotateCcw, tone: "bg-violet-50 text-violet-600 border-violet-200/70", accent: "#8b5cf6" },
		{ id: "redo", group: "canvas", label: "重做一步", desc: "恢复已撤销操作", keys: ["ctrl", "y"], display: ["Ctrl", "Y"], icon: RotateCw, tone: "bg-emerald-50 text-emerald-600 border-emerald-200/70", accent: "#10b981" },
	] as const;

	const KEYBOARD_ROW_TOP = [
		{ code: "escape", label: "Esc", width: "w-13", highlight: "spotlight-esc" },
		{ code: "e", label: "E", width: "w-11", highlight: "eraser" },
		{ code: "y", label: "Y", width: "w-11", highlight: "redo" },
		{ code: "p", label: "P", width: "w-11", highlight: "pen" },
		{ code: "f", label: "F", width: "w-11", highlight: "fullscreen" },
	] as const;

	const KEYBOARD_ROW_BOTTOM = [
		{ code: "ctrl", label: "Ctrl", width: "w-14", highlight: "undo" },
		{ code: "z", label: "Z", width: "w-11", highlight: "undo" },
		{ code: "c", label: "C", width: "w-11", highlight: "palette" },
		{ code: "/", label: "/", width: "w-11", highlight: "chat" },
	] as const;

	const toolShortcuts = computed(() => ALL_SHORTCUTS.filter((s) => s.group === "tool"));
	const canvasShortcuts = computed(() => ALL_SHORTCUTS.filter((s) => s.group === "canvas"));
	const discoveredCount = computed(() => discoveredIds.value.size);
	const allDiscovered = computed(() => discoveredCount.value >= ALL_SHORTCUTS.length);

	const normalizeKey = (e: KeyboardEvent) => {
		const k = e.key.toLowerCase();
		if (k === "control" || k === "meta") return "ctrl";
		return k;
	};

	const recordMatches = (keysSet: Set<string>) => {
		for (const item of ALL_SHORTCUTS) {
			if (item.keys.every((k) => keysSet.has(k))) {
				if (!discoveredIds.value.has(item.id)) {
					const nextDiscovered = new Set(discoveredIds.value);
					nextDiscovered.add(item.id);
					discoveredIds.value = nextDiscovered;
				}
				lastTriggeredLabel.value = `${item.display.join(" + ")} · ${item.label}`;
				comboCount.value += 1;
				return true;
			}
		}
		return false;
	};

	const onKeyDown = (e: KeyboardEvent) => {
		if (!props.visible) return;
		const k = normalizeKey(e);
		if (k === "escape" && !pressedKeys.value.has("escape")) {
			// Allow pressing Esc once to test the keycap, without accidentally closing immediately if they want to play,
			// or close only via close button/backdrop.
			e.preventDefault();
		}
		const next = new Set(pressedKeys.value);
		const isNew = !next.has(k);
		next.add(k);
		if (e.ctrlKey || e.metaKey) next.add("ctrl");
		pressedKeys.value = next;
		if (isNew) {
			const matched = recordMatches(next);
			playThockSound(matched ? 1.25 : 0.92);
		}
	};

	const onKeyUp = (e: KeyboardEvent) => {
		const k = normalizeKey(e);
		const next = new Set(pressedKeys.value);
		next.delete(k);
		if (!e.ctrlKey && !e.metaKey) next.delete("ctrl");
		pressedKeys.value = next;
	};

	const onBlur = () => {
		pressedKeys.value = new Set();
	};

	const isPressed = (keys: readonly string[]) => keys.every((k) => pressedKeys.value.has(k));

	const pulseKey = (keys: readonly string[]) => {
		const next = new Set(pressedKeys.value);
		keys.forEach((k) => next.add(k));
		pressedKeys.value = next;
		const matched = recordMatches(next);
		playThockSound(matched ? 1.25 : 1.0);
		setTimeout(() => {
			const cleared = new Set(pressedKeys.value);
			keys.forEach((k) => cleared.delete(k));
			pressedKeys.value = cleared;
		}, 240);
	};

	const attachListeners = () => {
		window.addEventListener("keydown", onKeyDown);
		window.addEventListener("keyup", onKeyUp);
		window.addEventListener("blur", onBlur);
	};

	const detachListeners = () => {
		window.removeEventListener("keydown", onKeyDown);
		window.removeEventListener("keyup", onKeyUp);
		window.removeEventListener("blur", onBlur);
		pressedKeys.value = new Set();
	};

	watch(
		() => props.visible,
		(open) => {
			if (open) attachListeners();
			else detachListeners();
		},
		{ immediate: true }
	);

	onUnmounted(detachListeners);
</script>

<template>
	<transition
		enter-active-class="transition duration-250 ease-out"
		enter-from-class="opacity-0"
		enter-to-class="opacity-100"
		leave-active-class="transition duration-180 ease-in"
		leave-from-class="opacity-100"
		leave-to-class="opacity-0"
	>
		<div
			v-if="props.visible"
			class="fixed inset-0 z-90 bg-slate-900/35 backdrop-blur-sm flex items-center justify-center p-4 sm:p-6"
			@click.self="props.onClose"
		>
			<div class="relative af-room-popover af-room-ribbon-bar rounded-3xl w-full max-w-2xl max-h-[88vh] overflow-y-auto scrollbar-hide shadow-2xl">
				<!-- Sticky Header -->
				<div class="sticky top-0 z-10 flex justify-between items-center gap-3 px-6 py-4 bg-white/92 backdrop-blur-xl border-b border-slate-100">
					<div class="flex items-center gap-3">
						<div class="w-10 h-10 rounded-2xl bg-gradient-to-br from-indigo-500 via-violet-500 to-fuchsia-500 text-white flex items-center justify-center shrink-0 shadow-sm">
							<Keyboard class="w-5 h-5" />
						</div>
						<div>
							<h3 class="text-base font-extrabold text-slate-900 tracking-tight">机械键盘 · 快捷指令桌垫</h3>
							<p class="text-xs text-slate-400 mt-0.5">敲击真实键盘或点按下方立体键帽，解锁全部画室捷径</p>
						</div>
					</div>
					<div class="flex items-center gap-2">
						<button
							type="button"
							@click="soundEnabled = !soundEnabled"
							:title="soundEnabled ? '关闭机械按键音' : '开启机械按键音'"
							class="h-8 px-2.5 rounded-xl border text-[11px] font-bold flex items-center gap-1 transition-colors cursor-pointer"
							:class="soundEnabled ? 'border-indigo-200 bg-indigo-50 text-indigo-600' : 'border-slate-200 bg-slate-50 text-slate-400'"
						>
							<Volume2 v-if="soundEnabled" class="w-3.5 h-3.5" />
							<VolumeX v-else class="w-3.5 h-3.5" />
							<span>{{ soundEnabled ? "轴体音" : "静音" }}</span>
						</button>
						<button
							type="button"
							@click="props.onClose"
							aria-label="关闭快捷键面板"
							class="w-8 h-8 rounded-full hover:bg-slate-100 text-slate-400 hover:text-slate-600 flex items-center justify-center transition-colors cursor-pointer shrink-0"
						>
							<X class="w-4 h-4" />
						</button>
					</div>
				</div>

				<!-- Interactive Tactile Mechanical Keypad Playground -->
				<div class="px-6 pt-5 pb-3">
					<div class="rounded-3xl bg-gradient-to-b from-slate-100/95 to-slate-200/65 border border-slate-200/90 p-4 shadow-inner">
						<div class="flex items-center justify-between mb-3 px-1">
							<div class="flex items-center gap-2">
								<span class="w-2 h-2 rounded-full" :class="comboCount > 0 ? 'bg-emerald-500 animate-pulse' : 'bg-slate-300'"></span>
								<span class="text-[11px] font-bold text-slate-600">
									{{ lastTriggeredLabel || "试着按下 P / E / C / Ctrl+Z…" }}
								</span>
							</div>
							<div
								class="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-mono font-extrabold transition-all"
								:class="allDiscovered ? 'bg-amber-100 text-amber-700 border border-amber-300/80' : 'bg-white/90 text-indigo-600 border border-slate-200/80'"
							>
								<Trophy v-if="allDiscovered" class="w-3 h-3 text-amber-500" />
								<Sparkles v-else class="w-3 h-3 text-indigo-400" />
								<span>{{ allDiscovered ? "全键位大师!" : `已解锁 ${discoveredCount}/${ALL_SHORTCUTS.length}` }}</span>
							</div>
						</div>

						<!-- 3D Sculpted Keycap Rows -->
						<div class="flex flex-col items-center gap-2.5 py-1">
							<div class="flex items-center justify-center gap-2 flex-wrap">
								<button
									v-for="k in KEYBOARD_ROW_TOP"
									:key="k.code"
									type="button"
									@click="pulseKey([k.code])"
									class="af-keycap h-11 rounded-2xl font-mono text-xs font-extrabold flex flex-col items-center justify-center select-none cursor-pointer transition-all duration-75"
									:class="[
										k.width,
										pressedKeys.has(k.code)
											? 'bg-indigo-600 text-white border border-indigo-700 translate-y-[3px] shadow-none'
											: discoveredIds.has(k.highlight)
												? 'bg-white text-indigo-700 border border-indigo-200 border-b-[4px] border-b-indigo-300 shadow-sm hover:-translate-y-0.5'
												: 'bg-white text-slate-700 border border-slate-200 border-b-[4px] border-b-slate-300 shadow-sm hover:-translate-y-0.5',
									]"
								>
									<span>{{ k.label }}</span>
								</button>
							</div>
							<div class="flex items-center justify-center gap-2 flex-wrap">
								<button
									v-for="k in KEYBOARD_ROW_BOTTOM"
									:key="k.code"
									type="button"
									@click="pulseKey(k.code === 'z' ? ['ctrl', 'z'] : [k.code])"
									class="af-keycap h-11 rounded-2xl font-mono text-xs font-extrabold flex flex-col items-center justify-center select-none cursor-pointer transition-all duration-75"
									:class="[
										k.width,
										pressedKeys.has(k.code)
											? 'bg-indigo-600 text-white border border-indigo-700 translate-y-[3px] shadow-none'
											: discoveredIds.has(k.highlight)
												? 'bg-white text-indigo-700 border border-indigo-200 border-b-[4px] border-b-indigo-300 shadow-sm hover:-translate-y-0.5'
												: 'bg-white text-slate-700 border border-slate-200 border-b-[4px] border-b-slate-300 shadow-sm hover:-translate-y-0.5',
									]"
								>
									<span>{{ k.label }}</span>
								</button>
							</div>
						</div>
					</div>
				</div>

				<!-- Categorized Shortcut Cards -->
				<div class="px-6 py-4 space-y-5">
					<div>
						<div class="text-[11px] font-extrabold uppercase tracking-widest text-slate-400 mb-2.5 px-1">
							创作与互动
						</div>
						<div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
							<button
								v-for="item in toolShortcuts"
								:key="item.id"
								type="button"
								@click="pulseKey(item.keys)"
								class="p-3 rounded-2xl border text-left transition-all cursor-pointer select-none flex flex-col justify-between gap-2.5"
								:class="
									isPressed(item.keys)
										? 'bg-indigo-50 border-indigo-400 shadow-md scale-[0.97]'
										: discoveredIds.has(item.id)
											? 'bg-white border-indigo-200/80 shadow-2xs'
											: 'bg-slate-50/75 border-slate-200/70 hover:bg-white hover:border-indigo-200'
								"
							>
								<div class="flex items-center justify-between gap-1.5">
									<span class="w-7 h-7 rounded-xl border flex items-center justify-center shrink-0" :class="item.tone">
										<component :is="item.icon" class="w-3.5 h-3.5" />
									</span>
									<div class="flex items-center gap-1">
										<kbd
											v-for="(label, idx) in item.display"
											:key="label"
											class="inline-flex items-center justify-center min-w-6 h-6 px-1.5 rounded-lg font-mono text-[10px] font-extrabold border"
											:class="
												pressedKeys.has(item.keys[idx] ?? '')
													? 'bg-indigo-600 text-white border-indigo-700'
													: 'bg-white text-slate-700 border-slate-200 border-b-2 border-b-slate-300'
											"
										>
											{{ label }}
										</kbd>
									</div>
								</div>
								<div>
									<div class="font-bold text-slate-800 text-xs">{{ item.label }}</div>
									<div class="text-[10px] text-slate-400 mt-0.5">{{ item.desc }}</div>
								</div>
							</button>
						</div>
					</div>

					<div>
						<div class="text-[11px] font-extrabold uppercase tracking-widest text-slate-400 mb-2.5 px-1">
							画布与历史
						</div>
						<div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
							<button
								v-for="item in canvasShortcuts"
								:key="item.id"
								type="button"
								@click="pulseKey(item.keys)"
								class="p-3 rounded-2xl border text-left transition-all cursor-pointer select-none flex flex-col justify-between gap-2.5"
								:class="
									isPressed(item.keys)
										? 'bg-indigo-50 border-indigo-400 shadow-md scale-[0.97]'
										: discoveredIds.has(item.id)
											? 'bg-white border-indigo-200/80 shadow-2xs'
											: 'bg-slate-50/75 border-slate-200/70 hover:bg-white hover:border-indigo-200'
								"
							>
								<div class="flex items-center justify-between gap-1.5">
									<span class="w-7 h-7 rounded-xl border flex items-center justify-center shrink-0" :class="item.tone">
										<component :is="item.icon" class="w-3.5 h-3.5" />
									</span>
									<div class="flex items-center gap-0.5">
										<kbd
											v-for="(label, idx) in item.display"
											:key="label"
											class="inline-flex items-center justify-center min-w-5 h-6 px-1.5 rounded-lg font-mono text-[10px] font-extrabold border"
											:class="
												pressedKeys.has(item.keys[idx] ?? '')
													? 'bg-indigo-600 text-white border-indigo-700'
													: 'bg-white text-slate-700 border-slate-200 border-b-2 border-b-slate-300'
											"
										>
											{{ label }}
										</kbd>
									</div>
								</div>
								<div>
									<div class="font-bold text-slate-800 text-xs">{{ item.label }}</div>
									<div class="text-[10px] text-slate-400 mt-0.5">{{ item.desc }}</div>
								</div>
							</button>
						</div>
					</div>
				</div>

				<!-- Footer -->
				<div class="px-6 py-3.5 bg-slate-50/85 border-t border-slate-100 flex items-center justify-between gap-3">
					<span class="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-400">
						<Sparkles class="w-3.5 h-3.5 text-indigo-400" />
						<span>点击键帽或敲击键盘即可实时试手（连击 {{ comboCount }} 次）</span>
					</span>
					<button
						type="button"
						@click="props.onClose"
						class="af-room-primary-btn px-5 py-2 rounded-xl text-xs font-bold cursor-pointer"
					>
						开始创作
					</button>
				</div>
			</div>
		</div>
	</transition>
</template>
