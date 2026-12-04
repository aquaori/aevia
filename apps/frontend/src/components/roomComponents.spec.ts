import axios from "axios";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAccountStore } from "../store/accountStore";
import type { PageOverviewItem } from "../service/pageOverviewService";
import AccountPanel from "./AccountPanel.vue";
import RoomConnectionOverlays from "./RoomConnectionOverlays.vue";
import RoomHeader from "./RoomHeader.vue";
import RoomInvites from "./RoomInvites.vue";
import RoomMemberList from "./RoomMemberList.vue";
import RoomPageOverview from "./RoomPageOverview.vue";
import RoomPagination from "./RoomPagination.vue";
import RoomSettings from "./RoomSettings.vue";
import RoomShortcutsDialog from "./RoomShortcutsDialog.vue";
import RoomSizePreview from "./RoomSizePreview.vue";
import RoomTextEditor from "./RoomTextEditor.vue";
import RoomToolbar from "./RoomToolbar.vue";
import RoomTransitionCurtain from "./RoomTransitionCurtain.vue";
import RoomTimelapseBar from "./RoomTimelapseBar.vue";
import RoomEphemeralOverlay from "./RoomEphemeralOverlay.vue";
import RoomDesignGuidesOverlay from "./RoomDesignGuidesOverlay.vue";
import ApgPanel from "./ApgPanel.vue";
import RoomExportStudioModal from "./RoomExportStudioModal.vue";
import { buildZipArchive, renderRoomCanvasExport } from "../service/exportRoomCanvas";
import { roomTransition } from "../states/roomTransitionState";

vi.mock("vue-sonner", () => ({
	toast: {
		success: vi.fn(),
		error: vi.fn(),
		info: vi.fn(),
	},
}));

