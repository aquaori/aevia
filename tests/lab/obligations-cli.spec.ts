import { execFileSync } from "node:child_process";
import path from "node:path";
import { expect, it } from "vitest";

it("starts the actual quick-gate CLI through the Node/tsx ESM boundary", () => {
 const output=execFileSync(process.execPath,[path.resolve("node_modules/tsx/dist/cli.mjs"),path.resolve("scripts/ci-check-obligations.mjs"),"--base=HEAD","--head=HEAD"],{cwd:process.cwd(),encoding:"utf8",timeout:30000});
 expect(output).toContain("[ci-check-obligations]");
},30000);
