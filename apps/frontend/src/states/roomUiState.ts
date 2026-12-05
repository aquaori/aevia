// File role: page-scoped UI state for menus, dialogs, fullscreen, and lightweight view flags.
import { ref, watch } from "vue";

export const createRoomUiState = () => {
	const activeMenu = ref<"pen" | "eraser" | "color" | "more" | "plugins" | null>(null);
	const headerMenuOpen = ref(false);
	const showShortcuts = ref(false);
	const showPluginPanel = ref(false);
	const isFullscreen = ref(false);
	const hasCopied = ref(false);
	const showEraserCursor = ref(false);
	const showSizePreview = ref(false);
	const showPageOverview = ref(false);
	const showMemberList = ref(false);
	const isToolbarCollapsed = ref(localStorage.getItem("wb_toolbar_collapsed") === "true");

	watch(isToolbarCollapsed, (val) => {
		localStorage.setItem("wb_toolbar_collapsed", val.toString());
	});

	return {
		activeMenu,
		headerMenuOpen,
		showShortcuts,
		showPluginPanel,
		isFullscreen,
		hasCopied,
		showEraserCursor,
		showSizePreview,
		showPageOverview,
		showMemberList,
		isToolbarCollapsed,
	};
};

