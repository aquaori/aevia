import type { Browser, Page } from "playwright";
import type { GateCase, GateScenario, ValidityReason, ValidityStatus } from "../../../../../tests/report/contract";
import type { LabCaseEvaluation } from "./lab/types";

export type RunMode = "headless" | "headed";
export type EnvironmentId = "gpu_cpuHigh" | "gpu_cpuLow" | "noGpu_cpuHigh" | "noGpu_cpuLow";
export type ReportFormat = "html" | "json" | "both";
export type RunnerAction = "run" | "set-baseline" | "import-history";
export type FailOnPerformance = "none" | "suspected" | "confirmed" | "all";
export type HistoryChannel = "normal" | "anomaly";
export type CaseSet = "standard" | "resilience" | "boundary" | "sustained" | "all";
export type SuiteId =
	| "harness-health"
	| "correctness-smoke"
	| "correctness-full"
	| "performance-external";

export type FailureType = "none" | "harness" | "correctness" | "performance" | "boundary" | "timeout";
export type CaseStatus = "passed" | "failed";
export type CaseCategory = "harness" | "correctness" | "performance" | "boundary";

export interface ExternalConfig {
	action: RunnerAction;
	apiUrl: string;
	wsUrl: string;
	frontendUrl: string;
	reportDir: string;
	reportFormat: ReportFormat;
	mode: RunMode;
	suite: SuiteId;
	caseSet: CaseSet;
	scales: number[];
	boundaryScales: number[];
	concurrencyLevels: number[];
    concurrencyWorkload?: "fixed-per-client" | "fixed-total";
	latencies: number[];
	runs: number;
	warmup: number;
	matrix: boolean;
	environment: EnvironmentId;
	cpuThrottle: number;
	gpu: "on" | "off";
	baselineFile: string;
	baselineSource?: string;
	saveBaseline: boolean;
	budgetsFile?: string;
	historyFile: string;
	noisePercent: number;
	regressionPercent: number;
	regressionAbsoluteMs: number;
	learnWindow: number;
	learnMinSamples: number;
	learnZScore: number;
	confirmWindow: number;
	confirmMinFailures: number;
	stableImprovementRuns: number;
	failOnPerformance: FailOnPerformance;
	importCurrentToHistory: boolean;
	caseTimeoutMs: number;
	seedTimeoutMs: number;
	boundaryPointsPerStroke: number;
	freezeMs: number;
	heapSnapshot: boolean;
	/** Only run cases whose case id is in this list (empty = no id filter). */
	caseIds: string[];
	/** Only run cases whose `<id>|<environment>|<scale>` key is in this list. */
	caseKeys: string[];
	/** Lab instrumentation collection (`--lab=on|off`, default on). */
	labEnabled: boolean;
}

export interface MetricMap {
	[key: string]: number | string | boolean | null | undefined;
}

export interface CaseResult {
	conditions?: import("./conditions").PerformanceConditions;
	performanceQualification?: "passed" | "failed" | "inconclusive";
	id: string;
	title?: string;
	description?: string;
	category?: CaseCategory;
	environment?: EnvironmentId;
	runMode?: RunMode;
	scale?: number;
	status: CaseStatus;
	failureType: FailureType;
	durationMs: number;
	metrics: MetricMap;
	externalMetrics?: MetricMap;
	samples?: CaseSample[];
	aggregate?: Record<string, MetricStats>;
	regression?: CaseRegression;
	learning?: CaseLearning;
	error?: string;
	artifacts?: string[];
	/** Instrumented metrics (same names as external metrics when comparable). */
	instrumented?: MetricMap;
	measurementSource?: "instrumented" | "external" | "hybrid";
	/** instrumented - external deltas for witness metrics. */
	witnessDeltaMs?: MetricMap;
	/** Measurement gate judgement; consumed by runner.ts to build lab-gate.json. */
	lab?: LabCaseEvaluation;
}

