import type { CandidateEvaluation } from "./walk-forward";

export const EVALUATION_HISTORY_KEY = "yaqoobi-evaluation-history";
export const MAX_EVALUATION_RUNS = 30;
export const EVALUATION_SOURCE_NOTE = "Imported local CSV; file origin is not independently verified by the bot.";

export type EvaluationFoldSummary = {
  index: number;
  startAt: number;
  endAt: number;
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
  folds: EvaluationFoldSummary[];
};

export type HistoricalEvaluationRun = {
  id: string;
  createdAt: number;
  dataLabel: string;
  candleCount: number;
  firstCandleAt: number;
  lastCandleAt: number;
  baselineProfileId: string;
  sourceNote: string;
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
      !finite(run.firstCandleAt) || !finite(run.lastCandleAt) ||
      run.firstCandleAt! >= run.lastCandleAt! ||
      typeof run.baselineProfileId !== "string" || !run.baselineProfileId ||
      run.sourceNote !== EVALUATION_SOURCE_NOTE || !Array.isArray(run.outcomes)) return false;

  return run.outcomes.every((outcome) => {
    if (!outcome || typeof outcome !== "object") return false;
    const item = outcome as Partial<EvaluationOutcomeSummary>;
    if (typeof item.candidateId !== "string" || !item.candidateId ||
        typeof item.eligible !== "boolean" || typeof item.promoted !== "boolean" ||
        typeof item.reason !== "string" || !Number.isInteger(item.totalTrades) ||
        !finite(item.medianReturnImprovementPct) || !finite(item.worstDrawdownPct) ||
        !Array.isArray(item.folds) || item.folds.length < 2 || item.folds.length > 10) return false;
    return item.folds.every((fold) => fold && Number.isInteger(fold.index) &&
      finite(fold.startAt) && finite(fold.endAt) && fold.startAt < fold.endAt &&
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
  candles: { t: number }[];
  baselineProfileId: string;
  evaluations: CandidateEvaluation[];
}): HistoricalEvaluationRun {
  if (!input.id.trim() || !input.dataLabel.trim() || !input.baselineProfileId.trim() ||
      !finite(input.createdAt) || input.candles.length < 100 ||
      input.candles.some((c) => !finite(c.t)) ||
      input.candles[0]!.t >= input.candles[input.candles.length - 1]!.t ||
      !input.evaluations.length) throw new RangeError("Invalid historical evaluation run metadata");

  const outcomes = input.evaluations.map((evaluation) => ({
    candidateId: evaluation.candidateId,
    eligible: evaluation.eligible,
    promoted: evaluation.promoted,
    reason: evaluation.reason,
    totalTrades: evaluation.totalTrades,
    medianReturnImprovementPct: evaluation.medianReturnImprovementPct,
    worstDrawdownPct: evaluation.worstDrawdownPct,
    folds: evaluation.folds.map((fold) => ({
      index: fold.index,
      startAt: fold.startAt,
      endAt: fold.endAt,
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
    firstCandleAt: input.candles[0]!.t,
    lastCandleAt: input.candles[input.candles.length - 1]!.t,
    baselineProfileId: input.baselineProfileId,
    sourceNote: EVALUATION_SOURCE_NOTE,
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
