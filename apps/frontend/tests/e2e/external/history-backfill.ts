import path from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";
import type { CaseResult, SuiteContext } from "./types";
import { createRoomWithUsers, joinRoom, ProtocolClient } from "./protocol-driver";
import { drawLine, openRoomPage } from "./ui-driver";
import { compareCanvasPages, waitForStableCanvas } from "./canvas-observer";

/** Observes public WS traffic and browser scheduling; never reads application stores. */
export async function runHistoryBackfill(context: SuiteContext): Promise<Omit<CaseResult, "id" | "durationMs">> {
 const count = Number(process.env.AEVIA_HISTORY_RECORDS || 12000);
 const { roomId, users } = await createRoomWithUsers(context.config, ["HistorySeed", "HistoryLive"]);
 const seed = new ProtocolClient(context.config, users[0]!);
 const dir = path.join(context.config.reportDir, "artifacts", "history-backfill"); mkdirSync(dir, { recursive: true });
 let client: Awaited<ReturnType<typeof openRoomPage>> | undefined;
 let reference: typeof client;
 let trace: import("playwright").CDPSession | undefined;
 let chunks = 0, records = 0, firstChunk = 0, completeAt = 0, editStartedAt = 0;
 const errors: string[] = [];
 let metrics: Record<string, number> = {};
 try {
  await seed.connect();
  for (let index = 0; index < count; index++) await seed.sendCommittedStroke({ commandId: `history-${String(index).padStart(6,"0")}`, points: [{x:.2,y:.2},{x:.21,y:.21}], waitForCommit: index % 32 === 31 || index === count-1 });
  await seed.sendSceneOperation({ elementId: "page:0", kind: "page.clear", opId: "history-clear", payload: { before: { lamport: count*2+1, opId: "history-clear", sourceIndex: 0, subIndex: 0 } }, waitForCommit: true });
  await seed.sendCommittedStroke({ points: [{x:.7,y:.6},{x:.8,y:.6}], waitForCommit: true });
  client = await openRoomPage(context.browser, context.config, users[1]!, async page => {
   if (process.env.AEVIA_HISTORY_TRACE === "1") { trace = await page.context().newCDPSession(page); await trace.send("Tracing.start", {categories:"devtools.timeline,v8,disabled-by-default-v8.gc",transferMode:"ReturnAsStream"}); }
   page.on("pageerror", error => errors.push(error.message));
   page.on("websocket", socket => socket.on("framereceived", ({payload}) => {
    if (typeof payload !== "string") return;
    const message = JSON.parse(payload);
    if (message.type === "page-history-chunk") { chunks++; records += message.data.commands.length; firstChunk ||= performance.now(); }
    if (message.type === "page-history-complete") completeAt = performance.now();
   }));
   await page.addInitScript({ content: `(() => {
    const state = { delays: [], longTasks: [], inputDelays: [] }; window.__historyProbe = state;
    for (const type of ["pointerdown","pointermove","pointerup"]) addEventListener(type, event => { if(event.isTrusted)state.inputDelays.push({at:performance.now(),delay:Math.max(0,performance.now()-event.timeStamp)}); },{capture:true,passive:true});
    let due = performance.now()+8;
    function tick() { const now=performance.now(); state.delays.push({at:now,delay:Math.max(0,now-due)}); due=now+8; setTimeout(tick,8); } setTimeout(tick,8);
    new PerformanceObserver(list => { for (const e of list.getEntries()) state.longTasks.push({at:e.startTime,duration:e.duration}); }).observe({type:"longtask",buffered:true});
   })();` });
  });
  const limit = Date.now()+context.config.caseTimeoutMs;
  while (!firstChunk && Date.now()<limit) await client.page.waitForTimeout(10);
  if (!firstChunk) throw new Error("History stream never started");
  editStartedAt=performance.now();
  if (completeAt) throw new Error("History fixture finished before the live edit; overlap was not exercised");
  const browserStart = await client.page.evaluate(() => performance.now());
  await drawLine(client.page, 400, 330, 650, 390, 12);
  while (!completeAt && Date.now()<limit) await client.page.waitForTimeout(20);
  if (!completeAt || records !== count) throw new Error(`Incomplete backfill: ${records}/${count}, chunks=${chunks}`);
  await waitForStableCanvas(client.page, {timeoutMs:context.config.caseTimeoutMs,stableFrames:4});
  const browserEnd = await client.page.evaluate(() => performance.now());
  if (trace) {
   const finished = new Promise<{stream:string}>(resolve => trace!.once("Tracing.tracingComplete",resolve));
   await trace.send("Tracing.end"); const {stream} = await finished; let data="";
   while (true) { const part=await trace.send("IO.read",{handle:stream}); data+=part.data; if(part.eof)break; }
   await trace.send("IO.close",{handle:stream}); writeFileSync(path.join(dir,"browser-trace.json"),data);
  }
  const baselineStart = await client.page.evaluate(() => performance.now());
  await drawLine(client.page, 400, 430, 650, 490, 12);
  const baselineEnd = await client.page.evaluate(() => performance.now());
  const probe = await client.page.evaluate(({start,end,baselineStart,baselineEnd}) => {
   const state=(window as unknown as {__historyProbe:{delays:{at:number;delay:number}[];longTasks:{at:number;duration:number}[];inputDelays:{at:number;delay:number}[]}}).__historyProbe;
   const delays=state.delays.filter(e=>e.at>=start&&e.at<=end).map(e=>e.delay).sort((a,b)=>a-b);
   const during = state.inputDelays.filter(e=>e.at>=start&&e.at<=end).map(e=>e.delay).sort((a,b)=>a-b);
   const baseline = state.inputDelays.filter(e=>e.at>=baselineStart&&e.at<=baselineEnd).map(e=>e.delay).sort((a,b)=>a-b);
   const inputP95 = during[Math.floor(during.length*.95)]??0, baselineP95=baseline[Math.floor(baseline.length*.95)]??0;
   return {inputSamples:during.length,baselineInputSamples:baseline.length,inputDelayP95Ms:inputP95,baselineInputDelayP95Ms:baselineP95,inputDelayP95DeltaMs:inputP95-baselineP95,heartbeatDelayP95Ms:delays[Math.floor(delays.length*.95)]??0, observedLongTasks:state.longTasks.filter(e=>e.at>=start&&e.at<=end).length, maximumLongTaskMs:Math.max(0,...state.longTasks.filter(e=>e.at>=start&&e.at<=end).map(e=>e.duration))};
  }, {start:browserStart,end:browserEnd,baselineStart,baselineEnd});
  reference = await openRoomPage(context.browser, context.config, await joinRoom(context.config, roomId, "HistoryReplay"));
  const diff=await compareCanvasPages(client.page, reference.page,{threshold:.015,diffPath:path.join(dir,"replay-diff.png")});
  metrics={historyRecords:records,historyChunks:chunks,networkBackfillMs:completeAt-firstChunk,liveEditOverlapped:1,replayDifference:diff.diffRatio,...probe};
  if (probe.inputSamples < 5 || probe.baselineInputSamples < 5) throw new Error("Insufficient trusted input observations");
  if (errors.length || diff.diffRatio>diff.passThreshold) throw new Error(`History/live replay mismatch: ${diff.diffRatio}; ${errors.join("; ")}`);
  return {status:"passed",failureType:"none",metrics};
 } finally {
  writeFileSync(path.join(dir,"observations.json"),JSON.stringify({roomId,count,chunks,records,firstChunk,completeAt,editStartedAt,metrics,errors},null,2));
  await trace?.detach(); await reference?.close(); await client?.close(); seed.close();
 }
}