export interface CaseSample {
	run: number;
	warmup: boolean;
	status: CaseStatus;
	durationMs: number;
	metrics: MetricMap;
	qualityStatus?: "valid" | "invalid_quality" | "outlier";
	qualityReason?: string;
	error?: string;
	instrumented?: MetricMap;
	measurementSource?: "instrumented" | "external" | "hybrid";
	witnessDeltaMs?: MetricMap;
	/** Measurement validity codes raised while collecting this sample. */
	labCodes?: string[];
	pageErrors?: string[];
}

export interface MetricStats {
	min: number;
	median: number;
	mean: number;
	p95: number;
	max: number;
}

export interface BaselineCaseSnapshot {
	conditions?: import("./conditions").PerformanceConditions;
	id: string;
	environment?: EnvironmentId;
	runMode?: RunMode;
	scale?: number;
	metrics: MetricMap;
}

export interface BaselineFile {
	version: 1;
	createdAt: string;
	sourceReport?: string;
	suite?: SuiteId;
	cases: Record<string, BaselineCaseSnapshot>;
}

export interface BudgetMetricRule {
	max?: number;
}

export interface BudgetCaseRule {
	metrics: Record<string, BudgetMetricRule>;
}

export interface BudgetFile {
	sourceBaselineSha256?: string;
	version: 1;
	cases: Record<string, BudgetCaseRule>;
}

export interface RegressionCheck {
	metric: string;
	label: string;
	source: "baseline" | "budget";
	status: "passed" | "failed" | "missing";
	trend: "improved" | "regressed" | "unchanged";
	current: number;
	baseline?: number;
	allowedMax?: number;
	delta?: number;
	deltaPercent?: number;
	thresholdPercent?: number;
	thresholdAbsoluteMs?: number;
	message: string;
}

export interface CaseRegression {
	caseKey: string;
	id: string;
	environment?: EnvironmentId;
	status: "passed" | "failed" | "missing";
	checks: RegressionCheck[];
}

export interface PerformanceHistoryEntry {
	conditionHash?: string;
	version: 1;
	suite: SuiteId;
	sourceReport: string;
	reportGeneratedAt: string;
	importedAt: string;
	channel: HistoryChannel;
	caseKey: string;
	id: string;
	environment?: EnvironmentId;
	runMode?: RunMode;
	scale?: number;
	metric: string;
	value: number;
	status: CaseStatus;
	failureType: FailureType;
	anomalyType?: "case_failure" | "invalid_sample_ratio" | "outlier_sample_ratio";
	qualityReason?: string;
}

export interface LearnedRegressionCheck {
	caseKey: string;
	metric: string;
	label: string;
	status: "insufficient_history" | "normal" | "suspected" | "confirmed";
	current: number;
	sampleCount: number;
	learnedMedian?: number;
	learnedMad?: number;
	learnedSigma?: number;
	learnedLowerBound?: number;
	learnedUpperBound?: number;
	delta?: number;
	deltaPercent?: number;
	zScore?: number;
	recentAboveThreshold?: number;
	message: string;
}

export interface LearnedAnomalyCheck {
	caseKey: string;
	metric: string;
	label: string;
	status: "insufficient_history" | "stable" | "watch" | "recurring" | "rule_suspected";
	current: number;
	sampleCount: number;
	recentMedian?: number;
	recentMean?: number;
	recentUpperBound?: number;
	recentAboveThreshold?: number;
	message: string;
}

export interface BaselineRecommendation {
	caseKey: string;
	metric: string;
	label: string;
	status: "none" | "suggested";
	currentBaseline?: number;
	recommendedBaseline?: number;
	sampleCount: number;
	improvementPercent?: number;
	message: string;
}

export interface BaselineHealthCheck {
	caseKey: string;
	metric: string;
	label: string;
	status: "healthy" | "too_strict" | "too_loose" | "unknown";
	currentBaseline?: number;
	learnedMedian?: number;
	learnedUpperBound?: number;
	message: string;
}

export interface CaseLearning {
	caseKey: string;
	id: string;
	environment?: EnvironmentId;
	status: "insufficient_history" | "normal" | "suspected" | "confirmed";
	checks: LearnedRegressionCheck[];
	anomalyChecks: LearnedAnomalyCheck[];
	baselineHealth: BaselineHealthCheck[];
	recommendations: BaselineRecommendation[];
}

