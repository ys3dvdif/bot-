import { runBacktest, type BacktestConfig, type BacktestResult } from "./backtest";
import type { Candle, StrategyParams } from "./types";
import { detectMarketRegime, type MarketRegime } from "./regime";

export type StrategyCandidate = { id: string; params: StrategyParams };
export type WalkForwardConfig = {
  folds?: number;
  testFraction?: number;
  minimumTradesPerFold?: number;
  minimumReturnImprovementPct?: number;
  maximumDrawdownPct?: number;
  minimumPositiveReturnFolds?: number;
  maximumFoldUnderperformancePct?: number;
  minimumDistinctRegimes?: number;
};
export type CandidateFold = {
  index: number;
  startAt: number;
  endAt: number;
  regime: MarketRegime["state"];
  baseline: Pick<BacktestResult, "totalReturnPct" | "maxDrawdownPct" | "performance" | "trades">;
  candidate: Pick<BacktestResult, "totalReturnPct" | "maxDrawdownPct" | "performance" | "trades">;
};
export type CandidateEvaluation = {
  candidateId: string;
  eligible: boolean;
  promoted: boolean;
  reason: string;
  folds: CandidateFold[];
  totalTrades: number;
  medianReturnImprovementPct: number;
  worstDrawdownPct: number;
  positiveReturnFolds: number;
  worstFoldReturnImprovementPct: number;
  minimumPositiveReturnFolds: number;
  maximumFoldUnderperformancePct: number;
  regimesCovered: number;
  minimumDistinctRegimes: number;
};

/**
 * Compare a proposed strategy with the current baseline on multiple
 * chronological out-of-sample windows. No parameters are fitted here:
 * this is a promotion gate, not an optimizer. Each fold is closed at its
 * own end timestamp, and trades cannot start before that fold's test window.
 */
