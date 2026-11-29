import { describe, expect, it } from "vitest";
import type { Command, SceneOperationEnvelopeV2 } from "@collaborative-whiteboard/shared";
import { SceneCore } from "./sceneCore";
import { encodeRenderIR, decodeRenderIR } from "./renderIRCodec";
import { compileApgSceneMutations } from "../service/apgSceneCompiler";

const shape = {kind:"shape.create",shape:"rectangle",start:{x:0.1,y:0.1},end:{x:0.3,y:0.3},color:"#112233",size:2};
const context = () => { let id=0,clock=0;return {actorId:"author",roomId:"room",pageId:0,pluginId:"aevia.test",packageDigest:"a".repeat(64),allocateId:()=>`op-${++id}`,nextLamport:()=>++clock}; };
const operation = (command: Partial<Command>) => command.sceneOperation!;

describe("persistent plugin scene output", () => {
	it("renders component fallbacks as one element and replays upgrades and undo without plugin code", () => {
		const ctx=context();
		const created=operation(compileApgSceneMutations({kind:"component.create",componentType:"card",schemaVersion:1,data:{title:"one"},fallback:[shape]},ctx)[0]!);
		const replaced=operation(compileApgSceneMutations({kind:"component.replace",elementId:created.elementId,componentType:"card",schemaVersion:2,data:{title:"two"},fallback:[{...shape,color:"#16a34a"}]},ctx)[0]!);
		const core=new SceneCore();core.applyOperation(created);core.applyOperation(replaced);
		const frame=core.getRenderIR();
		expect(new Set(frame.items.map(item=>item.atom.elementId))).toEqual(new Set([created.elementId]));
		expect(frame.items[0]?.component?.schemaVersion).toBe(2);
		expect(frame.items[0]?.atom.style.color).toBe("#16a34a");
		const decoded=decodeRenderIR(encodeRenderIR(frame));
		expect(decoded).toEqual(frame);
		const undo: SceneOperationEnvelopeV2={schemaVersion:2,kind:"history.toggle",opId:"undo",elementId:created.elementId,historyGroupId:"undo",actorId:"author",roomId:"room",pageId:0,lamport:100,payload:{targetHistoryGroupId:replaced.historyGroupId,enabled:false}};
		core.applyOperation(undo);
		expect(core.getRenderIR().items[0]?.component?.schemaVersion).toBe(1);
		expect(core.getRenderIR().items[0]?.atom.style.color).toBe("#112233");
		const replay=new SceneCore();for(const op of [created,replaced,undo])replay.applyOperation(op);
		expect(replay.getRenderIR().items.map(item=>[item.atom.elementId,item.atom.style.color,item.component])).toEqual(core.getRenderIR().items.map(item=>[item.atom.elementId,item.atom.style.color,item.component]));
	});
	it("retains unavailable image references without requesting a scene resync", () => {
		const op=operation(compileApgSceneMutations({kind:"image.create",box:{x:0.1,y:0.1,width:0.2,height:0.2},assetPath:"assets/picture.png",contentHash:"b".repeat(64),mime:"image/png",width:32,height:32},context())[0]!);
		const core=new SceneCore();core.applyOperation(op);
		expect(core.needsResync).toBe(false);
		expect(core.getRenderIR().items[0]?.atom).toMatchObject({primitive:"image",asset:{packageDigest:"a".repeat(64),contentHash:"b".repeat(64)}});
	});
	it("rejects nested components and guest-controlled package identities", () => {
		expect(()=>compileApgSceneMutations({kind:"component.create",componentType:"card",schemaVersion:1,fallback:[{kind:"component.create"}]},context())).toThrow();
		expect(()=>compileApgSceneMutations({kind:"image.create",packageDigest:"forged"},context())).toThrow();
	});
});
