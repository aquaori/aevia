import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import { createPinia, setActivePinia } from "pinia";
import type { Command } from "@collaborative-whiteboard/shared";
import { canvasRef } from "./canvas";
import { createLocalCommandService } from "./localCommandService";

const createCommand = (box: Command["box"]): Command => ({
	id: "cmd-1",
	type: "path",
	tool: "pen",
	color: "#000000",
	size: 4,
	points: [],
	timestamp: 0,
	userId: "user-1",
	roomId: "room-1",
	pageId: 0,
	isDeleted: false,
	lamport: 1,
	box,
});

const createService = (command: Command | Command[]) => {
	const requestDirtyRender = vi.fn();
	const requestSceneRefresh = vi.fn();
	const renderCanvas = vi.fn();
	const syncCommandState = vi.fn();
	const syncWorkerScene = vi.fn();
	const commands = ref(Array.isArray(command) ? [...command] : [command]);
	const commandMap = new Map(commands.value.map((item) => [item.id, item]));
	const currentCommandIndex = ref(0);
	const send = vi.fn(() => true);

	const service = createLocalCommandService({
		commands,
		currentCommandIndex,
		userId: ref("user-1"),
		roomId: ref("room-1"),
		currentPageId: ref(0),
		username: ref("user-1"),
		currentTool: ref<"pen" | "eraser" | "cursor">("pen"),
		commandMap,
		getCommandCount: () => commands.value.length,
		insertCommand: (item) => { commands.value.push(item); commandMap.set(item.id, item); },
		renderCanvas,
		requestDirtyRender,
		syncCommandState,
		syncWorkerScene,
		isOffscreenMainCanvas: () => true,
		requestSceneRefresh,
		setTool: vi.fn(),
		send,
	});

	return { service, commands, requestDirtyRender, requestSceneRefresh, renderCanvas, syncCommandState, syncWorkerScene, send };
};

describe("local command history rendering", () => {
 it("sends one batch before publishing optimistic members and publishes none on send failure", () => {
  const state=createService([]);
  const members=["one","two"].map(id=>({id,type:"scene-op",sceneOperation:{schemaVersion:2,opId:id,elementId:id,actorId:"user-1",roomId:"room-1",pageId:0,lamport:1,historyGroupId:"group",kind:"element.create",payload:{descriptor:{elementKind:"shape",toolId:"shape",recipeId:"shape",shape:"rectangle"}}}} as Partial<Command>));
  state.send.mockReturnValueOnce(false); expect(state.service.pushBatch(members).ok).toBe(false);
  expect(state.commands.value).toHaveLength(0);expect(state.syncCommandState).not.toHaveBeenCalled();
  expect(state.service.pushBatch(members).ok).toBe(true);expect(state.commands.value.map(command=>command.id)).toEqual(["one","two"]);
  expect(state.send.mock.calls[1]).toEqual(["scene-batch",expect.objectContaining({batchId:expect.any(String),commands:expect.arrayContaining([expect.objectContaining({id:"one"}),expect.objectContaining({id:"two"})])})]);
 });

	beforeEach(() => setActivePinia(createPinia()));
	afterEach(() => {
		canvasRef.value = null;
	});

	it("sends clear to the worker without rebuilding the full scene", () => {
		const state = createService([]);
		expect(state.service.clearCanvas().ok).toBe(true);
		expect(state.syncCommandState).toHaveBeenCalledWith(expect.objectContaining({ sceneOperation: expect.objectContaining({ kind: "page.clear" }) }));
		expect(state.renderCanvas).not.toHaveBeenCalled();
	});

	it("rebuilds the worker from loaded history when undoing a clear", () => {
		const state = createService([]);
		expect(state.service.clearCanvas().ok).toBe(true);
		expect(state.service.undo().ok).toBe(true);
		expect(state.syncWorkerScene).toHaveBeenCalledWith(expect.arrayContaining([
			expect.objectContaining({ sceneOperation: expect.objectContaining({ kind: "page.clear" }) }),
			expect.objectContaining({ sceneOperation: expect.objectContaining({ kind: "history.toggle" }) }),
		]), 0, []);
		expect(state.requestSceneRefresh).toHaveBeenCalledOnce();
		expect(state.syncWorkerScene.mock.invocationCallOrder[0]).toBeLessThan(state.requestSceneRefresh.mock.invocationCallOrder[0]!);
	});

	it("represents legacy undo and redo as immutable scene operations", () => {
		const canvas = document.createElement("canvas");
		canvas.width = 1000;
		canvas.height = 500;
		canvasRef.value = canvas;
		const state = createService(
			createCommand({ minX: 0.25, minY: 0.25, maxX: 0.5, maxY: 0.5, width: 0.25, height: 0.25 })
		);

		expect(state.service.undo().ok).toBe(true);
		expect(state.service.redo().ok).toBe(true);

		expect(state.requestDirtyRender).not.toHaveBeenCalled();
		expect(state.requestSceneRefresh).not.toHaveBeenCalled();
		expect(state.renderCanvas).not.toHaveBeenCalled();
		expect(state.syncCommandState).toHaveBeenCalledTimes(2);
		expect(state.syncCommandState.mock.calls[0]?.[0].sceneOperation?.kind).toBe("element.delete");
		expect(state.syncCommandState.mock.calls[1]?.[0].sceneOperation?.kind).toBe("history.toggle");
		expect(state.send.mock.calls.every(([type]) => type === "push-cmd")).toBe(true);
	});

	it("does not depend on legacy command bounds", () => {
		canvasRef.value = document.createElement("canvas");
		const state = createService(
			createCommand({ minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 })
		);

		expect(state.service.undo().ok).toBe(true);

		expect(state.requestDirtyRender).not.toHaveBeenCalled();
		expect(state.requestSceneRefresh).not.toHaveBeenCalled();
		expect(state.renderCanvas).not.toHaveBeenCalled();
	});

	it("rejects every legacy write path before transport", () => {
		const state = createService(
			createCommand({ minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 })
		);

		expect(state.service.pushCommand({ type: "path" }).ok).toBe(false);
		expect(state.send).not.toHaveBeenCalled();
	});

	it("discards an abandoned redo branch after a new local edit", () => {
		const state = createService(createCommand({ minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 }));
		const add = (id: string) => state.service.pushCommand({
			id, type: "scene-op", sceneOperation: {
				schemaVersion: 2, opId: id, elementId: id, actorId: "user-1", roomId: "room-1", pageId: 0,
				lamport: 1, historyGroupId: id, kind: "element.create",
				payload: { descriptor: { elementKind: "path", toolId: "pen", recipeId: "stroke", style: { color: "#000", size: 3 } } },
			},
		});
		add("a"); add("b"); add("c");
		expect(state.service.undo().ok).toBe(true);
		expect(state.service.undo().ok).toBe(true);
		add("d"); add("e");
		expect(state.service.undo().ok).toBe(true);
		expect(state.service.undo().ok).toBe(true);
		const reloaded = createService(state.commands.value);
		expect(reloaded.service.redo().command?.id).toBe("d");
		expect(reloaded.service.redo().command?.id).toBe("e");
		expect(reloaded.service.redo().ok).toBe(false);
	});
});
