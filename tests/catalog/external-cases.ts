export type ExternalCaseDefinition = {
	id: string;
	capability: string;
	oracle: string;
	ciRequired: boolean;
	knownLimitations?: string[];
};

export const EXTERNAL_CASES = {
	nativePluginTools: { id: "native-plugin-tools", capability: "native tools controlled by deployment APG plugins", oracle: "deployment CLI revokes brushes for both guests, no guest management controls exist, forged writes are rejected and replay retains existing ink; CLI re-enable restores drawing", ciRequired: true },
	historyBackfill: { id: "history-backfill-responsive", capability: "cleared history backfill alongside live editing", oracle: "all hidden records arrive while live edits remain consistent with a fresh replay; external scheduling evidence is retained", ciRequired: false },
	harnessHealth: {
		id: "harness-health",
		capability: "public websocket delivery to a rendered canvas",
		oracle: "a remote stroke changes pixels in the expected region after room creation and websocket connection",
		ciRequired: true,
	},
	correctnessSmoke: {
		id: "correctness-smoke",
		capability: "bidirectional drawing, history controls, and page navigation",
		oracle: "both clients observe drawing; undo removes only the target stroke on both clients, redo restores it, and returning from a new page restores the prior page while excluding the new page content",
		ciRequired: true,
	},
	concurrentCrossing: {
		id: "concurrent-crossing-visual-consistency",
		capability: "concurrent multi-client drawing",
		oracle: "independently captured client canvases remain within the reviewed pixel-diff threshold after concurrent crossing strokes",
		ciRequired: true,
	},
	lateJoiner: {
		id: "late-joiner-visual-consistency",
		capability: "initial state replay to a later room participant",
		oracle: "the late participant canvas converges with the existing participant canvas after replay",
		ciRequired: true,
	},
	multipageIsolation: {
		id: "protocol-multipage-isolation",
		capability: "page-specific operation replay and page navigation",
		oracle: "the expected page region is nonblank while the other page's region remains blank, then the checks reverse after navigation",
		ciRequired: true,
	},
	entryViews: {
		id: "entry-views",
		capability: "public room creation, protected invite and first drawing on a narrow viewport",
		oracle: "keyboard account dialog, created room, wrong-password retry, and the owner sees the first invited guest stroke",
		ciRequired: true,
	},
	apgOverlays: {
		id: "apg-overlays",
		capability: "remote chat, laser, reactions and spotlight",
		oracle: "the peer sees the comment and effect pixels, then receives normal ink after exiting the effects",
		ciRequired: true,
	},
	apgActivities: {
		id: "apg-activities",
		capability: "shared countdown, dot voting and option polling",
		oracle: "votes converge, a late participant sees active sessions, and ending the sessions removes the plaques",
		ciRequired: true,
	},
	apgStudio: {
		id: "apg-studio",
		capability: "templates, local guides, snapshot comparison and PNG export",
		oracle: "the peer sees the template; undo preserves prior ink; local guides and snapshots stay local; decoded PNG contains the ink",
		ciRequired: true,
	},
	apgBusiness: {
		id: "apg-official-business",
		capability: "signed official APG execution, CAS state and plugin-independent replay",
		oracle: "two browsers observe native template pixels and shared state, then a late joiner reproduces the canvas after the template plugin is disabled",
		ciRequired: true,
	},
	networkRecovery: {
		id: "resilience-network-recovery",
		capability: "reconnection after network interruption",
		oracle: "the public client returns to the expected connected state and recovers the fixture after interruption",
		ciRequired: false,
	},
	fullRenderPerformance: {
		id: "full-render",
		capability: "late-join full-scene initialization performance",
		oracle: "external browser observations record first visible content and visual settling for each configured scene scale",
		ciRequired: false,
	},
	remoteFirstPixelPerformance: {
		id: "incremental-remote-first-pixel",
		capability: "remote incremental rendering latency",
		oracle: "a public websocket stroke changes pixels in the target observer region and records elapsed time and observed frames",
		ciRequired: false,
	},
	localFirstPixelPerformance: {
		id: "local-realtime-first-pixel",
		capability: "local interaction-to-visible-pixel latency",
		oracle: "a Playwright pointer stroke changes pixels in the target region and records elapsed time and observed frames",
		ciRequired: false,
	},
	fullRenderBoundary: {
		id: "boundary-full-render-until-crash",
		capability: "large-scene rendering boundary",
		oracle: "the browser completes the configured large-scene trial without a page crash",
		ciRequired: false,
	},
	heapGrowthBoundary: {
		id: "boundary-same-page-heap-growth",
		capability: "same-page memory growth boundary",
		oracle: "external browser heap observations stay within the case's declared boundary",
		ciRequired: false,
	},
	redrawFreezeBoundary: {
		id: "boundary-incremental-redraw-freeze",
		capability: "incremental redraw responsiveness boundary",
		oracle: "the browser completes the configured redraw trial without exceeding its freeze limit",
		ciRequired: false,
	},
	undoRedoConvergence: {
		id: "undo-redo-convergence",
		capability: "multi-client history toggle convergence",
		oracle:
			"after two undo and two redo operations on one client, both client canvases stay pixel-identical at every step and the undone regions really become blank",
		ciRequired: false,
	},
	lateJoinerUndoConsistency: {
		id: "late-joiner-undo-consistency",
		capability: "initial state replay after a history toggle",
		oracle:
			"a client joining after an undo sees the same canvas as the original client: the undone stroke is absent and the retained stroke is present",
		ciRequired: false,
	},
	sustainedStrokePerformance: {
		id: "sustained-stroke",
		capability: "sustained unbroken long stroke and high-frequency short stroke burst",
		oracle:
			"sustained drawing stays responsive across long-stroke and short-burst phases and converges with a fresh late-join reference canvas",
		ciRequired: false,
	},
	multiToolCollabStress: {
		id: "multi-tool-collab-stress",
		capability: "multi-client multi-tool concurrent stress and visual convergence",
		oracle:
			"two clients concurrently drawing across pen, pencil, highlighter, shape, erase, transform, text, sticky, and undo converge with each other and a fresh observer canvas",
		ciRequired: false,
	},
	richSceneJoinPerformance: {
		id: "rich-scene-join",
		capability: "mixed-primitive, transform, and erase-mask dense scene initialization",
		oracle:
			"a late joiner entering a dense mixed-tool room reaches visual stability without errors and matches a reference canvas",
		ciRequired: false,
	},
} as const satisfies Record<string, ExternalCaseDefinition>;