export function evaluateStrategyCandidate(
  candles: Candle[],
  baseline: StrategyParams,
  candidate: StrategyCandidate,
  backtestConfig: BacktestConfig,
  options: WalkForwardConfig = {},
): CandidateEvaluation {
  const folds = options.folds ?? 3;
  const testFraction = options.testFraction ?? 0.2;
  const minimumTradesPerFold = options.minimumTradesPerFold ?? 3;
  const minimumReturnImprovementPct = options.minimumReturnImprovementPct ?? 0.1;
  const maximumDrawdownPct = options.maximumDrawdownPct ?? 15;
  const minimumPositiveReturnFolds = options.minimumPositiveReturnFolds ?? Math.ceil(folds / 2);
  const maximumFoldUnderperformancePct = options.maximumFoldUnderperformancePct ?? 5;
  const minimumDistinctRegimes = options.minimumDistinctRegimes ?? 2;

  if (!Array.isArray(candles) || candles.length < 100) throw new RangeError("At least 100 ordered candles are required");
  if (!candidate || typeof candidate.id !== "string" || !candidate.id.trim()) throw new TypeError("Candidate id is required");
  if (!Number.isInteger(folds) || folds < 2 || folds > 10) throw new RangeError("Folds must be an integer between 2 and 10");
  if (!Number.isFinite(testFraction) || testFraction < 0.1 || testFraction > 0.4) throw new RangeError("Test fraction must be between 0.1 and 0.4");
  if (!Number.isInteger(minimumTradesPerFold) || minimumTradesPerFold < 1) throw new RangeError("Minimum trades per fold must be positive");
  if (![minimumReturnImprovementPct, maximumDrawdownPct, maximumFoldUnderperformancePct].every(Number.isFinite) || minimumReturnImprovementPct < 0 || maximumDrawdownPct <= 0 || maximumFoldUnderperformancePct < 0 || !Number.isInteger(minimumPositiveReturnFolds) || minimumPositiveReturnFolds < 1 || minimumPositiveReturnFolds > folds || !Number.isInteger(minimumDistinctRegimes) || minimumDistinctRegimes < 1 || minimumDistinctRegimes > folds) {
    throw new RangeError("Promotion thresholds must be finite and non-negative");
  }
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i]!;
    if (![c.t, c.o, c.h, c.l, c.c, c.v].every(Number.isFinite) || c.t < 0 || c.o <= 0 || c.h < Math.max(c.o, c.c, c.l) || c.l > Math.min(c.o, c.c, c.h) || c.c <= 0 || c.v < 0 || (i > 0 && c.t <= candles[i - 1]!.t)) {
      throw new RangeError("Candles must be valid and strictly chronological");
    }
  }

  const testSize = Math.floor(candles.length * testFraction / folds);
  if (testSize < 10) throw new RangeError("Each out-of-sample fold must contain at least 10 candles");
  const results: CandidateFold[] = [];
  const improvements: number[] = [];
  let totalTrades = 0;
  let worstDrawdownPct = 0;
  let enoughTradesEveryFold = true;
  const regimes = new Set<MarketRegime["state"]>();

  for (let fold = 0; fold < folds; fold++) {
    const endIndex = candles.length - (folds - fold - 1) * testSize;
    const startIndex = endIndex - testSize;
    const testStartAt = candles[startIndex]!.t;
    // Regime is classified from the training prefix only, before the test window starts.
    const regime = detectMarketRegime(candles.slice(0, startIndex));
    if (regime.state === "insufficient_data") throw new RangeError(`Insufficient pre-test history to classify market regime for fold ${fold + 1}`);
    regimes.add(regime.state);
    const window = candles.slice(0, endIndex);
    const baselineResult = runBacktest(window, baseline, { ...backtestConfig, tradeStartAt: testStartAt });
    const candidateResult = runBacktest(window, candidate.params, { ...backtestConfig, tradeStartAt: testStartAt });
    const validMetrics = (result: BacktestResult) =>
      [result.totalReturnPct, result.maxDrawdownPct, result.finalEquity,
        result.performance.expectancy, result.performance.netPnl,
        result.performance.grossPnl, result.performance.feesPaid]
        .every(Number.isFinite) &&
      result.maxDrawdownPct >= 0 &&
      result.trades.every((trade) =>
        [trade.qty, trade.entry, trade.exit, trade.pnl, trade.fees, trade.openedAt, trade.closedAt]
          .every(Number.isFinite) &&
        trade.qty > 0 && trade.entry > 0 && trade.exit > 0 && trade.closedAt >= trade.openedAt
      );
    if (!validMetrics(baselineResult) || !validMetrics(candidateResult)) {
      throw new RangeError(`Non-finite or invalid backtest metrics in out-of-sample fold ${fold + 1}`);
    }
    const baselineMetrics = {
      totalReturnPct: baselineResult.totalReturnPct,
      maxDrawdownPct: baselineResult.maxDrawdownPct,
      performance: baselineResult.performance,
      trades: baselineResult.trades,
    };
    const candidateMetrics = {
      totalReturnPct: candidateResult.totalReturnPct,
      maxDrawdownPct: candidateResult.maxDrawdownPct,
      performance: candidateResult.performance,
      trades: candidateResult.trades,
    };
    results.push({ index: fold + 1, startAt: testStartAt, endAt: candles[endIndex - 1]!.t, regime: regime.state, baseline: baselineMetrics, candidate: candidateMetrics });
    improvements.push(candidateResult.totalReturnPct - baselineResult.totalReturnPct);
    totalTrades += candidateResult.trades.length;
    worstDrawdownPct = Math.max(worstDrawdownPct, candidateResult.maxDrawdownPct);
    if (candidateResult.trades.length < minimumTradesPerFold) enoughTradesEveryFold = false;
  }

  const sorted = [...improvements].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const medianReturnImprovementPct = sorted.length % 2
    ? sorted[middle]!
    : (sorted[middle - 1]! + sorted[middle]!) / 2;
  const positiveReturnFolds = improvements.filter((value) => value > 0).length;
  const worstFoldReturnImprovementPct = Math.min(...improvements);
  const candidateExpectancy = results.reduce((sum, fold) => sum + fold.candidate.performance.expectancy, 0) / results.length;
  const baselineExpectancy = results.reduce((sum, fold) => sum + fold.baseline.performance.expectancy, 0) / results.length;
  const regimesCovered = regimes.size;
  const enoughRegimeCoverage = regimesCovered >= minimumDistinctRegimes;
  const eligible = enoughTradesEveryFold && enoughRegimeCoverage && worstDrawdownPct <= maximumDrawdownPct &&
    Number.isFinite(candidateExpectancy) && Number.isFinite(baselineExpectancy);
  const promoted = eligible && medianReturnImprovementPct >= minimumReturnImprovementPct &&
    candidateExpectancy > baselineExpectancy && positiveReturnFolds >= minimumPositiveReturnFolds &&
    worstFoldReturnImprovementPct >= -maximumFoldUnderperformancePct;
  const reason = !enoughTradesEveryFold
    ? "Rejected: insufficient candidate trades in at least one out-of-sample fold"
    : !enoughRegimeCoverage
      ? "Rejected: historical sample does not cover enough distinct market regimes"
      : worstDrawdownPct > maximumDrawdownPct
      ? "Rejected: candidate exceeds the maximum out-of-sample drawdown"
      : !eligible
        ? "Rejected: invalid out-of-sample metrics"
        : positiveReturnFolds < minimumPositiveReturnFolds
          ? "Not promoted: candidate lacks positive return consistency across out-of-sample folds"
          : worstFoldReturnImprovementPct < -maximumFoldUnderperformancePct
            ? "Not promoted: candidate underperforms baseline too severely in its weakest fold"
            : !promoted
          ? "Not promoted: candidate did not beat baseline return and expectancy gates"
          : "Passed all out-of-sample promotion gates; eligible for paper-only trial";
  return { candidateId: candidate.id, eligible, promoted, reason, folds: results, totalTrades, medianReturnImprovementPct, worstDrawdownPct, positiveReturnFolds, worstFoldReturnImprovementPct, minimumPositiveReturnFolds, maximumFoldUnderperformancePct, regimesCovered, minimumDistinctRegimes };
}
