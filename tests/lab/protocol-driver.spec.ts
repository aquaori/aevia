import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocketServer } from "ws";
import { ProtocolClient } from "../../apps/frontend/tests/e2e/external/protocol-driver";
import type { ExternalConfig } from "../../apps/frontend/tests/e2e/external/types";

let server: WebSocketServer | undefined;
let client: ProtocolClient | undefined;
let releaseAck: (() => void) | undefined;
afterEach(async () => { client?.close(); for (const socket of server?.clients ?? []) socket.terminate(); await new Promise<void>(resolve => server ? server.close(()=>resolve()) : resolve()); vi.unstubAllGlobals(); });
async function setup(reject: boolean) {
 releaseAck=undefined;
 server=new WebSocketServer({port:0}); await new Promise<void>(resolve=>server!.once("listening",resolve));
 const address=server.address(); if(typeof address!=="object" || !address) throw new Error("No server address");
 server.on("connection",socket=>{ socket.send(JSON.stringify({type:"init-meta",data:{userId:"trusted"}})); socket.on("message",raw=>{
  const message=JSON.parse(raw.toString()); socket.send(JSON.stringify({type:"ack.accepted",data:{cmdId:"unrelated"}}));
  releaseAck=()=>socket.send(JSON.stringify({type:reject?"op-rejected":"ack.accepted",data:{cmdId:message.data.id}})); if(reject)releaseAck();
 }); });
 vi.stubGlobal("fetch",async()=>({ok:true,json:async()=>({data:{ticket:"ticket"}})}));
 client=new ProtocolClient({apiUrl:"http://fixture",wsUrl:`ws://127.0.0.1:${address.port}`} as ExternalConfig,{roomId:"room",userName:"test",userId:"user",token:"token"}); await client.connect(); return client;
}
describe("external commit timing",()=>{
 it("separates send completion from the matching durable ACK",async()=>{
  const driver=await setup(false); const sent=vi.fn();let committed=false;
  const operation=driver.sendCommittedStroke({points:[{x:.2,y:.2}],commandId:"ours",waitForCommit:true,onSent:sent}).then(()=>{committed=true;});
  await vi.waitFor(()=>expect(releaseAck).toBeDefined()); expect(sent).toHaveBeenCalledOnce(); expect(committed).toBe(false); releaseAck!();
  await operation;expect(committed).toBe(true);expect(driver.metrics.bytesSent).toBeGreaterThan(0);
 });
 it("reports a matching rejection as failure",async()=>{
  const driver=await setup(true);await expect(driver.sendCommittedStroke({points:[{x:.2,y:.2}],waitForCommit:true})).rejects.toThrow("stroke rejected");
 });
});