export const CI_REQUIRED_EXTERNAL_CASE_IDS = Object.values(EXTERNAL_CASES)
	.filter((testCase) => testCase.ciRequired)
	.map((testCase) => testCase.id);

/**
 * Everything the full correctness suite runs: the CI-required set plus deeper
 * convergence cases that are too slow for every PR but belong to the nightly gate.
 */
export const CORRECTNESS_FULL_EXTERNAL_CASE_IDS = [
	...CI_REQUIRED_EXTERNAL_CASE_IDS,
	EXTERNAL_CASES.historyBackfill.id,
	EXTERNAL_CASES.undoRedoConvergence.id,
	EXTERNAL_CASES.lateJoinerUndoConsistency.id,
];

export const validateExternalCaseCatalog = () => {
	const errors: string[] = [];
	const ids = Object.values(EXTERNAL_CASES).map((testCase) => testCase.id);
	const duplicateIDs = ids.filter((id, index) => ids.indexOf(id) !== index);
	if (duplicateIDs.length > 0) {
		errors.push(`duplicate case ids: ${[...new Set(duplicateIDs)].join(", ")}`);
	}
	for (const testCase of Object.values(EXTERNAL_CASES)) {
		if (!testCase.capability.trim()) errors.push(`${testCase.id}: missing capability`);
		if (!testCase.oracle.trim()) errors.push(`${testCase.id}: missing observable oracle`);
	}
	if (CI_REQUIRED_EXTERNAL_CASE_IDS.length === 0) errors.push("CI case list must not be empty");
	return errors;
};