export interface LearningSummary {
	historyEntries: number;
	learnedChecks: number;
	insufficientHistory: number;
	normal: number;
	suspected: number;
	confirmed: number;
	anomalyChecks: number;
	anomalyStable: number;
	anomalyWatch: number;
	anomalyRecurring: number;
	ruleSuspected: number;
	baselineRecommendations: number;
}

export interface ExternalRunSummary {
	total: number;
	passed: number;
	failed: number;
	performanceRegressionFailures: number;
	baselineComparisons: number;
	budgetComparisons: number;
	learningSuspected: number;
	learningConfirmed: number;
	learningRecurringAnomalies: number;
	learningRuleSuspected: number;
	baselineRecommendations: number;
	hardBoundaryCount: number;
	softBoundaryCount: number;
}

export interface ExternalObservabilityArtifact {
	kind: string;
	label: string;
	path: string;
	bytes?: number;
	endpoint?: string;
	collectedAt: string;
}

export interface ExternalObservability {
	source: "go-pprof";
	enabled: boolean;
	pprofUrl?: string;
	cpuProfileSeconds?: number;
	outputDir?: string;
	startedAt: string;
	finishedAt?: string;
	artifacts: ExternalObservabilityArtifact[];
	errors: string[];
}

export interface ExternalValidity {
	/** Whether lab instrumentation collection was enabled for this run. */
	enabled: boolean;
	status: ValidityStatus;
	aborted: boolean;
	cases: GateCase[];
	scenarios: GateScenario[];
	instrumentation: {
		enabled: boolean;
		contractVersion: number | null;
		missingMarks: string[];
	};
	reasons: ValidityReason[];
}

export interface ExternalReport {
	version: 1;
	generatedAt: string;
	validity?: ExternalValidity;
	run?: {
		id: string;
		sourceRevision: string;
		dirtyPatchSha256: string;
	};
	config: Pick<
		ExternalConfig,
		| "action"
		| "reportFormat"
		| "mode"
		| "suite"
		| "caseSet"
		| "scales"
		| "boundaryScales"
		| "concurrencyLevels"
		| "latencies"
		| "runs"
		| "warmup"
		| "matrix"
		| "environment"
		| "cpuThrottle"
		| "gpu"
		| "baselineFile"
		| "budgetsFile"
		| "historyFile"
		| "noisePercent"
		| "regressionPercent"
		| "regressionAbsoluteMs"
		| "learnWindow"
		| "learnMinSamples"
		| "learnZScore"
		| "confirmWindow"
		| "confirmMinFailures"
		| "stableImprovementRuns"
		| "failOnPerformance"
		| "importCurrentToHistory"
		| "caseTimeoutMs"
		| "seedTimeoutMs"
		| "boundaryPointsPerStroke"
		| "freezeMs"
		| "heapSnapshot"
		| "caseIds"
		| "caseKeys"
		| "labEnabled"
	>;
	summary: ExternalRunSummary;
	results: CaseResult[];
	regressions: CaseRegression[];
	learning: LearningSummary;
	learnedRegressions: CaseLearning[];
	baselineRecommendations: BaselineRecommendation[];
	observability?: ExternalObservability;
}

export interface SuiteContext {
	browser: Browser;
	config: ExternalConfig;
	reportRoot: string;
	artifactRoot: string;
}

export interface RoomCredentials {
	token: string;
	userId: string;
}

export interface RoomUser {
	roomId: string;
	userName: string;
	token: string;
	userId: string;
	expiresAt?: number | null;
}

export interface CanvasSample {
	signature: string;
	nonBlankRatio: number;
	width: number;
	height: number;
	pixels?: number[];
	source: "canvas-readback" | "screenshot";
}

export interface Roi {
	x: number;
	y: number;
	width: number;
	height: number;
}

export interface BrowserPage {
	page: Page;
	close: () => Promise<void>;
}
