<script setup lang="ts">
	import { computed, nextTick, onMounted, ref, watch } from "vue";
	import {
		AlertTriangle,
		Check,
		Crown,
		KeyRound,
		LogOut,
		Settings2,
		ShieldAlert,
		ShieldCheck,
		Trash2,
		UserCog,
		Users,
		X,
	} from "lucide-vue-next";
	import axios from "axios";
	import { toast } from "vue-sonner";
	import { apiUrl } from "../config/endpoints";
	import { useAccountStore } from "../store/accountStore";

	type SettingsTab = "general" | "security" | "members" | "danger";

	const props = defineProps<{
		roomId: string;
		roomName: string;
		role: string;
		onlineMembers?: [string, string][];
		currentUserId?: string;
		onGuestAction?: (userId: string, action: string) => void;
	}>();
	const emit = defineEmits<{ close: []; changed: [name: string]; exit: [] }>();
	const account = useAccountStore();

	const activeTab = ref<SettingsTab>(props.role === "owner" ? "general" : "members");
	const name = ref(props.roomName);
	const password = ref("");
	const setPassword = ref(false);
	const requirePassword = ref(false);
	const policy = ref({ defaultRole: "editor", allowRoomCode: true, guestByCode: true, guestByInvite: true });
	const savedDefaultRole = ref("editor");
	const members = ref<{ userId: string; nickname: string; username: string; role: string; banned: boolean }[]>([]);
	const saving = ref(false);
	const base = `/v2/rooms/${props.roomId}`;
	const options = () => ({ headers: account.headers() });
	const confirmation = ref<{ title: string; message: string; action: string; run: () => Promise<void> } | null>(null);
	const confirmBusy = ref(false);
	const dialogRef = ref<HTMLElement | null>(null);
	const confirmationRef = ref<HTMLElement | null>(null);

	const onlineIdSet = computed(() => new Set((props.onlineMembers ?? []).map(([uid]) => uid)));
	const memberIdSet = computed(() => new Set(members.value.map((m) => m.userId)));
	const onlineGuests = computed(() =>
		(props.onlineMembers ?? [])
			.filter(([uid]) => uid && !memberIdSet.value.has(uid))
			.map(([userId, nickname]) => ({ userId, nickname: nickname || "访客" }))
	);
	const totalMemberCount = computed(() => members.value.length + onlineGuests.value.length);

	const navTabs = computed(() => {
		const tabs: Array<{ id: SettingsTab; label: string; desc: string; icon: typeof ShieldCheck; badge?: number; danger?: boolean }> = [];
		if (props.role === "owner") {
			tabs.push(
				{ id: "general", label: "基本与准入", desc: "名称与访客策略", icon: ShieldCheck },
				{ id: "security", label: "房间口令", desc: "密码保护设置", icon: KeyRound }
			);
		}
		tabs.push(
			{ id: "members", label: "房间成员", desc: "角色与权限管理", icon: Users, badge: totalMemberCount.value },
			{ id: "danger", label: "危险操作", desc: props.role === "owner" ? "解散并删除房间" : "退出当前房间", icon: ShieldAlert, danger: true }
		);
		return tabs;
	});

	const formattedRoomId = computed(() => {
		const raw = (props.roomId || "").trim();
		return raw.length === 6 ? `${raw.slice(0, 3)}·${raw.slice(3)}` : raw;
	});

	const AVATAR_TONES = [
		"from-indigo-500 to-violet-500",
		"from-pink-500 to-rose-500",
		"from-emerald-500 to-teal-500",
		"from-amber-400 to-orange-500",
		"from-sky-500 to-blue-600",
	] as const;

	const avatarTone = (uid: string) => {
		let h = 0;
		for (let i = 0; i < uid.length; i += 1) h = (h * 31 + uid.charCodeAt(i)) | 0;
		return AVATAR_TONES[Math.abs(h) % AVATAR_TONES.length]!;
	};

	watch(confirmation, async (value) => {
		await nextTick();
		if (value) confirmationRef.value?.focus();
		else dialogRef.value?.focus();
	});

	async function confirmAction() {
		const item = confirmation.value;
		if (!item) return;
		confirmBusy.value = true;
		try {
			await item.run();
			confirmation.value = null;
		} finally {
			confirmBusy.value = false;
		}
	}

	async function refreshMembersOnly() {
		try {
			members.value = (await axios.get(apiUrl(`${base}/members`), options())).data.data;
		} catch {
			// ignore transient background refresh errors
		}
	}

	watch(
		() => (props.onlineMembers ?? []).map(([uid, nick]) => `${uid}:${nick}`).sort().join("|"),
		(nextSig, prevSig) => {
			if (prevSig !== undefined && nextSig !== prevSig) {
				void refreshMembersOnly();
			}
		}
	);

	async function load() {
		try {
			members.value = (await axios.get(apiUrl(`${base}/members`), options())).data.data;
			if (props.role === "owner") {
				const data = (await axios.get(apiUrl(`${base}/settings`), options())).data.data;
				name.value = data.name;
				policy.value = data.policy;
				savedDefaultRole.value = data.policy.defaultRole;
			}
		} catch {
			toast.error("无法读取房间信息");
		}
	}

	async function save() {
		saving.value = true;
		try {
			await axios.patch(
				apiUrl(`${base}/settings`),
				{
					name: name.value,
					password: password.value,
					setPassword: setPassword.value,
					requirePassword: requirePassword.value,
					policy: policy.value,
				},
				options()
			);
			toast.success("房间设置已保存");
			emit("changed", name.value.trim());
			emit("close");
		} catch {
			toast.error("保存失败，请重试");
		} finally {
			saving.value = false;
		}
	}

	async function memberAction(userId: string, action: string) {
		try {
			if (action === "editor" || action === "viewer") {
				await axios.patch(apiUrl(`${base}/members/${userId}`), { role: action }, options());
			} else {
				await axios.post(apiUrl(`${base}/members/${userId}/${action}`), {}, options());
			}
			await load();
		} catch {
			toast.error("操作失败，请重试");
		}
	}

	function leave() {
		confirmation.value = {
			title: "退出房间",
			message: "退出后，房间将从你的列表中移除。如加入规则允许，你仍可以重新加入。",
			action: "确认退出",
			run: async () => {
				try {
					await axios.post(apiUrl(`${base}/leave`), {}, options());
					emit("exit");
					emit("close");
				} catch {
					toast.error("退出失败，请重试");
				}
			},
		};
	}

	function transfer(userId: string, nickname: string) {
		const nextRole = savedDefaultRole.value === "editor" ? "编辑者" : "只读者";
		confirmation.value = {
			title: "转让房主",
			message: `向 ${nickname} 发起转让？对方接受后，你将成为${nextRole}。`,
			action: "发起转让",
			run: async () => {
				try {
					await axios.post(apiUrl(`${base}/transfer`), { userId }, options());
					toast.success("转让请求已发送，等待对方确认");
				} catch {
					toast.error("发起转让失败");
				}
			},
		};
	}

	function deleteRoom() {
		confirmation.value = {
			title: "永久删除房间",
			message: "房间及全部白板内容将被永久删除，所有成员都将失去访问权限。此操作无法撤销。",
			action: "确认删除",
			run: async () => {
				try {
					await axios.delete(apiUrl(base), options());
					emit("exit");
					emit("close");
				} catch {
					toast.error("删除失败，请重试");
				}
			},
		};
	}

	onMounted(() => {
		void load();
		dialogRef.value?.focus();
	});
