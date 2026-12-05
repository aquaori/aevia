import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { readSourceIdentity } from "./provenance";
import { mergeGoCoverageBlocks } from "./go-coverage";
import type { RunManifest } from "./contract";

type Count = { covered: number; total: number };
type Location = { start: { line: number }; end: { line: number } };
type FileCoverage = {
	statementMap: Record<string, Location>;
	s: Record<string, number>;
	branchMap: Record<string, { locations: Location[] }>;
	b: Record<string, number[]>;
};
type CoverageSummary = Record<string, Record<string, Count>>;

const [baseDir, candidateDir] = process.argv.slice(2);
if (!baseDir || !candidateDir) throw new Error("Usage: tsx tests/report/coverage-diff.ts <baseline-run-dir> <candidate-run-dir>");

const read = <T>(dir: string, file: string): T => JSON.parse(readFileSync(path.join(dir, file), "utf8")) as T;
function loadRun(dir: string) {
	const manifest = read<RunManifest>(dir, "run-manifest.json");
	const report = read<{ runId: string; status: string }>(dir, "test-report.json");
	if (manifest.runId !== report.runId || report.status !== "passed" ||
		!manifest.steps.some(step => step.id === "source-check" && step.status === "passed")) {
		throw new Error("A passing managed coverage run is required: " + dir);
	}
	const summary = read<CoverageSummary>(dir, "frontend/coverage/coverage-summary.json");
	const files = read<Record<string, FileCoverage>>(dir, "frontend/coverage/coverage-final.json");
	if (!summary.total?.lines?.total || Object.keys(files).length === 0) throw new Error("Empty TS coverage: " + dir);
	return { manifest, summary, files, go: goCoverage(dir) };
}

function goCoverage(dir: string) {
	const [header, ...rows] = readFileSync(path.join(dir, "backend/coverage.out"), "utf8").trim().split(/\r?\n/);
	if (!header?.startsWith("mode:") || rows.length === 0) throw new Error("Empty Go coverage: " + dir);
	const packages: Record<string, Count> = {};
	for (const row of mergeGoCoverageBlocks(rows)) {
		const [block, statements, hit] = row.split(" ");
		const pkg = block!.slice(0, block!.lastIndexOf("/"));
		const count = packages[pkg] ??= { total: 0, covered: 0 };
		count.total += Number(statements);
		if (hit === "1") count.covered += Number(statements);
	}
	return packages;
}

const base = loadRun(baseDir);
const candidate = loadRun(candidateDir);
const current = readSourceIdentity(process.cwd());
if (current.revision !== candidate.manifest.source.revision ||
	current.dirtyPatchSha256 !== candidate.manifest.source.dirtyPatchSha256) {
	throw new Error("Candidate coverage does not belong to the current source");
}
const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).trimEnd();
const baseRevision = base.manifest.source.revision;
if (!baseRevision) throw new Error("Baseline source revision missing");
if (base.manifest.source.trackedChanges?.length || base.manifest.source.untrackedFiles?.length) {
	throw new Error("Use a clean baseline run");
}
const percentage = (count?: Count) => count?.total ? (100 * count.covered / count.total).toFixed(2) + "%" : "—";
const relative = (file: string) => file.replaceAll("\\", "/").match(/(?:^|\/)((?:apps\/frontend|packages\/shared)\/src\/.+)$/)?.[1] ?? file;
const relativeEntries = <T>(entries: Record<string, T>) => new Map(Object.entries(entries).map(([file, value]) => [relative(file), value]));
const baseSummary = relativeEntries(base.summary);
const candidateSummary = relativeEntries(candidate.summary);
const changed = new Set([
	...git("diff", "--name-only", baseRevision, "--", "apps/frontend/src", "packages/shared/src").split(/\r?\n/),
	...current.untrackedFiles,
]);
const changedFiles = relativeEntries(candidate.files);

console.log("# Code coverage comparison\n");
console.log("Baseline run: " + base.manifest.runId);
console.log("Candidate run: " + candidate.manifest.runId + "\n");
console.log("| TS metric | Baseline | Candidate |\n|---|---:|---:|");
for (const metric of ["lines", "statements", "functions", "branches"]) {
	console.log("| " + metric + " | " + percentage(base.summary.total?.[metric]) + " | " + percentage(candidate.summary.total?.[metric]) + " |");
}
console.log("\n| Go package | Baseline statements | Candidate statements |\n|---|---:|---:|");
for (const pkg of [...new Set([...Object.keys(base.go), ...Object.keys(candidate.go)])].sort()) {
	console.log("| " + pkg + " | " + percentage(base.go[pkg]) + " | " + percentage(candidate.go[pkg]) + " |");
}
console.log("\n| Changed TS module | Line coverage before → after | Changed executable lines | Uncovered lines | Uncovered branch arms (source lines) |\n|---|---:|---:|---|---|");
for (const file of [...changed].sort()) {
	const coverage = changedFiles.get(file);
	if (!coverage) continue;
	const changedLines = new Set<number>();
	if (current.untrackedFiles.includes(file)) {
		readFileSync(file, "utf8").split("\n").forEach((_, index) => changedLines.add(index + 1));
	} else {
		for (const [, start, count] of git("diff", "--unified=0", baseRevision, "--", file).matchAll(/^@@ .*? \+(\d+)(?:,(\d+))? @@/gm)) {
			for (let index = 0; index < Number(count ?? 1); index++) changedLines.add(Number(start) + index);
		}
	}
	const execution = new Map<number, number>();
	for (const [id, location] of Object.entries(coverage.statementMap)) {
		const line = location.start.line;
		if (changedLines.has(line)) execution.set(line, Math.max(execution.get(line) ?? 0, coverage.s[id] ?? 0));
	}
	const missed = [...execution].filter(([, hits]) => hits === 0).map(([line]) => line).sort((a, b) => a - b);
	const branches = Object.entries(coverage.branchMap).flatMap(([id, branch]) =>
		branch.locations.flatMap((location, i) => {
			const line = location.start.line;
			return changedLines.has(line) && coverage.b[id]?.[i] === 0 ? [line] : [];
		}),
	);
	console.log("| " + file + " | " + percentage(baseSummary.get(file)?.lines) + " → " +
		percentage(candidateSummary.get(file)?.lines) + " | " + (execution.size - missed.length) + "/" + execution.size +
		" | " + (missed.join(", ") || "—") + " | " + ([...new Set(branches)].sort((a, b) => a - b).join(", ") || "—") + " |");
}
