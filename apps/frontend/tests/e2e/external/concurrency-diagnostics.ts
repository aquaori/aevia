import { Session } from "node:inspector/promises";
import { writeFileSync } from "node:fs";
import path from "node:path";
import type { Browser, Page } from "playwright";
import { bottomUp, collectBrowser } from "../../../../../tests/profile/collectors";

/** Opt-in diagnostic profiles are kept separate from the uninstrumented samples. */
export async function startConcurrencyDiagnostics(browser: Browser, pages: Page[], dir: string) {
 if (process.env.AEVIA_CONCURRENCY_TRACE !== "1") return undefined;
 const stopBrowser = await collectBrowser(browser,pages,"timeline",dir,false,{durationMs:0});
 const driver = new Session(); driver.connect(); await driver.post("Profiler.enable"); await driver.post("Profiler.start");
 let stopped: Promise<void> | undefined;
 return () => stopped ??= (async () => {
  const result=await driver.post("Profiler.stop");driver.disconnect();
  writeFileSync(path.join(dir,"driver.cpuprofile"),JSON.stringify(result.profile));
  writeFileSync(path.join(dir,"driver-bottom-up.json"),JSON.stringify(bottomUp(result.profile),null,2));
  const browserResult=await stopBrowser();writeFileSync(path.join(dir,"collector-result.json"),JSON.stringify(browserResult,null,2));
 })();
}
