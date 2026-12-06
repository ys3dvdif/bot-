import type { CandidateEvaluation } from "./walk-forward";
import type { Candle } from "./types";

export const EVALUATION_HISTORY_KEY = "yaqoobi-evaluation-history";
export const MAX_EVALUATION_RUNS = 30;
export const EVALUATION_SOURCE_NOTE = "Imported local CSV; file origin is not independently verified by the bot.";

export type EvaluationFoldSummary = {
  index: number;
  startAt: number;
  endAt: number;
  regime: "trend_up" | "trend_down" | "range" | "high_volatility";
  baselineReturnPct: number;
  candidateReturnPct: number;
  baselineDrawdownPct: number;
  candidateDrawdownPct: number;
  baselineExpectancy: number;
  candidateExpectancy: number;
  candidateTrades: number;
};

export type EvaluationOutcomeSummary = {
  candidateId: string;
  eligible: boolean;
  promoted: boolean;
  reason: string;
  totalTrades: number;
  medianReturnImprovementPct: number;
  worstDrawdownPct: number;
  positiveReturnFolds: number;
  worstFoldReturnImprovementPct: number;
  regimesCovered: number;
  minimumDistinctRegimes: number;
  folds: EvaluationFoldSummary[];
};

export type EvaluationPolicySnapshot = {
  initialCapital: number;
  positionPct: number;
  leverage: number;
  feePct: number;
  slippagePct: number;
  maintenanceMarginPct: number;
  liquidationFeePct: number;
  folds: number;
  testFraction: number;
  minimumTradesPerFold: number;
  minimumReturnImprovementPct: number;
  maximumDrawdownPct: number;
  minimumPositiveReturnFolds: number;
  maximumFoldUnderperformancePct: number;
  minimumDistinctRegimes: number;
};

export type HistoricalEvaluationRun = {
  id: string;
  createdAt: number;
  dataLabel: string;
  candleCount: number;
  /** Deterministic OHLCV fingerprint; absent only in legacy archived runs. */
  dataFingerprint?: string;
  firstCandleAt: number;
  lastCandleAt: number;
  baselineProfileId: string;
  sourceNote: string;
  policy: EvaluationPolicySnapshot;
  outcomes: EvaluationOutcomeSummary[];
};

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function validRun(value: unknown): value is HistoricalEvaluationRun {
  if (!value || typeof value !== "object") return false;
  const run = value as Partial<HistoricalEvaluationRun>;
  if (typeof run.id !== "string" || !run.id || !finite(run.createdAt) ||
      typeof run.dataLabel !== "string" || !run.dataLabel ||
      !Number.isInteger(run.candleCount) || (run.candleCount ?? 0) < 100 ||
      (run.dataFingerprint !== undefined && (typeof run.dataFingerprint !== "string" || !/^[a-f0-9]{16}$/.test(run.dataFingerprint))) ||
      !finite(run.firstCandleAt) || !finite(run.lastCandleAt) ||
      run.firstCandleAt! >= run.lastCandleAt! ||
      typeof run.baselineProfileId !== "string" || !run.baselineProfileId ||
      run.sourceNote !== EVALUATION_SOURCE_NOTE || !run.policy || !Array.isArray(run.outcomes)) return false;

  const policy = run.policy;
  if (![policy.initialCapital, policy.positionPct, policy.leverage, policy.feePct, policy.slippagePct,
    policy.maintenanceMarginPct, policy.liquidationFeePct, policy.testFraction,
    policy.minimumReturnImprovementPct, policy.maximumDrawdownPct, policy.maximumFoldUnderperformancePct].every(finite) ||
      !Number.isInteger(policy.minimumDistinctRegimes) || policy.minimumDistinctRegimes < 1 || policy.minimumDistinctRegimes > policy.folds ||
      !Number.isInteger(policy.minimumPositiveReturnFolds) || policy.minimumPositiveReturnFolds < 1 || policy.minimumPositiveReturnFolds > policy.folds ||
      !Number.isInteger(policy.folds) || policy.folds < 2 || policy.folds > 10 ||
      !Number.isInteger(policy.minimumTradesPerFold) || policy.minimumTradesPerFold < 1 ||
      policy.initialCapital <= 0 || policy.positionPct <= 0 || policy.positionPct > 100 ||
      policy.leverage < 1 || policy.feePct < 0 || policy.slippagePct < 0 ||
      policy.maintenanceMarginPct < 0 || policy.liquidationFeePct < 0 ||
      policy.testFraction < 0.1 || policy.testFraction > 0.4 ||
      policy.minimumReturnImprovementPct < 0 || policy.maximumDrawdownPct <= 0 || policy.maximumFoldUnderperformancePct < 0) return false;

  return run.outcomes.every((outcome) => {
    if (!outcome || typeof outcome !== "object") return false;
    const item = outcome as Partial<EvaluationOutcomeSummary>;
    if (typeof item.candidateId !== "string" || !item.candidateId ||
        typeof item.eligible !== "boolean" || typeof item.promoted !== "boolean" ||
        typeof item.reason !== "string" || !Number.isInteger(item.totalTrades) ||
        !Array.isArray(item.folds) || item.folds.length < 2 || item.folds.length > 10 ||
        !finite(item.medianReturnImprovementPct) || !finite(item.worstDrawdownPct) ||
        !Number.isInteger(item.positiveReturnFolds) || item.positiveReturnFolds < 0 || item.positiveReturnFolds > item.folds.length ||
        !finite(item.worstFoldReturnImprovementPct) ||
        !Number.isInteger(item.regimesCovered) || item.regimesCovered < 0 || item.regimesCovered > item.folds.length ||
        !Number.isInteger(item.minimumDistinctRegimes) || item.minimumDistinctRegimes < 1 || item.minimumDistinctRegimes > item.folds.length ||
        item.regimesCovered !== new Set(item.folds.map((fold) => fold.regime)).size) return false;
    return item.folds.every((fold) => fold && Number.isInteger(fold.index) &&
      finite(fold.startAt) && finite(fold.endAt) && fold.startAt < fold.endAt &&
      ["trend_up", "trend_down", "range", "high_volatility"].includes(fold.regime) &&
      finite(fold.baselineReturnPct) && finite(fold.candidateReturnPct) &&
      finite(fold.baselineDrawdownPct) && finite(fold.candidateDrawdownPct) &&
      finite(fold.baselineExpectancy) && finite(fold.candidateExpectancy) &&
      Number.isInteger(fold.candidateTrades) && fold.candidateTrades >= 0);
  });
}

