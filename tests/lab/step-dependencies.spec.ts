import { describe, expect, it } from "vitest";
import { blockedPrerequisites } from "./step-dependencies";
import type { RunStep } from "../report/contract";

describe("evidence step dependencies", () => {
	const records: RunStep[] = [{ id: "build", title: "build", status: "failed" }, { id: "go-package-list", title: "list", status: "passed" }];
	it("blocks dependent browser services but keeps inventory, source and source tests independent", () => {
		expect(blockedPrerequisites({ id: "external", requiresServices: true }, records)).toEqual(["build"]);
		for (const id of ["lab-inventory", "source-check", "frontend-tests", "go-test"]) expect(blockedPrerequisites({ id }, records)).toEqual([]);
	});
	it("fails closed on missing explicit dependencies and preserves all blockers", () => {
		expect(blockedPrerequisites({ id: "extra", dependsOn: ["missing", "build"] }, records)).toEqual(["missing", "build"]);
	});
});
