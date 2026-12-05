<script setup lang="ts">
	import { computed, onMounted, onUnmounted, ref } from "vue";
	import { Check, ChevronDown, Clock, Link2, Ticket, X } from "lucide-vue-next";
	import axios from "axios";
	import { toast } from "vue-sonner";
	import { apiUrl } from "../config/endpoints";

	const props = defineProps<{ roomId: string; token: string }>();
	const emit = defineEmits<{ close: [] }>();

	const DURATION_OPTIONS = [
		{ value: 1, label: "1 小时", desc: "临时快速协作" },
		{ value: 24, label: "1 天", desc: "推荐默认时长" },
		{ value: 168, label: "7 天", desc: "适合周内讨论" },
		{ value: 720, label: "30 天", desc: "长期固定画室" },
	] as const;

	const hours = ref<number>(24);
	const dropdownOpen = ref(false);
	const dropdownRef = ref<HTMLElement | null>(null);
	const dropdownMenuRef = ref<HTMLElement | null>(null);
	const dropdownStyle = ref<{ left: string; top: string }>({ left: "0px", top: "0px" });
	const invites = ref<{ id: string; expiresAt: number; createdAt: number }[]>([]);
	const headers = () => ({ Authorization: `Bearer ${props.token}` });

	const formattedRoomId = computed(() => {
		const raw = (props.roomId || "").trim();
		return raw.length === 6 ? `${raw.slice(0, 3)}·${raw.slice(3)}` : raw;
	});

	const selectedDurationLabel = computed(
		() => DURATION_OPTIONS.find((o) => o.value === hours.value)?.label ?? "1 天"
	);

	const toggleDropdown = () => {
		if (dropdownOpen.value) {
			dropdownOpen.value = false;
			return;
		}
		const rect = dropdownRef.value?.getBoundingClientRect();
		if (rect) {
			dropdownStyle.value = {
				left: `${rect.left}px`,
				top: `${rect.bottom + 6}px`,
			};
		}
		dropdownOpen.value = true;
	};

	const selectDuration = (value: number) => {
		hours.value = value;
		dropdownOpen.value = false;
	};

	const onDocPointerDown = (e: PointerEvent) => {
		if (!dropdownOpen.value) return;
		const target = e.target as Node;
		if (dropdownRef.value?.contains(target) || dropdownMenuRef.value?.contains(target)) {
			return;
		}
		dropdownOpen.value = false;
	};

	async function load() {
		try {
			invites.value = (await axios.get(apiUrl("/room-invites"), { headers: headers() })).data.data;
		} catch {
			toast.error("无法获取邀请列表");
		}
	}
	async function create() {
		try {
			const data = (
				await axios.get(
					apiUrl(`/generate-share-token?roomId=${encodeURIComponent(props.roomId)}&hours=${hours.value}`),
					{ headers: headers() }
				)
			).data.data;
			await navigator.clipboard.writeText(`${window.location.origin}/invite/${data.inviteToken}`);
			toast.success("邀请链接已复制");
			await load();
		} catch {
			toast.error("创建邀请失败");
		}
	}
	async function revoke(id: string) {
		try {
			await axios.post(apiUrl("/room-invites/revoke"), { id }, { headers: headers() });
			await load();
		} catch {
			toast.error("撤销失败");
		}
	}

	onMounted(() => {
		void load();
		document.addEventListener("pointerdown", onDocPointerDown, true);
	});
	onUnmounted(() => {
		document.removeEventListener("pointerdown", onDocPointerDown, true);
	});
</script>