export function summarizeEvaluationRun(input: {
  id: string;
  createdAt: number;
  dataLabel: string;
  candles: Candle[];
  baselineProfileId: string;
  evaluations: CandidateEvaluation[];
  policy: EvaluationPolicySnapshot;
}): HistoricalEvaluationRun {
  if (!input.id.trim() || !input.dataLabel.trim() || !input.baselineProfileId.trim() ||
      !finite(input.createdAt) || input.candles.length < 100 ||
      input.candles.some((c, index) => ![c.t, c.o, c.h, c.l, c.c, c.v].every(finite) || c.o <= 0 || c.c <= 0 || c.v < 0 || c.h < Math.max(c.o, c.c, c.l) || c.l > Math.min(c.o, c.c, c.h) || (index > 0 && c.t <= input.candles[index - 1]!.t)) ||
      !input.evaluations.length || !input.policy) throw new RangeError("Invalid historical evaluation run metadata");

  // Two independent 32-bit FNV-1a streams fingerprint the complete ordered OHLCV series.
  let hashA = 0x811c9dc5;
  let hashB = 0x9e3779b9;
  for (const candle of input.candles) {
    const encoded = [candle.t, candle.o, candle.h, candle.l, candle.c, candle.v].join("|") + ";";
    for (let index = 0; index < encoded.length; index++) {
      const code = encoded.charCodeAt(index);
      hashA = Math.imul(hashA ^ code, 0x01000193);
      hashB = Math.imul(hashB ^ code, 0x85ebca6b);
    }
  }
  const dataFingerprint = (hashA >>> 0).toString(16).padStart(8, "0") +
    (hashB >>> 0).toString(16).padStart(8, "0");
  const outcomes = input.evaluations.map((evaluation) => ({
    candidateId: evaluation.candidateId,
    eligible: evaluation.eligible,
    promoted: evaluation.promoted,
    reason: evaluation.reason,
    totalTrades: evaluation.totalTrades,
    medianReturnImprovementPct: evaluation.medianReturnImprovementPct,
    worstDrawdownPct: evaluation.worstDrawdownPct,
    positiveReturnFolds: evaluation.positiveReturnFolds,
    worstFoldReturnImprovementPct: evaluation.worstFoldReturnImprovementPct,
    regimesCovered: evaluation.regimesCovered,
    minimumDistinctRegimes: evaluation.minimumDistinctRegimes,
    folds: evaluation.folds.map((fold) => ({
      index: fold.index,
      startAt: fold.startAt,
      endAt: fold.endAt,
      regime: fold.regime,
      baselineReturnPct: fold.baseline.totalReturnPct,
      candidateReturnPct: fold.candidate.totalReturnPct,
      baselineDrawdownPct: fold.baseline.maxDrawdownPct,
      candidateDrawdownPct: fold.candidate.maxDrawdownPct,
      baselineExpectancy: fold.baseline.performance.expectancy,
      candidateExpectancy: fold.candidate.performance.expectancy,
      candidateTrades: fold.candidate.trades.length,
    })),
  }));
  const run: HistoricalEvaluationRun = {
    id: input.id,
    createdAt: input.createdAt,
    dataLabel: input.dataLabel,
    candleCount: input.candles.length,
    dataFingerprint,
    firstCandleAt: input.candles[0]!.t,
    lastCandleAt: input.candles[input.candles.length - 1]!.t,
    baselineProfileId: input.baselineProfileId,
    sourceNote: EVALUATION_SOURCE_NOTE,
    policy: { ...input.policy },
    outcomes,
  };
  if (!validRun(run)) throw new RangeError("Evaluation results contain invalid metrics");
  return run;
}

export function parseEvaluationHistory(raw: string | null): HistoricalEvaluationRun[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length > MAX_EVALUATION_RUNS || !parsed.every(validRun)) return [];
    return parsed;
  } catch {
    return [];
  }
}

export function serializeEvaluationHistory(runs: HistoricalEvaluationRun[]): string {
  if (!Array.isArray(runs) || runs.length > MAX_EVALUATION_RUNS || !runs.every(validRun)) {
    throw new TypeError("Invalid evaluation history");
  }
  return JSON.stringify(runs);
}

export function appendEvaluationRun(
  runs: HistoricalEvaluationRun[],
  next: HistoricalEvaluationRun,
): HistoricalEvaluationRun[] {
  if (!Array.isArray(runs) || !runs.every(validRun) || !validRun(next)) {
    throw new TypeError("Invalid evaluation history entry");
  }
  return [next, ...runs.filter((run) => run.id !== next.id)].slice(0, MAX_EVALUATION_RUNS);
}