describe("Room Vue components", () => {
	beforeEach(() => {
		setActivePinia(createPinia());
		localStorage.clear();
		Object.defineProperty(navigator, "clipboard", {
			value: { writeText: vi.fn().mockResolvedValue(undefined) },
			configurable: true,
		});
	});

	afterEach(() => {
		roomTransition.abortRoomTransition();
		vi.restoreAllMocks();
	});

	it("AccountPanel opens dialog, switches mode, authenticates, updates nickname, and logs out", async () => {
		const store = useAccountStore();
		const authSpy = vi.spyOn(store, "authenticate").mockImplementation(async () => {
			store.token = "tok-a";
			store.account = { id: "u1", username: "alice", nickname: "Alice" };
		});
		const nickSpy = vi.spyOn(store, "setNickname").mockResolvedValue();
		const logoutSpy = vi.spyOn(store, "logout").mockImplementation(async () => {
			store.token = "";
			store.account = null;
		});

		const wrapper = mount(AccountPanel, {
			props: { inRoom: true },
			global: { stubs: { Teleport: true } },
		});

		await wrapper.find(".entry-account-trigger").trigger("click");
		expect(wrapper.text()).toContain("登录 Aevia");
		await wrapper.find(".entry-dialog-link").trigger("click");
		expect(wrapper.text()).toContain("创建账号");

		const inputs = wrapper.findAll("input");
		await inputs[0]!.setValue("alice");
		await inputs[1]!.setValue("password123");
		await inputs[2]!.setValue("Alice");
		await wrapper.find("form").trigger("submit");
		await flushPromises();
		expect(authSpy).toHaveBeenCalledWith("register", "alice", "password123", "Alice");
		expect(wrapper.emitted("authenticated")).toBeTruthy();

		// Now logged in
		await wrapper.find(".entry-account-trigger").trigger("click");
		await wrapper.find("input").setValue("Alice 2");
		await wrapper.find("button.entry-button.primary").trigger("click");
		await flushPromises();
		expect(nickSpy).toHaveBeenCalledWith("Alice 2");

		await wrapper.find(".entry-account-trigger").trigger("click");
		await wrapper.find(".entry-dialog-link").trigger("click");
		await flushPromises();
		expect(logoutSpy).toHaveBeenCalled();
	});

	it("RoomConnectionOverlays, RoomShortcutsDialog, and RoomSizePreview render states & emit handlers", async () => {
		const onRetry = vi.fn();
		const onBackHome = vi.fn();
		const overlay = mount(RoomConnectionOverlays, {
			props: {
				isReconnecting: true,
				reconnectCount: 2,
				maxReconnect: 5,
				reconnectFailed: true,
				reconnectFailureMessage: "Lost WS",
				onRetryReconnect: onRetry,
				onBackHome,
			},
		});
		expect(overlay.text()).toContain("第 2 / 5 次尝试");
		expect(overlay.text()).toContain("Lost WS");
		const buttons = overlay.findAll("button");
		await buttons[0]!.trigger("click");
		await buttons[1]!.trigger("click");
		expect(onBackHome).toHaveBeenCalled();
		expect(onRetry).toHaveBeenCalled();

		const onCloseShortcuts = vi.fn();
		const shortcuts = mount(RoomShortcutsDialog, {
			props: { visible: true, onClose: onCloseShortcuts },
		});
		expect(shortcuts.text()).toContain("快捷指令");
		await shortcuts.find('button[aria-label="关闭快捷键面板"]').trigger("click");
		expect(onCloseShortcuts).toHaveBeenCalled();

		const sizePreview = mount(RoomSizePreview, {
			props: { visible: true, currentSize: 16, currentTool: "pen", currentColor: "#ef4444" },
		});
		expect(sizePreview.text()).toContain("16px");
	});

	it("RoomHeader, RoomPagination, RoomMemberList, and RoomPageOverview trigger actions", async () => {
		const headerFns = {
			onToggleMore: vi.fn(),
			onCopyLink: vi.fn(),
			onOpenMemberList: vi.fn(),
			onOpenRoomSettings: vi.fn(),
			onToggleShortcuts: vi.fn(),
		};
		const header = mount(RoomHeader, {
			props: {
				visible: true,
				canShare: true,
				canManageRoom: true,
				roomName: "Board 1",
				roomId: "123456",
				moreOpen: true,
				onlineCount: 3,
				hasCopied: false,
				...headerFns,
			},
		});
		expect(header.text()).toContain("Board 1");
		for (const btn of header.findAll("button")) {
			await btn.trigger("click");
		}
		expect(headerFns.onToggleMore).toHaveBeenCalled();

		const prevPage = vi.fn();
		const nextPage = vi.fn();
		const openOverview = vi.fn();
		const pagination = mount(RoomPagination, {
			props: {
				currentPageId: 1,
				totalPages: 2,
				showPageOverview: false,
				canEdit: true,
				prevPage,
				nextPage,
				openOverview,
			},
		});
		const pButtons = pagination.findAll("button");
		await pButtons[0]!.trigger("click");
		await pButtons[1]!.trigger("click");
		await pButtons[2]!.trigger("click");
		expect(prevPage).toHaveBeenCalled();
		expect(openOverview).toHaveBeenCalled();
		expect(nextPage).toHaveBeenCalled();

		const onGuestAction = vi.fn();
		const onCloseMembers = vi.fn();
		const members = mount(RoomMemberList, {
			props: {
				visible: true,
				onlineCount: 2,
				memberList: [
					["u1", "Owner"],
					["1234567890abcdef1234567890abcdef", "Guest"],
				],
				currentUserId: "u1",
				isOwner: true,
				onGuestAction,
				onClose: onCloseMembers,
			},
		});
		expect(members.text()).toContain("Guest");
		await members.findAll("button")[1]!.trigger("click");
		expect(onGuestAction).toHaveBeenCalledWith("1234567890abcdef1234567890abcdef", "viewer");

		const overviewFns = {
			onClose: vi.fn(),
			goToPage: vi.fn(),
			onAddPage: vi.fn(),
			onRetry: vi.fn(),
		};
		const overview = mount(RoomPageOverview, {
			props: {
				visible: true,
				totalPages: 2,
				currentPageId: 0,
				pages: [{ pageId: 0, revision: 1, title: "第 1 页", previewCommandCount: 3 } as unknown as PageOverviewItem],
				loading: false,
				error: "",
				canEdit: true,
				...overviewFns,
			},
		});
		await overview.findAll("button")[1]!.trigger("click");
		expect(overviewFns.goToPage).toHaveBeenCalledWith(0);
	});

	it("RoomInvites and RoomSettings load API data and perform management actions", async () => {
		const getSpy = vi.spyOn(axios, "get").mockImplementation(async (url: string) => {
			if (url.includes("/room-invites")) {
				return { data: { data: [{ id: "inv-1", expiresAt: 1800000000, createdAt: 1700000000 }] } };
			}
			if (url.includes("/generate-share-token")) {
				return { data: { data: { inviteToken: "share-tok" } } };
			}
			if (url.includes("/members")) {
				return {
					data: {
						data: [
							{ userId: "u1", username: "owner", nickname: "Owner", role: "owner", banned: false },
							{ userId: "u2", username: "mem", nickname: "Member", role: "editor", banned: false },
						],
					},
				};
			}
			if (url.includes("/settings")) {
				return {
					data: {
						data: {
							name: "Room Name",
							policy: { defaultRole: "editor", allowRoomCode: true, guestByCode: true, guestByInvite: true },
						},
					},
				};
			}
			return { data: { data: [] } };
		});
		const postSpy = vi.spyOn(axios, "post").mockResolvedValue({ data: { data: {} } });
		const patchSpy = vi.spyOn(axios, "patch").mockResolvedValue({ data: { data: {} } });
		const deleteSpy = vi.spyOn(axios, "delete").mockResolvedValue({ data: { data: {} } });

		const invitesWrapper = mount(RoomInvites, {
			props: { roomId: "880001", token: "tok" },
		});
		await flushPromises();
		expect(invitesWrapper.text()).toContain("撤销");
		const inviteBtns = invitesWrapper.findAll("button");
		await inviteBtns.find((b) => b.text().includes("创建并复制链接"))?.trigger("click");
		await flushPromises();
		await invitesWrapper.findAll("button").find((b) => b.text().includes("撤销"))?.trigger("click");
		await flushPromises();
		expect(postSpy).toHaveBeenCalled();

		const settingsWrapper = mount(RoomSettings, {
			props: { roomId: "880001", roomName: "Old Name", role: "owner" },
			global: { stubs: { Teleport: true } },
		});
		await flushPromises();
		expect(getSpy).toHaveBeenCalled();

		await settingsWrapper.find("button.entry-button.primary").trigger("click");
		await flushPromises();
		expect(patchSpy).toHaveBeenCalled();

		// Switch to Danger tab, trigger delete confirmation, and confirm
		await settingsWrapper.find('button[data-settings-tab="danger"]').trigger("click");
		await flushPromises();
		await settingsWrapper.find("button.entry-danger-link").trigger("click");
		await flushPromises();
		await settingsWrapper.find("button.entry-button.danger").trigger("click");
		await flushPromises();
		expect(deleteSpy).toHaveBeenCalled();

		// Switch to Members tab and exercise member role/kick/ban/transfer actions in RoomSettings
		const settingsActions = mount(RoomSettings, {
			props: { roomId: "880001", roomName: "Old Name", role: "owner" },
			global: { stubs: { Teleport: true } },
		});
		await flushPromises();
		await settingsActions.find('button[data-settings-tab="members"]').trigger("click");
		await flushPromises();
		const memberButtons = settingsActions.findAll(".entry-member-actions button");
		for (const btn of memberButtons) {
			await btn.trigger("click");
			await flushPromises();
		}
		if (settingsActions.find("button.entry-button.danger").exists()) {
			await settingsActions.find("button.entry-button.danger").trigger("click");
			await flushPromises();
		}
	});

	it("RoomTextEditor opens, formats, handles keydown, resize, IME, and remote patch; RoomToolbar dispatches menus & slider", async () => {
		const onChange = vi.fn();
		const onStyleChange = vi.fn();
		const onBoxChange = vi.fn(() => true);
		const editorWrapper = mount(RoomTextEditor, {
			global: { stubs: { Teleport: true } },
		});
		const vm = editorWrapper.vm as unknown as {
			open: (input: Record<string, unknown>) => Promise<string | null>;
			notifyRemotePatch: (id: string) => void;
			submit: () => void;
		};
		let remoteText = "hello";
		const promise = vm.open({
			kind: "text",
			elementId: "txt-1",
			box: { minX: 0.1, minY: 0.1, maxX: 0.4, maxY: 0.3, width: 0.3, height: 0.2 },
			initialText: "hello",
			getCanvasRect: () => ({ left: 0, top: 0, width: 1000, height: 800 }),
			onChange,
			onStyleChange,
			onRemoteText: () => remoteText,
			onBoxChange,
		});
		await flushPromises();
		await editorWrapper.find('button[aria-label="增大字号"]').trigger("click");
		await editorWrapper.find('button[aria-label="粗体"]').trigger("click");
		await editorWrapper.find('button[aria-label="居中"]').trigger("click");
		expect(onStyleChange).toHaveBeenCalled();

		// Resize handle pointer drag
		const handle = editorWrapper.find(".selection-handle");
		await handle.trigger("pointerdown", { pointerId: 1, clientX: 100, clientY: 100 });
		window.dispatchEvent(new PointerEvent("pointermove", { pointerId: 1, clientX: 130, clientY: 120 }));
		window.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1, clientX: 130, clientY: 120 }));
		expect(onBoxChange).toHaveBeenCalled();

		// Remote patch sync & IME composition
		remoteText = "hello world";
		vm.notifyRemotePatch("txt-1");
		const textarea = editorWrapper.find("textarea");
		await textarea.trigger("compositionstart");
		await textarea.trigger("compositionend");
		await textarea.setValue("updated");
		await textarea.trigger("input");
		await textarea.trigger("keydown", { key: "Enter", ctrlKey: true });
		expect(await promise).toBe("updated");

		// Escape cancels sticky note editor
		const stickyPromise = vm.open({
			kind: "sticky",
			elementId: "stk-1",
			box: { minX: 0.2, minY: 0.2, maxX: 0.4, maxY: 0.4, width: 0.2, height: 0.2 },
			getCanvasRect: () => ({ left: 0, top: 0, width: 1000, height: 800 }),
		});
		await flushPromises();
		await editorWrapper.find("textarea").trigger("keydown", { key: "Escape" });
		expect(await stickyPromise).toBeNull();

		const baseToolbarProps = {
			activeMenu: "pen" as "pen" | "eraser" | "color" | "more" | null,
			currentTool: "pen" as const,
			currentColor: "#000000",
			currentSize: 5,
			currentStrokePattern: "solid" as const,
			currentSticker: "✨",
			isFullscreen: false,
			isToolbarCollapsed: false,
			toggleFullscreen: vi.fn(),
			toggleMenu: vi.fn(),
			setTool: vi.fn(),
			setColor: vi.fn(),
			setStrokePattern: vi.fn(),
			setSticker: vi.fn(),
			clearCanvas: vi.fn(),
			undo: vi.fn(),
			redo: vi.fn(),
			updateCurrentSize: vi.fn(),
			setSizePreview: vi.fn(),
			onToggleCollapsed: vi.fn(),
		};
		for (const activeMenu of ["pen", "eraser", "color", "more"] as const) {
			const toolbar = mount(RoomToolbar, { props: { ...baseToolbarProps, activeMenu } });
			for (const btn of toolbar.findAll("button")) {
				await btn.trigger("click");
			}
			const range = toolbar.find('input[type="range"]');
			if (range.exists()) {
				await range.setValue("14");
				await range.trigger("input");
				await range.trigger("change");
			}
			const track = toolbar.find(".slider-track");
			if (track.exists()) {
				vi.spyOn(track.element as HTMLElement, "getBoundingClientRect").mockReturnValue({
					left: 0,
					top: 0,
					width: 200,
					height: 40,
					right: 200,
					bottom: 40,
					x: 0,
					y: 0,
					toJSON: () => ({}),
				});
				await track.trigger("mousedown", { clientX: 190 });
				window.dispatchEvent(new MouseEvent("mouseup"));
			}
			toolbar.unmount();
		}
		const collapsed = mount(RoomToolbar, { props: { ...baseToolbarProps, isToolbarCollapsed: true } });
		await collapsed.find("button").trigger("click");
		expect(baseToolbarProps.onToggleCollapsed).toHaveBeenCalledWith(false);
		collapsed.unmount();

			const activateApgBrush = vi.fn();
			const brushToolbar = mount(RoomToolbar, {
				props: {
					...baseToolbarProps,
					activeMenu: "pen",
					apgBrushes: [{ pluginId: "acme.tools", pluginName: "Acme", id: "marker", label: "Marker", base: "highlighter", opacity: 0.5 }],
					activateApgBrush,
				},
			});
			const markerButton = brushToolbar.findAll("button").find((button) => button.text() === "Marker");
			expect(markerButton).toBeTruthy();
			await markerButton!.trigger("click");
			expect(activateApgBrush).toHaveBeenCalledWith(expect.objectContaining({ id: "marker", base: "highlighter" }));
			brushToolbar.unmount();

			const toggleApgPalette = vi.fn();
			const paletteToolbar = mount(RoomToolbar, {
				props: {
					...baseToolbarProps,
					activeMenu: "color",
					apgPalettes: [{ pluginId: "acme.colors", pluginName: "Acme Colors", id: "pastel", label: "Pastel", colors: ["#AABBCC"], scope: "user", enabled: false, toggleable: true }],
					toggleApgPalette,
				},
			});
			expect(paletteToolbar.text()).toContain("Pastel");
			const paletteToggle = paletteToolbar.findAll("button").find((button) => button.text() === "已停用");
			await paletteToggle!.trigger("click");
			expect(toggleApgPalette).toHaveBeenCalledWith("acme.colors", true);
			paletteToolbar.unmount();
	});

	it("RoomTransitionCurtain renders minimal frosted hanging signboard with live replay canvas", async () => {
		const wrapper = mount(RoomTransitionCurtain);
		expect(wrapper.find('[role="status"]').exists()).toBe(false);

		roomTransition.notifyRoomMounted({ roomId: "445566", roomName: "Studio Board" });
		await flushPromises();

		const status = wrapper.find('[role="status"]');
		expect(status.exists()).toBe(true);
		expect(status.text()).toContain("正在准备画布");
		expect(status.text()).toContain("Studio Board · #445·566");
		expect(wrapper.find(".af-curtain-replay-canvas").exists()).toBe(true);
		expect(wrapper.find(".af-curtain-backdrop").exists()).toBe(true);
		expect(wrapper.find(".af-signboard").exists()).toBe(true);

		roomTransition.notifyRoomSceneReady();
		await flushPromises();
		expect(wrapper.find('[role="status"]').exists()).toBe(false);
		wrapper.unmount();
	});

	it("RoomTimelapseBar renders playback controls, speed toggles, and close handler", async () => {
		const onClose = vi.fn();
		const wrapper = mount(RoomTimelapseBar, {
			props: {
				visible: true,
				commands: [],
				pageId: 0,
				onClose,
			},
		});
		expect(wrapper.text()).toContain("创作过程延时回放");
		expect(wrapper.text()).toContain("第 0 / 0 步操作");
		await wrapper.find('button[aria-label="退出延时回放"]').trigger("click");
		expect(onClose).toHaveBeenCalled();
		wrapper.unmount();
	});

	it("RoomEphemeralOverlay dispatches local bursts, chat bubbles, laser & spotlight modes, and receives remote events", async () => {
		const onBroadcast = vi.fn();
		const onOverlayToolChange = vi.fn();
		const wrapper = mount(RoomEphemeralOverlay, {
			props: {
				userId: "u1",
				userName: "Alice",
				pageId: 0,
				cursorX: 200,
				cursorY: 200,
				onBroadcast,
				onOverlayToolChange,
			},
		});
		const vm = wrapper.vm as unknown as {
			dispatchLocalEffect: (pluginId: string, payload: Record<string, unknown>) => void;
			handleRemoteEphemeral: (raw: unknown) => void;
			exitMode: () => void;
		};

		vm.dispatchLocalEffect("aevia.cursor-reactions", { kind: "reaction-burst", emoji: "🎉", count: 6 });
		expect(onBroadcast).toHaveBeenCalledWith(expect.objectContaining({ kind: "reaction-burst", emoji: "🎉" }));

		vm.dispatchLocalEffect("aevia.cursor-chat", { kind: "overlay-mode", mode: "cursor-chat-input" });
		await wrapper.vm.$nextTick();
		// Figma-style comment pin: click canvas to pin position first, then type & submit
		await wrapper.find("canvas").trigger("pointerdown", { clientX: 200, clientY: 160 });
		await wrapper.vm.$nextTick();
		const input = wrapper.find("input");
		expect(input.exists()).toBe(true);
		await input.setValue("看这里！");
		await input.trigger("keydown", { key: "Enter" });
		expect(wrapper.text()).toContain("看这里！");

		vm.handleRemoteEphemeral({ userId: "u2", userName: "Bob", kind: "cursor-chat", text: "收到！", x: 0.4, y: 0.5, pageId: 0 });
		await wrapper.vm.$nextTick();
		expect(wrapper.text()).toContain("收到！");

		vm.dispatchLocalEffect("aevia.laser-pointer", { kind: "overlay-mode", mode: "laser" });
		await wrapper.vm.$nextTick();
		expect(onOverlayToolChange).toHaveBeenLastCalledWith({ mode: "laser" });
		vm.exitMode();
		await wrapper.vm.$nextTick();
		expect(onOverlayToolChange).toHaveBeenLastCalledWith({ mode: "none" });

		vm.dispatchLocalEffect("aevia.cursor-reactions", { kind: "reaction-brush", emoji: "🎉" });
		await wrapper.vm.$nextTick();
		expect(onOverlayToolChange).toHaveBeenLastCalledWith({ mode: "reaction-brush", emoji: "🎉" });
		vm.exitMode();

		vm.dispatchLocalEffect("aevia.studio-timer", { kind: "studio-timer", action: "start", durationMs: 180000, label: "快闪脑暴" });
		await wrapper.vm.$nextTick();
		expect(wrapper.find('[data-testid="studio-timer-plaque"]').text()).toContain("快闪脑暴");
		vm.dispatchLocalEffect("aevia.studio-timer", { kind: "studio-timer", action: "stop" });
		await wrapper.vm.$nextTick();
		expect(wrapper.find('[data-testid="studio-timer-plaque"]').exists()).toBe(false);

		vm.dispatchLocalEffect("aevia.studio-timer", { kind: "dot-vote", action: "start", maxVotes: 5, topic: "首页方案投票" });
		await wrapper.vm.$nextTick();
		expect(wrapper.find('[data-testid="dot-vote-plaque"]').text()).toContain("首页方案投票");
		vm.dispatchLocalEffect("aevia.studio-timer", { kind: "dot-vote", action: "clear" });
		await wrapper.vm.$nextTick();
		expect(wrapper.find('[data-testid="dot-vote-plaque"]').exists()).toBe(false);

		// Blind-until-voted option poll verification
		vm.handleRemoteEphemeral({
			kind: "poll-vote",
			action: "start",
			pollId: "poll-1",
			topic: "下周主题",
			options: ["主题A", "主题B"],
			pageId: 0,
		});
		await wrapper.vm.$nextTick();
		const pollCard = wrapper.find('[data-testid="option-poll-card"]');
		expect(pollCard.exists()).toBe(true);
		expect(pollCard.text()).toContain("下周主题");
		expect(pollCard.text()).not.toContain("100%");
		await pollCard.findAll("button")[1]!.trigger("click");
		await wrapper.vm.$nextTick();
		expect(pollCard.text()).toContain("100%");

		const sourceCanvas = document.createElement("canvas");
		sourceCanvas.width = 400;
		sourceCanvas.height = 300;
		const rawOut = renderRoomCanvasExport({ sourceCanvas, style: "raw", roomId: "123456", roomName: "Test", pageNumber: 1 });
		expect(rawOut.width).toBe(400);
		expect(rawOut.height).toBe(300);
		const cardOut = renderRoomCanvasExport({ sourceCanvas, style: "studio-card", roomId: "123456", roomName: "Test", pageNumber: 1 });
		expect(cardOut.width).toBeGreaterThan(400);
		const bpOut = renderRoomCanvasExport({ sourceCanvas, style: "blueprint", roomId: "123456", roomName: "Test", pageNumber: 1 });
		expect(bpOut.height).toBeGreaterThan(300);
		const zipBlob = buildZipArchive([
			{ name: "p1.png", data: new Uint8Array([1, 2, 3, 4]) },
			{ name: "p2.png", data: new Uint8Array([5, 6, 7, 8]) },
		]);
		expect(zipBlob.type).toBe("application/zip");
		expect(zipBlob.size).toBeGreaterThan(80);

		const exportModal = mount(RoomExportStudioModal, {
			props: {
				visible: true,
				commands: [],
				currentPageId: 0,
				totalPages: 2,
				roomId: "123456",
				roomName: "Studio",
				onClose: vi.fn(),
			},
			global: { stubs: { Teleport: true } },
		});
		expect(exportModal.text()).toContain("画布导出工坊");
		expect(exportModal.text()).toContain("纯净原图");
		expect(exportModal.text()).toContain("框选导出区域");
		exportModal.unmount();

		wrapper.unmount();
	});

	it("ApgPanel separates extension cartridges from native core modules and preserves APG contracts", async () => {
		const onToggle = vi.fn();
		const onClose = vi.fn();
		const onClosePanel = vi.fn();
		const wrapper = mount(ApgPanel, {
			props: {
				catalog: {
					version: 1,
					plugins: [
						{
							enabled: true,
							manifest: {
								manifestVersion: 2,
								id: "aevia.native-brushes",
								name: "画笔套件",
								version: "1.0.0",
								scope: "system",
								contributes: { tools: [{ id: "pen", label: "钢笔", base: "pen" }] },
							},
						},
						{
							enabled: true,
							manifest: {
								manifestVersion: 2,
								id: "aevia.cursor-reactions",
								name: "光标对话泡与表情礼花",
								version: "1.0.0",
								scope: "user",
								contributes: {
									commands: [{ id: "burst-party", label: "🎉 庆祝", shortcut: "Alt+Shift+1" }],
								},
							},
						},
					],
				},
				enabled: () => true,
				busy: "",
				preview: { pluginId: "aevia.cursor-reactions", text: "礼花已发射" },
				ready: true,
				visible: true,
				onToggle,
				onClose,
				onClosePanel,
			},
		});

		expect(wrapper.find('[data-testid="apg-panel"]').exists()).toBe(true);
		expect(wrapper.findAll("[data-apg-plugin]")).toHaveLength(2);
		expect(wrapper.findAll('[data-apg-plugin^="aevia.native-"] button')).toHaveLength(0);
		expect(wrapper.findAll("[data-apg-command]")).toHaveLength(0);

		await wrapper.find('[data-apg-plugin="aevia.cursor-reactions"] button[role="switch"]').trigger("click");
		expect(onToggle).toHaveBeenCalledWith("aevia.cursor-reactions", false);

		expect(wrapper.find('[role="status"]').text()).toContain("礼花已发射");
		await wrapper.find('[role="status"] button').trigger("click");
		expect(onClose).toHaveBeenCalled();

		await wrapper.find('button[aria-label="关闭插件面板"]').trigger("click");
		expect(onClosePanel).toHaveBeenCalled();
		wrapper.unmount();

		const onRun = vi.fn();
		const onOpenPluginManager = vi.fn();
		const toolbar = mount(RoomToolbar, {
			props: {
				activeMenu: "plugins",
				currentTool: "pen",
				currentColor: "#000000",
				currentSize: 4,
				currentStrokePattern: "solid",
				currentSticker: "✨",
				apgCommands: [
					{
						id: "burst-party",
						label: "🎉 庆祝",
						shortcut: "Alt+Shift+1",
						pluginId: "aevia.cursor-reactions",
						pluginName: "光标对话泡与表情礼花",
						scope: "user",
					},
				],
				apgReady: true,
				runApgCommand: onRun,
				onOpenPluginManager,
				isFullscreen: false,
				isToolbarCollapsed: false,
				toggleFullscreen: vi.fn(),
				toggleMenu: vi.fn(),
				setTool: vi.fn(),
				setColor: vi.fn(),
				setStrokePattern: vi.fn(),
				setSticker: vi.fn(),
				clearCanvas: vi.fn(),
				undo: vi.fn(),
				redo: vi.fn(),
				updateCurrentSize: vi.fn(),
				setSizePreview: vi.fn(),
				onToggleCollapsed: vi.fn(),
			},
		});
		await toolbar.find('[data-apg-command="aevia.cursor-reactions:burst-party"]').trigger("click");
		expect(onRun).toHaveBeenCalledWith("aevia.cursor-reactions", "burst-party");
		toolbar.unmount();
	});

	it("RoomDesignGuidesOverlay handles blueprint grids, guides, redline ruler, and Before/After snapshot compare", async () => {
		const fakeCanvas = document.createElement("canvas");
		fakeCanvas.width = 200;
		fakeCanvas.height = 120;
		fakeCanvas.toDataURL = vi.fn(() => "data:image/png;base64,AAAA");
		const wrapper = mount(RoomDesignGuidesOverlay, {
			props: { getSourceCanvas: () => fakeCanvas },
		});
		const vm = wrapper.vm as unknown as {
			handleDesignEffect: (payload: Record<string, unknown>) => void;
		};

		vm.handleDesignEffect({ kind: "blueprint-guides", action: "toggle-grid", grid: "golden" });
		await wrapper.vm.$nextTick();
		expect(wrapper.text()).toContain("黄金分割");

		vm.handleDesignEffect({ kind: "blueprint-guides", action: "toggle-ruler" });
		await wrapper.vm.$nextTick();
		expect(wrapper.find('[data-testid="blueprint-ruler-layer"]').exists()).toBe(true);

		vm.handleDesignEffect({ kind: "blueprint-guides", action: "clear" });
		await wrapper.vm.$nextTick();
		expect(wrapper.find('[data-testid="blueprint-ruler-layer"]').exists()).toBe(false);

		vm.handleDesignEffect({ kind: "snapshot-compare", action: "capture" });
		await wrapper.vm.$nextTick();
		expect(wrapper.find('[data-testid="snapshot-compare-bar"]').exists()).toBe(true);

		vm.handleDesignEffect({ kind: "snapshot-compare", action: "toggle" });
		await wrapper.vm.$nextTick();
		expect(wrapper.find('[data-testid="snapshot-compare-curtain"]').exists()).toBe(true);

		vm.handleDesignEffect({ kind: "snapshot-compare", action: "clear" });
		await wrapper.vm.$nextTick();
		expect(wrapper.find('[data-testid="snapshot-compare-bar"]').exists()).toBe(false);
		wrapper.unmount();
	});
});
