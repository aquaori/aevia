import { execFileSync } from "node:child_process";
import type { CaseResult, SuiteContext } from "./types";
import { createRoomWithUsers, joinRoom, ProtocolClient } from "./protocol-driver";
import { drawLine, openRoomPage, readPageDiagnostics } from "./ui-driver";
import { captureCanvasSample, compareCanvasPages, waitForCanvasChange, waitForVisibleScreenshotContent } from "./canvas-observer";

/** Deployment CLI controls both guest clients; the browser cannot grant a disabled tool. */
export async function runNativePluginTools(context: SuiteContext): Promise<Omit<CaseResult, "id" | "durationMs">> {
 const binary = process.env.AEVIA_TEST_APG_BINARY, dir = process.env.AEVIA_TEST_APG_DIR;
 if (!binary || !dir) throw new Error("Native tools require the managed APG fixture");
 const cli = (verb: string) => execFileSync(binary, ["--dir", dir, verb, "aevia.native-brushes"], { env: { ...process.env, APG_TRUST_STORE: dir + "/trust.json", APG_TRUST_POLICY: "require-signed" }, timeout: 15000 });
 const { roomId, users } = await createRoomWithUsers(context.config, ["NativeGuestA", "NativeGuestB"]);
 const createdTools: string[] = [];
 const strokeRoi = {x:230,y:280,width:240,height:160};
 const a = await openRoomPage(context.browser, context.config, users[0]!, async page => {
  page.on("websocket", socket => socket.on("framesent", ({ payload }) => {
   if (typeof payload !== "string") return;
   const message = JSON.parse(payload), operation = message.data?.cmd?.sceneOperation;
   if (operation?.kind === "element.create") createdTools.push(operation.payload.descriptor.toolId);
  }));
 });
 let b: typeof a | undefined, late: typeof a | undefined;
 let disabled = false;
 const protocol = new ProtocolClient(context.config, users[0]!);
 const waitForPen = async (client: typeof a, timeoutMs: number, description: string) => {
  try {
   await waitForVisibleScreenshotContent(client.page, { timeoutMs, roi:strokeRoi });
  } catch (error) {
   const evidence = readPageDiagnostics(client.page);
   throw new Error(`${description}: ${error}; recent frames: ${JSON.stringify(evidence?.frames.slice(-12))}`, { cause: error });
  }
 };
 try {
  b = await openRoomPage(context.browser, context.config, users[1]!);
  for (const client of [a, b]) {
   await client.page.getByRole("button", { name: "更多房间菜单", exact: true }).click();
   await client.page.getByTestId("header-open-plugins").click();
   if (await client.page.locator('[data-apg-plugin^="aevia.native-"] button').count()) throw new Error("A guest can manage a native system plugin");
   await client.page.getByRole("button", { name: "关闭插件面板", exact: true }).click();
  }
  await a.page.getByRole("button", { name: "画笔工具", exact: true }).waitFor({ timeout: 20000 });
  await a.page.keyboard.press("p");
  await drawLine(a.page, 250, 300, 450, 420, 8);
  await waitForPen(b, 15000, `Peer did not render the initial pen stroke (sent tools: ${createdTools.join(", ")})`);
  if (createdTools[0] !== "pen") throw new Error("System brush plugin did not enable the pen");
  await protocol.connect();
  cli("disable"); disabled = true;
  for (const client of [a, b]) await client.page.getByRole("button", { name: "画笔工具", exact: true }).waitFor({state:"hidden",timeout:20000});
  const count = createdTools.length;
  for (const client of [a, b]) { await client.page.keyboard.press("p"); await drawLine(client.page, 650, 500, 800, 550, 8); }
  if (createdTools.length !== count) throw new Error("A disabled brush still created a new stroke");
  let rejected = false;
  try { await protocol.sendCommittedStroke({ commandId:"native-forged", points:[{x:.6,y:.2},{x:.8,y:.3}],waitForCommit:true }); }
  catch (error) { if (!String(error).includes("PLUGIN_DISABLED")) throw error; rejected = true; }
  if (!rejected) throw new Error("The server accepted a forged stroke while brushes were disabled");
  await Promise.all([a.page.waitForResponse(response => response.url().endsWith("/api/apg/catalog") && response.status() === 200), a.page.reload()]);
  await waitForPen(a, 20000, "Reload did not restore the existing pen stroke");
  if (await a.page.getByRole("button", { name: "画笔工具", exact: true }).count()) throw new Error("Reload restored the disabled default pen");
  late = await openRoomPage(context.browser, context.config, await joinRoom(context.config, roomId, "NativeReplay"));
  await waitForPen(late, 20000, "The late joiner did not replay the existing pen stroke");
  const live = await compareCanvasPages(a.page, b.page, {threshold:.012}), replay = await compareCanvasPages(a.page, late.page, {threshold:.012});
  if (live.diffRatio > live.passThreshold || replay.diffRatio > replay.passThreshold) throw new Error("Plugin revocation changed existing scene replay");
  cli("enable"); disabled = false;
  for (const client of [a,b]) await client.page.getByRole("button", {name:"画笔工具",exact:true}).waitFor({timeout:20000});
  const resumedRoi = {x:230,y:430,width:240,height:80};
  const before = await captureCanvasSample(b.page,resumedRoi);
  await a.page.keyboard.press("p"); await drawLine(a.page, 250, 450, 450, 480, 8);
  await waitForCanvasChange(b.page,before,{timeoutMs:15000,roi:resumedRoi});
  if (createdTools.length <= count || createdTools.at(-1) !== "pen") throw new Error("Re-enabling did not restore native pen writes");
  return {status:"passed",failureType:"none",metrics:{liveDifference:live.diffRatio,replayDifference:replay.diffRatio,forgedStrokeRejected:1}};
 } finally {
  if (disabled) cli("enable");
  protocol.close(); await late?.close(); await b?.close(); await a.close();
 }
}
