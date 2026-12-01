<script setup lang="ts">
	import { computed, onMounted, ref } from "vue";
	import { Link2, Ticket, Clock, X } from "lucide-vue-next";
	import axios from "axios";
	import { toast } from "vue-sonner";
	import { apiUrl } from "../config/endpoints";

	const props = defineProps<{ roomId: string; token: string }>();
	const emit = defineEmits<{ close: [] }>();
	const hours = ref(24);
	const invites = ref<{ id: string; expiresAt: number; createdAt: number }[]>([]);
	const headers = () => ({ Authorization: `Bearer ${props.token}` });
	const formattedRoomId = computed(() => {
		const raw = (props.roomId || "").trim();
		return raw.length === 6 ? `${raw.slice(0, 3)}·${raw.slice(3)}` : raw;
	});

	async function load() {
		try { invites.value = (await axios.get(apiUrl("/room-invites"), { headers: headers() })).data.data; }
		catch { toast.error("无法获取邀请列表"); }
	}
	async function create() {
		try {
			const data = (await axios.get(apiUrl(`/generate-share-token?roomId=${encodeURIComponent(props.roomId)}&hours=${hours.value}`), { headers: headers() })).data.data;
			await navigator.clipboard.writeText(`${window.location.origin}/invite/${data.inviteToken}`);
			toast.success("邀请链接已复制"); await load();
		} catch { toast.error("创建邀请失败"); }
	}
	async function revoke(id: string) {
		try { await axios.post(apiUrl("/room-invites/revoke"), { id }, { headers: headers() }); await load(); }
		catch { toast.error("撤销失败"); }
	}
	onMounted(load);
</script>

<template>
	<div class="fixed inset-0 z-80 flex items-center justify-center bg-slate-900/35 backdrop-blur-sm p-4" @click.self="emit('close')">
		<section class="relative af-room-popover af-room-ribbon-bar w-full max-w-md rounded-3xl overflow-hidden">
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
					<div class="relative flex items-center">
						<Clock class="w-3.5 h-3.5 text-slate-400 absolute left-3 pointer-events-none" />
						<select
							v-model="hours"
							aria-label="邀请有效期"
							class="h-11 rounded-xl border border-slate-200 bg-slate-50/90 pl-8 pr-3 text-xs font-bold text-slate-700 focus:bg-white focus:border-indigo-400 outline-none cursor-pointer"
						>
							<option :value="1">1 小时</option>
							<option :value="24">1 天</option>
							<option :value="168">7 天</option>
							<option :value="720">30 天</option>
						</select>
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
			<div class="relative flex items-center px-6">
				<span class="absolute -left-2.5 w-5 h-5 rounded-full bg-slate-900/18"></span>
				<div class="w-full border-t-2 border-dashed border-slate-200/90"></div>
				<span class="absolute -right-2.5 w-5 h-5 rounded-full bg-slate-900/18"></span>
			</div>

			<!-- Lower Stub: Active Passes -->
			<div class="px-6 py-5 bg-slate-50/75">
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