<template>
	<div class="fixed inset-0 z-80 flex items-center justify-center bg-slate-900/35 backdrop-blur-sm p-4" @click.self="emit('close')">
		<section class="relative af-room-popover af-room-ribbon-bar w-full max-w-md rounded-3xl overflow-visible">
			<!-- Upper Boarding Pass Header -->
			<div class="px-6 pt-6 pb-5">
				<div class="flex items-start justify-between gap-3">
					<div>
						<div class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-indigo-50 border border-indigo-200/80 text-[10px] font-mono font-bold tracking-wider text-indigo-600 uppercase mb-2">
							<Ticket class="w-3 h-3" />
							<span>{{ formattedRoomId ? `STUDIO PASS · #${formattedRoomId}` : "STUDIO PASS" }}</span>
						</div>
						<h2 class="text-xl font-extrabold text-slate-900 tracking-tight">邀请协作</h2>
						<p class="mt-1 text-xs text-slate-500 leading-relaxed">签发可重复使用的协作通行证，加入时仍遵循房间权限设置。</p>
					</div>
					<button
						type="button"
						aria-label="关闭"
						class="w-8 h-8 rounded-full hover:bg-slate-100 text-slate-400 hover:text-slate-600 transition-colors cursor-pointer flex items-center justify-center shrink-0"
						@click="emit('close')"
					>
						<X class="w-4 h-4" />
					</button>
				</div>

				<div class="mt-5 flex gap-2">
					<!-- Custom Aevia Studio Duration Dropdown (Teleported so modal overflow never clips it) -->
					<div ref="dropdownRef" class="relative">
						<button
							type="button"
							aria-label="邀请有效期"
							:aria-expanded="dropdownOpen"
							@click="toggleDropdown"
							class="h-11 min-w-28 rounded-xl border px-3 text-xs font-bold flex items-center justify-between gap-2 transition-all cursor-pointer"
							:class="
								dropdownOpen
									? 'border-indigo-400 bg-white text-indigo-700 ring-4 ring-indigo-500/12'
									: 'border-slate-200 bg-slate-50/90 text-slate-700 hover:bg-white hover:border-slate-300'
							"
						>
							<span class="inline-flex items-center gap-1.5">
								<Clock class="w-3.5 h-3.5 text-slate-400" />
								<span>{{ selectedDurationLabel }}</span>
							</span>
							<ChevronDown
								class="w-3.5 h-3.5 text-slate-400 transition-transform duration-200"
								:class="{ 'rotate-180 text-indigo-500': dropdownOpen }"
							/>
						</button>

						<Teleport to="body">
							<transition
								enter-active-class="transition duration-150 ease-out"
								enter-from-class="opacity-0 translate-y-1 scale-95"
								enter-to-class="opacity-100 translate-y-0 scale-100"
								leave-active-class="transition duration-100 ease-in"
								leave-from-class="opacity-100 translate-y-0 scale-100"
								leave-to-class="opacity-0 translate-y-1 scale-95"
							>
								<div
									v-if="dropdownOpen"
									ref="dropdownMenuRef"
									role="listbox"
									:style="dropdownStyle"
									class="af-room-popover fixed z-95 w-44 rounded-2xl p-1.5 shadow-2xl flex flex-col gap-0.5"
								>
									<button
										v-for="opt in DURATION_OPTIONS"
										:key="opt.value"
										type="button"
										role="option"
										:aria-selected="hours === opt.value"
										@click="selectDuration(opt.value)"
										class="w-full rounded-xl px-2.5 py-2 text-left flex items-center justify-between gap-2 transition-colors cursor-pointer"
										:class="
											hours === opt.value
												? 'bg-indigo-50 text-indigo-700'
												: 'text-slate-700 hover:bg-slate-50'
										"
									>
										<div>
											<div class="text-xs font-bold leading-tight">{{ opt.label }}</div>
											<div class="text-[10px] text-slate-400 mt-0.5">{{ opt.desc }}</div>
										</div>
										<Check v-if="hours === opt.value" class="w-3.5 h-3.5 text-indigo-600 shrink-0" />
									</button>
								</div>
							</transition>
						</Teleport>
					</div>

					<button
						type="button"
						class="af-room-primary-btn flex-1 h-11 rounded-xl px-4 text-sm font-bold flex items-center justify-center gap-2 cursor-pointer"
						@click="create"
					>
						<Link2 class="w-4 h-4" />
						<span>创建并复制链接</span>
					</button>
				</div>
			</div>

			<!-- Perforated Ticket Tear Line -->
			<div class="relative flex items-center px-6 overflow-hidden">
				<span class="absolute -left-2.5 w-5 h-5 rounded-full bg-slate-900/18"></span>
				<div class="w-full border-t-2 border-dashed border-slate-200/90"></div>
				<span class="absolute -right-2.5 w-5 h-5 rounded-full bg-slate-900/18"></span>
			</div>

			<!-- Lower Stub: Active Passes -->
			<div class="px-6 py-5 bg-slate-50/75 rounded-b-3xl">
				<div class="flex items-center justify-between mb-3">
					<h3 class="text-xs font-extrabold uppercase tracking-wider text-slate-500">有效的通行证</h3>
					<span class="px-2 py-0.5 rounded-full bg-white border border-slate-200/80 text-[11px] font-mono font-bold text-slate-500 tabular-nums">
						{{ invites.length }}
					</span>
				</div>

				<div v-if="!invites.length" class="py-5 text-center rounded-2xl border border-dashed border-slate-200 bg-white/60 text-xs text-slate-400">
					暂无有效邀请，点击上方即可签发通行证
				</div>

				<div v-else class="space-y-2 max-h-48 overflow-y-auto scrollbar-hide">
					<div
						v-for="invite in invites"
						:key="invite.id"
						class="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-2xl bg-white border border-slate-200/75 shadow-2xs"
					>
						<div class="flex items-center gap-2.5 min-w-0">
							<span class="w-2 h-2 rounded-full bg-emerald-500 shrink-0"></span>
							<span class="text-xs font-medium text-slate-600 truncate tabular-nums">
								{{ new Date(invite.expiresAt * 1000).toLocaleString() }} 到期
							</span>
						</div>
						<button
							type="button"
							class="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200/70 text-xs font-bold text-rose-600 transition-colors cursor-pointer shrink-0"
							@click="revoke(invite.id)"
						>
							撤销
						</button>
					</div>
				</div>
			</div>
		</section>
	</div>
</template>
