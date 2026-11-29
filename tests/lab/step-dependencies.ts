import type { RunStep } from "../report/contract";

export interface DependentStep { id: string; dependsOn?: string[]; requiresServices?: boolean }

/** Only failed prerequisites block a step; independent suites still collect evidence. */
export function blockedPrerequisites(step: DependentStep, records: RunStep[]): string[] {
	const ids = new Set(step.dependsOn ?? []);
	if (step.requiresServices && records.some(record => record.id === "build")) ids.add("build");
	if ((step.id === "go-test" || step.id === "go-coverage") && records.some(record => record.id === "go-package-list")) ids.add("go-package-list");
	return [...ids].filter(id => records.find(record => record.id === id)?.status !== "passed");
}
