<script setup lang="ts">
	import { onUnmounted, ref, watch } from "vue";
	import {
		Keyboard,
		X,
		Pencil,
		Eraser,
		Palette,
		Maximize,
		RotateCcw,
		RotateCw,
		Sparkles,
	} from "lucide-vue-next";

	const props = defineProps<{
		visible: boolean;
		onClose: () => void;
	}>();

	const pressedKeys = ref<Set<string>>(new Set());

	const normalizeKey = (e: KeyboardEvent) => {
		const k = e.key.toLowerCase();
		if (k === "control" || k === "meta") return "ctrl";
		return k;
	};

	const onKeyDown = (e: KeyboardEvent) => {
		if (!props.visible) return;
		const k = normalizeKey(e);
		const next = new Set(pressedKeys.value);
		next.add(k);
		if (e.ctrlKey || e.metaKey) next.add("ctrl");
		pressedKeys.value = next;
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

	const isPressed = (keys: string[]) => keys.every((k) => pressedKeys.value.has(k));

	const pulseKey = (keys: string[]) => {
		const next = new Set(pressedKeys.value);
		keys.forEach((k) => next.add(k));
		pressedKeys.value = next;
		setTimeout(() => {
			const cleared = new Set(pressedKeys.value);
			keys.forEach((k) => cleared.delete(k));
			pressedKeys.value = cleared;
		}, 260);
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
		{ immediate: true },
	);

	onUnmounted(detachListeners);

	const toolShortcuts = [
		{ id: "pen", label: "画笔工具", desc: "切换或微调画笔", keys: ["p"], display: ["P"], icon: Pencil, tone: "bg-indigo-50 text-indigo-600 border-indigo-100" },
		{ id: "eraser", label: "橡皮擦", desc: "擦除笔迹或清空", keys: ["e"], display: ["E"], icon: Eraser, tone: "bg-pink-50 text-pink-600 border-pink-100" },
		{ id: "palette", label: "调色盘", desc: "展开工作室色板", keys: ["c"], display: ["C"], icon: Palette, tone: "bg-amber-50 text-amber-600 border-amber-100" },
	];

	const canvasShortcuts = [
		{ id: "fullscreen", label: "全屏专注", desc: "沉浸式白板画布", keys: ["f"], display: ["F"], icon: Maximize, tone: "bg-sky-50 text-sky-600 border-sky-100" },
		{ id: "undo", label: "撤销一步", desc: "回退上次绘制", keys: ["ctrl", "z"], display: ["Ctrl", "Z"], icon: RotateCcw, tone: "bg-violet-50 text-violet-600 border-violet-100" },
		{ id: "redo", label: "重做一步", desc: "恢复已撤销操作", keys: ["ctrl", "y"], display: ["Ctrl", "Y"], icon: RotateCw, tone: "bg-emerald-50 text-emerald-600 border-emerald-100" },
	];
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
			<div
				class="relative af-room-popover af-room-ribbon-bar rounded-3xl w-full max-w-lg max-h-[86vh] overflow-y-auto scrollbar-hide"
			>
				<!-- Header -->
				<div class="sticky top-0 z-10 flex justify-between items-start px-5 sm:px-6 py-4 bg-white/92 backdrop-blur-xl border-b border-slate-100">
					<div class="flex items-center gap-3">
						<div class="w-9 h-9 rounded-2xl bg-indigo-50 border border-indigo-100 text-indigo-600 flex items-center justify-center shrink-0">
							<Keyboard class="w-5 h-5" />
						</div>
						<div>
							<h3 class="text-lg font-extrabold text-slate-900 tracking-tight">快捷指令桌垫</h3>
							<p class="text-xs text-slate-400 mt-0.5">直接按下真实键盘，试试实体键帽的实时反馈</p>
						</div>
					</div>
					<button
						type="button"
						@click="props.onClose"
						aria-label="关闭快捷键面板"
						class="w-8 h-8 rounded-full hover:bg-slate-100 text-slate-400 hover:text-slate-600 flex items-center justify-center transition-colors cursor-pointer shrink-0"
					>
						<X class="w-4 h-4" />
					</button>
				</div>

				<!-- Desk Mat Body -->
				<div class="p-5 sm:p-6 space-y-5">
					<!-- Group 1: Creative Tools -->
					<div>
						<div class="text-[11px] font-extrabold uppercase tracking-widest text-slate-400 mb-2.5 px-1">
							创作工具
						</div>
						<div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
							<div
								v-for="item in toolShortcuts"
								:key="item.id"
								@click="pulseKey(item.keys)"
								class="p-3 rounded-2xl border transition-all cursor-pointer select-none flex sm:flex-col justify-between items-center sm:items-stretch gap-2"
								:class="
									isPressed(item.keys)
										? 'bg-indigo-50/90 border-indigo-300 shadow-[0_8px_20px_-6px_rgba(79,70,229,0.28)] scale-[0.98]'
										: 'bg-slate-50/75 border-slate-200/70 hover:bg-white hover:border-indigo-200 hover:shadow-sm'
								"
							>
								<div class="flex items-center gap-2.5">
									<div class="w-7 h-7 rounded-xl border flex items-center justify-center shrink-0" :class="item.tone">
										<component :is="item.icon" class="w-3.5 h-3.5" />
									</div>
									<div>
										<div class="font-bold text-slate-800 text-xs">{{ item.label }}</div>
										<div class="text-[10px] text-slate-400 hidden sm:block">{{ item.desc }}</div>
									</div>
								</div>
								<div class="flex justify-end items-center gap-1 sm:mt-2">
									<kbd
										v-for="(label, idx) in item.display"
										:key="label"
										class="inline-flex items-center justify-center min-w-8 h-8 px-2.5 rounded-xl font-mono text-xs font-extrabold border transition-all"
										:class="
											pressedKeys.has(item.keys[idx] ?? '')
												? 'bg-indigo-600 text-white border-indigo-700 border-b translate-y-0.5 shadow-inner'
												: 'bg-white text-slate-700 border-slate-200 border-b-[3px] border-b-slate-300 shadow-2xs'
										"
									>
										{{ label }}
									</kbd>
								</div>
							</div>
						</div>
					</div>

					<!-- Group 2: Canvas Controls -->
					<div>
						<div class="text-[11px] font-extrabold uppercase tracking-widest text-slate-400 mb-2.5 px-1">
							画布操控
						</div>
						<div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
							<div
								v-for="item in canvasShortcuts"
								:key="item.id"
								@click="pulseKey(item.keys)"
								class="p-3 rounded-2xl border transition-all cursor-pointer select-none flex sm:flex-col justify-between items-center sm:items-stretch gap-2"
								:class="
									isPressed(item.keys)
										? 'bg-indigo-50/90 border-indigo-300 shadow-[0_8px_20px_-6px_rgba(79,70,229,0.28)] scale-[0.98]'
										: 'bg-slate-50/75 border-slate-200/70 hover:bg-white hover:border-indigo-200 hover:shadow-sm'
								"
							>
								<div class="flex items-center gap-2.5">
									<div class="w-7 h-7 rounded-xl border flex items-center justify-center shrink-0" :class="item.tone">
										<component :is="item.icon" class="w-3.5 h-3.5" />
									</div>
									<div>
										<div class="font-bold text-slate-800 text-xs">{{ item.label }}</div>
										<div class="text-[10px] text-slate-400 hidden sm:block">{{ item.desc }}</div>
									</div>
								</div>
								<div class="flex justify-end items-center gap-1 sm:mt-2">
									<kbd
										v-for="(label, idx) in item.display"
										:key="label"
										class="inline-flex items-center justify-center min-w-7 h-8 px-2 rounded-xl font-mono text-[11px] font-extrabold border transition-all"
										:class="
											pressedKeys.has(item.keys[idx] ?? '')
												? 'bg-indigo-600 text-white border-indigo-700 border-b translate-y-0.5 shadow-inner'
												: 'bg-white text-slate-700 border-slate-200 border-b-[3px] border-b-slate-300 shadow-2xs'
										"
									>
										{{ label }}
									</kbd>
								</div>
							</div>
						</div>
					</div>
				</div>

				<!-- Footer -->
				<div class="px-5 sm:px-6 py-3.5 bg-slate-50/85 border-t border-slate-100 flex items-center justify-between gap-3">
					<span class="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-400">
						<Sparkles class="w-3.5 h-3.5 text-indigo-400" />
						<span>点击任意键帽或按下键盘均可测试</span>
					</span>
					<button
						type="button"
						@click="props.onClose"
						class="af-room-primary-btn px-4 py-1.5 rounded-xl text-xs font-bold cursor-pointer"
					>
						我知道了
					</button>
				</div>
			</div>
		</div>
	</transition>
</template>