</script>

<template>
	<Teleport to="body">
		<div
			class="fixed inset-0 z-85 flex items-center justify-center bg-slate-900/35 backdrop-blur-sm p-3 sm:p-5"
			@click.self="emit('close')"
			@keydown.esc="emit('close')"
		>
			<section
				ref="dialogRef"
				tabindex="-1"
				role="dialog"
				aria-modal="true"
				aria-labelledby="settings-title"
				class="relative af-room-popover af-room-ribbon-bar w-full max-w-3xl h-[min(560px,84vh)] rounded-3xl flex flex-col overflow-hidden outline-none shadow-2xl"
			>
				<!-- Top Header -->
				<div class="flex items-center justify-between gap-3 px-5 sm:px-6 py-4 bg-white/92 backdrop-blur-xl border-b border-slate-100 shrink-0">
					<div class="flex items-center gap-3 min-w-0">
						<span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500 via-violet-500 to-fuchsia-500 text-white shadow-sm">
							<Settings2 class="w-4.5 h-4.5" />
						</span>
						<div class="min-w-0">
							<div class="flex items-center gap-2">
								<h2 id="settings-title" class="text-base font-extrabold tracking-tight text-slate-900">房间设置</h2>
								<span class="inline-flex items-center rounded-full bg-indigo-50 border border-indigo-200/70 px-2 py-0.5 font-mono text-[10px] font-bold text-indigo-600">
									#{{ formattedRoomId }}
								</span>
							</div>
							<p class="text-[11px] text-slate-400 truncate mt-0.5">{{ roomName }}</p>
						</div>
					</div>
					<button
						type="button"
						aria-label="关闭"
						@click="emit('close')"
						class="w-8 h-8 rounded-full hover:bg-slate-100 text-slate-400 hover:text-slate-600 flex items-center justify-center transition-colors cursor-pointer shrink-0"
					>
						<X class="w-4 h-4" />
					</button>
				</div>

				<!-- Left-Right Tabbed Workbench Body -->
				<div class="flex-1 min-h-0 flex flex-col sm:flex-row overflow-hidden">
					<!-- Left Navigation Rail (Horizontal pills on small screens, vertical sidebar on >= sm) -->
					<aside
						aria-label="设置分类"
						class="sm:w-48 shrink-0 bg-slate-50/85 border-b sm:border-b-0 sm:border-r border-slate-100 p-2.5 sm:p-3 flex sm:flex-col gap-1.5 overflow-x-auto sm:overflow-y-auto"
					>
						<button
							v-for="tab in navTabs"
							:key="tab.id"
							type="button"
							:data-settings-tab="tab.id"
							@click="activeTab = tab.id"
							class="flex items-center justify-between gap-2 rounded-2xl px-3 py-2.5 text-left transition-all cursor-pointer shrink-0 sm:shrink"
							:class="
								activeTab === tab.id
									? tab.danger
										? 'bg-rose-50 text-rose-700 border border-rose-200/80 shadow-2xs'
										: 'bg-white text-indigo-700 border border-indigo-200/80 shadow-xs'
									: tab.danger
										? 'text-rose-500/80 hover:bg-rose-50/60 border border-transparent'
										: 'text-slate-600 hover:bg-white/70 hover:text-slate-900 border border-transparent'
							"
						>
							<div class="flex items-center gap-2.5 min-w-0">
								<span
									class="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl transition-colors"
									:class="
										activeTab === tab.id
											? tab.danger
												? 'bg-rose-100 text-rose-600'
												: 'bg-indigo-50 text-indigo-600'
											: 'bg-slate-200/60 text-slate-500'
									"
								>
									<component :is="tab.icon" class="w-3.5 h-3.5" />
								</span>
								<div class="min-w-0">
									<div class="text-xs font-extrabold leading-tight truncate">{{ tab.label }}</div>
									<div class="text-[10px] text-slate-400 truncate mt-0.5 hidden sm:block">{{ tab.desc }}</div>
								</div>
							</div>
							<span
								v-if="typeof tab.badge === 'number'"
								class="px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold tabular-nums shrink-0"
								:class="activeTab === tab.id ? 'bg-indigo-100 text-indigo-700' : 'bg-slate-200/70 text-slate-500'"
							>
								{{ tab.badge }}
							</span>
						</button>
					</aside>

					<!-- Right Scrollable Content Pane -->
					<div class="flex-1 min-h-0 flex flex-col bg-white/60 overflow-hidden">
						<div class="flex-1 min-h-0 overflow-y-auto px-5 sm:px-6 py-5 space-y-4 af-studio-scroll">
							<!-- TAB 1: General & Access Policy (Owner) -->
							<div v-if="activeTab === 'general' && role === 'owner'" class="space-y-4">
								<div>
									<h3 class="text-sm font-extrabold text-slate-800">基本与准入策略</h3>
									<p class="text-[11px] text-slate-400 mt-0.5">配置画室名称、房间号加入权限与新成员初始角色</p>
								</div>

								<div class="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-3.5">
									<label class="block text-xs font-bold text-slate-600 mb-1.5">房间名称</label>
									<input
										v-model="name"
										maxlength="48"
										placeholder="输入画室名称"
										class="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-bold text-slate-800 outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-500/10 transition-all"
									/>
								</div>

								<div class="rounded-2xl border border-slate-200/80 bg-white divide-y divide-slate-100 overflow-hidden shadow-2xs">
									<div class="flex items-center justify-between gap-3 px-4 py-3">
										<div>
											<div class="text-xs font-bold text-slate-800">房间号加入</div>
											<p class="text-[11px] text-slate-400 mt-0.5">允许协作者直接通过 6 位房间号进入</p>
										</div>
										<button
											type="button"
											role="switch"
											:aria-checked="policy.allowRoomCode"
											aria-label="允许房间号加入"
											@click="policy.allowRoomCode = !policy.allowRoomCode"
											class="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors cursor-pointer border"
											:class="policy.allowRoomCode ? 'bg-indigo-600 border-indigo-600' : 'bg-slate-200 border-slate-300/80'"
										>
											<span class="inline-block h-4.5 w-4.5 rounded-full bg-white shadow-sm transition-transform" :class="policy.allowRoomCode ? 'translate-x-5' : 'translate-x-0'"></span>
										</button>
									</div>

									<div class="flex items-center justify-between gap-3 px-4 py-3">
										<div>
											<div class="text-xs font-bold text-slate-800">游客通过房间号加入</div>
											<p class="text-[11px] text-slate-400 mt-0.5">允许未登录访客输入房间号直接参与</p>
										</div>
										<button
											type="button"
											role="switch"
											:aria-checked="policy.guestByCode"
											aria-label="允许游客通过房间号加入"
											@click="policy.guestByCode = !policy.guestByCode"
											class="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors cursor-pointer border"
											:class="policy.guestByCode ? 'bg-indigo-600 border-indigo-600' : 'bg-slate-200 border-slate-300/80'"
										>
											<span class="inline-block h-4.5 w-4.5 rounded-full bg-white shadow-sm transition-transform" :class="policy.guestByCode ? 'translate-x-5' : 'translate-x-0'"></span>
										</button>
									</div>

									<div class="flex items-center justify-between gap-3 px-4 py-3">
										<div>
											<div class="text-xs font-bold text-slate-800">游客通过邀请链接加入</div>
											<p class="text-[11px] text-slate-400 mt-0.5">允许未登录访客使用协作通行证链接</p>
										</div>
										<button
											type="button"
											role="switch"
											:aria-checked="policy.guestByInvite"
											aria-label="允许游客通过邀请链接加入"
											@click="policy.guestByInvite = !policy.guestByInvite"
											class="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors cursor-pointer border"
											:class="policy.guestByInvite ? 'bg-indigo-600 border-indigo-600' : 'bg-slate-200 border-slate-300/80'"
										>
											<span class="inline-block h-4.5 w-4.5 rounded-full bg-white shadow-sm transition-transform" :class="policy.guestByInvite ? 'translate-x-5' : 'translate-x-0'"></span>
										</button>
									</div>

									<div class="flex items-center justify-between gap-3 px-4 py-3">
										<div>
											<div class="text-xs font-bold text-slate-800">新成员默认角色</div>
											<p class="text-[11px] text-slate-400 mt-0.5">首次加入房间时获得的默认协作权限</p>
										</div>
										<div class="inline-flex rounded-xl bg-slate-100 p-1 gap-1 shrink-0">
											<button
												type="button"
												@click="policy.defaultRole = 'editor'"
												class="px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer"
												:class="policy.defaultRole === 'editor' ? 'bg-white text-indigo-600 shadow-xs' : 'text-slate-500 hover:text-slate-700'"
											>
												编辑
											</button>
											<button
												type="button"
												@click="policy.defaultRole = 'viewer'"
												class="px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer"
												:class="policy.defaultRole === 'viewer' ? 'bg-white text-indigo-600 shadow-xs' : 'text-slate-500 hover:text-slate-700'"
											>
												只读
											</button>
										</div>
									</div>
								</div>
							</div>

							<!-- TAB 2: Room Password Security (Owner) -->
							<div v-else-if="activeTab === 'security' && role === 'owner'" class="space-y-4">
								<div>
									<h3 class="text-sm font-extrabold text-slate-800">房间口令保护</h3>
									<p class="text-[11px] text-slate-400 mt-0.5">为私密讨论或评审画室增加一层密码门槛</p>
								</div>

								<div class="rounded-2xl border border-slate-200/80 bg-white p-4 space-y-3.5 shadow-2xs">
									<div class="flex items-center justify-between gap-3">
										<div class="flex items-center gap-2.5">
											<span class="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-50 text-amber-600 border border-amber-200/70">
												<KeyRound class="w-4 h-4" />
											</span>
											<div>
												<div class="text-xs font-bold text-slate-800">修改或清除房间密码</div>
												<p class="text-[11px] text-slate-400 mt-0.5">开启后输入新密码即可覆盖，留空保存则移除密码</p>
											</div>
										</div>
										<button
											type="button"
											role="switch"
											:aria-checked="setPassword"
											aria-label="修改房间密码"
											@click="setPassword = !setPassword"
											class="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors cursor-pointer border"
											:class="setPassword ? 'bg-indigo-600 border-indigo-600' : 'bg-slate-200 border-slate-300/80'"
										>
											<span class="inline-block h-4.5 w-4.5 rounded-full bg-white shadow-sm transition-transform" :class="setPassword ? 'translate-x-5' : 'translate-x-0'"></span>
										</button>
									</div>

									<div v-if="setPassword" class="rounded-2xl bg-amber-50/75 border border-amber-200/70 p-3.5 space-y-3">
										<div>
											<label class="flex items-center justify-between text-[11px] font-bold text-slate-600 mb-1.5">
												<span>新房间密码</span>
												<span class="font-normal text-slate-400">留空则移除现有密码</span>
											</label>
											<input
												v-model="password"
												type="password"
												placeholder="输入新密码…"
												class="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-800 outline-none focus:border-indigo-400"
											/>
										</div>
										<label class="flex items-center gap-2 text-xs font-semibold text-slate-600 cursor-pointer select-none">
											<input v-model="requirePassword" type="checkbox" class="rounded accent-indigo-600" />
											<span>要求已有成员下次进入时重新验证密码</span>
										</label>
									</div>
								</div>
							</div>

							<!-- TAB 3: Members -->
							<div v-else-if="activeTab === 'members'" class="space-y-4">
								<div class="flex items-center justify-between">
									<div>
										<h3 class="text-sm font-extrabold text-slate-800">房间成员</h3>
										<p class="text-[11px] text-slate-400 mt-0.5">查看所有已加入画室的协作者与角色权限</p>
									</div>
									<span class="px-2.5 py-1 rounded-full bg-slate-100 text-[11px] font-mono font-bold text-slate-600 tabular-nums">
										共 {{ totalMemberCount }} 人
									</span>
								</div>

								<div v-if="!members.length && !onlineGuests.length" class="py-10 text-center rounded-2xl border border-dashed border-slate-200 bg-slate-50/60 text-xs text-slate-400">
									暂无成员信息
								</div>

								<div v-else class="space-y-2.5">
									<div
										v-for="member in members"
										:key="member.userId"
										class="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-slate-200/80 bg-white px-3.5 py-2.5 shadow-2xs"
									>
										<div class="flex items-center gap-2.5 min-w-0">
											<span
												class="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white text-xs font-extrabold shadow-xs"
												:class="avatarTone(member.userId)"
											>
												{{ (member.nickname || "?").slice(0, 1).toUpperCase() }}
												<span
													v-if="onlineIdSet.has(member.userId)"
													title="当前在线"
													class="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-emerald-500 ring-2 ring-white"
												/>
											</span>
											<div class="min-w-0">
												<div class="flex items-center gap-1.5">
													<span class="text-xs font-bold text-slate-800 truncate">{{ member.nickname }}</span>
													<span
														v-if="member.role === 'owner'"
														class="inline-flex items-center gap-0.5 rounded-full bg-amber-50 border border-amber-200/80 px-1.5 py-0.5 text-[10px] font-bold text-amber-700"
													>
														<Crown class="w-2.5 h-2.5" />
														房主
													</span>
													<span
														v-else-if="member.banned"
														class="inline-flex items-center rounded-full bg-rose-50 border border-rose-200 px-1.5 py-0.5 text-[10px] font-bold text-rose-600"
													>
														已封禁
													</span>
													<span
														v-else
														class="inline-flex items-center rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-500"
													>
														{{ member.role === "viewer" ? "只读者" : "编辑者" }}
													</span>
												</div>
												<div v-if="member.username" class="text-[10px] text-slate-400 font-mono truncate">@{{ member.username }}</div>
											</div>
										</div>

										<div v-if="role === 'owner' && member.role !== 'owner'" class="entry-member-actions flex flex-wrap items-center gap-1.5">
											<button
												v-if="!member.banned"
												type="button"
												@click="memberAction(member.userId, member.role === 'viewer' ? 'editor' : 'viewer')"
												class="inline-flex items-center gap-1 rounded-lg bg-slate-100 hover:bg-indigo-50 hover:text-indigo-600 px-2 py-1 text-[11px] font-bold text-slate-600 transition-colors cursor-pointer"
											>
												<UserCog class="w-3 h-3" />
												设为{{ member.role === "viewer" ? "编辑" : "只读" }}
											</button>
											<button
												v-if="!member.banned"
												type="button"
												@click="transfer(member.userId, member.nickname)"
												class="rounded-lg bg-amber-50 hover:bg-amber-100 px-2 py-1 text-[11px] font-bold text-amber-700 transition-colors cursor-pointer"
											>
												转让房主
											</button>
											<button
												v-if="!member.banned"
												type="button"
												@click="memberAction(member.userId, 'kick')"
												class="rounded-lg bg-slate-100 hover:bg-rose-50 hover:text-rose-600 px-2 py-1 text-[11px] font-bold text-slate-600 transition-colors cursor-pointer"
											>
												踢出
											</button>
											<button
												type="button"
												@click="memberAction(member.userId, member.banned ? 'unban' : 'ban')"
												class="rounded-lg bg-rose-50 hover:bg-rose-100 px-2 py-1 text-[11px] font-bold text-rose-600 transition-colors cursor-pointer"
											>
												{{ member.banned ? "解除封禁" : "封禁" }}
											</button>
										</div>
									</div>

									<!-- Live Online Guests (WebSocket Presence) -->
									<div v-if="onlineGuests.length > 0" class="pt-2 space-y-2">
										<div class="flex items-center justify-between px-1">
											<span class="text-[11px] font-bold text-slate-500">当前在线游客</span>
											<span class="text-[10px] font-mono font-bold text-emerald-600">{{ onlineGuests.length }} 人在线</span>
										</div>
										<div
											v-for="guest in onlineGuests"
											:key="guest.userId"
											class="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-emerald-200/70 bg-emerald-50/35 px-3.5 py-2.5 shadow-2xs"
										>
											<div class="flex items-center gap-2.5 min-w-0">
												<span
													class="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white text-xs font-extrabold shadow-xs"
													:class="avatarTone(guest.userId)"
												>
													{{ guest.nickname.slice(0, 1).toUpperCase() }}
													<span class="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-emerald-500 ring-2 ring-white" />
												</span>
												<div class="min-w-0">
													<div class="flex items-center gap-1.5">
														<span class="text-xs font-bold text-slate-800 truncate">{{ guest.nickname }}</span>
														<span class="inline-flex items-center rounded-full bg-emerald-50 border border-emerald-200/80 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700">
															在线游客
														</span>
														<span
															v-if="guest.userId === currentUserId"
															class="inline-flex items-center rounded-full bg-indigo-50 px-1.5 py-0.5 text-[10px] font-bold text-indigo-600"
														>
															我
														</span>
													</div>
													<div class="text-[10px] text-slate-400">未登录访客 · 实时协作中</div>
												</div>
											</div>

											<div
												v-if="role === 'owner' && onGuestAction && guest.userId !== currentUserId"
												class="flex flex-wrap items-center gap-1.5"
											>
												<button
													type="button"
													@click="onGuestAction(guest.userId, 'viewer')"
													class="rounded-lg bg-white hover:bg-indigo-50 border border-slate-200/80 hover:text-indigo-600 px-2 py-1 text-[11px] font-bold text-slate-600 transition-colors cursor-pointer"
												>
													设为只读
												</button>
												<button
													type="button"
													@click="onGuestAction(guest.userId, 'editor')"
													class="rounded-lg bg-white hover:bg-indigo-50 border border-slate-200/80 hover:text-indigo-600 px-2 py-1 text-[11px] font-bold text-slate-600 transition-colors cursor-pointer"
												>
													设为编辑
												</button>
												<button
													type="button"
													@click="onGuestAction(guest.userId, 'kick')"
													class="rounded-lg bg-rose-50 hover:bg-rose-100 px-2 py-1 text-[11px] font-bold text-rose-600 transition-colors cursor-pointer"
												>
													踢出
												</button>
											</div>
										</div>
									</div>
								</div>
							</div>

							<!-- TAB 4: Danger Zone -->
							<div v-else-if="activeTab === 'danger'" class="space-y-4">
								<div>
									<h3 class="text-sm font-extrabold text-rose-700">危险操作</h3>
									<p class="text-[11px] text-slate-400 mt-0.5">请谨慎操作，以下行为将影响你或全体成员的房间访问权限</p>
								</div>

								<div class="rounded-2xl border border-rose-200/80 bg-rose-50/55 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
									<div class="space-y-1">
										<div class="text-xs font-extrabold text-rose-700">
											{{ role === "owner" ? "永久删除当前房间" : "退出当前协作房间" }}
										</div>
										<p class="text-[11px] text-rose-600/80 leading-relaxed">
											{{
												role === "owner"
													? "房间及全部白板历史数据将被永久清除，所有成员都会失去访问权限，此操作不可恢复。"
													: "退出后该房间将从你的画室列表中移除，若房间准入规则允许，日后仍可重新加入。"
											}}
										</p>
									</div>
									<button
										type="button"
										@click="role !== 'owner' ? leave() : deleteRoom()"
										class="entry-danger-link inline-flex items-center justify-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 px-4 py-2.5 text-xs font-bold !text-white shadow-sm transition-colors cursor-pointer shrink-0"
										style="color: #ffffff"
									>
										<Trash2 v-if="role === 'owner'" class="w-3.5 h-3.5" />
										<LogOut v-else class="w-3.5 h-3.5" />
										<span>{{ role !== "owner" ? "退出房间" : "永久删除房间" }}</span>
									</button>
								</div>
							</div>
						</div>

						<!-- Sticky Bottom Save Footer (Owner on general/security tabs) -->
						<div
							v-if="role === 'owner' && (activeTab === 'general' || activeTab === 'security')"
							class="px-5 sm:px-6 py-3.5 bg-slate-50/90 border-t border-slate-100 flex items-center justify-between gap-3 shrink-0"
						>
							<span class="text-[11px] text-slate-400">修改后点击保存立即对全房生效</span>
							<button
								type="button"
								:disabled="saving"
								@click="save"
								class="entry-button primary af-room-primary-btn h-9 px-5 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
							>
								<Check class="w-3.5 h-3.5" />
								<span>{{ saving ? "正在保存…" : "保存设置" }}</span>
							</button>
						</div>
					</div>
				</div>
			</section>
		</div>

		<!-- Confirmation Alert Dialog -->
		<div
			v-if="confirmation"
			class="fixed inset-0 z-95 flex items-center justify-center bg-slate-900/45 backdrop-blur-xs p-4"
			@click.self="confirmation = null"
			@keydown.esc.stop="confirmation = null"
		>
			<section
				ref="confirmationRef"
				tabindex="-1"
				role="alertdialog"
				aria-modal="true"
				aria-labelledby="confirmation-title"
				class="af-room-popover af-room-ribbon-bar w-full max-w-sm rounded-3xl p-6 text-center outline-none shadow-2xl"
			>
				<div class="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-50 border border-rose-200/80 text-rose-600">
					<AlertTriangle class="w-6 h-6" />
				</div>
				<h2 id="confirmation-title" class="text-base font-extrabold text-slate-900">{{ confirmation.title }}</h2>
				<p class="mt-2 text-xs text-slate-500 leading-relaxed">{{ confirmation.message }}</p>
				<div class="mt-5 flex items-center gap-2.5">
					<button
						type="button"
						:disabled="confirmBusy"
						@click="confirmation = null"
						class="flex-1 h-10 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-600 transition-colors cursor-pointer"
					>
						取消
					</button>
					<button
						type="button"
						:disabled="confirmBusy"
						@click="confirmAction"
						class="entry-button danger flex-1 h-10 rounded-xl bg-rose-600 hover:bg-rose-700 text-xs font-bold text-white shadow-sm transition-colors cursor-pointer disabled:opacity-60"
					>
						{{ confirmBusy ? "处理中…" : confirmation.action }}
					</button>
				</div>
			</section>
		</div>
	</Teleport>
</template>

<style scoped>
	.af-studio-scroll {
		scrollbar-width: thin;
		scrollbar-color: rgba(148, 163, 184, 0.45) transparent;
	}
	.af-studio-scroll::-webkit-scrollbar {
		width: 6px;
		height: 6px;
	}
	.af-studio-scroll::-webkit-scrollbar-track {
		background: transparent;
	}
	.af-studio-scroll::-webkit-scrollbar-thumb {
		background: rgba(148, 163, 184, 0.4);
		border-radius: 999px;
	}
	.af-studio-scroll::-webkit-scrollbar-thumb:hover {
		background: rgba(100, 116, 139, 0.6);
	}
</style>
