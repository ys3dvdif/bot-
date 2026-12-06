import type { StrategyParams, Trade } from "./types";

export type AdaptiveDecision = {
  minScore: number;
  sampleSize: number;
  winRatePct: number | null;
  expectancy: number | null;
  consecutiveLosses: number;
  state: "insufficient_history" | "protective_filter" | "loss_streak" | "baseline";
};

/**
 * Conservative, explainable adaptation for the paper bot.
 * It only tightens the configured signal threshold after weak realized results;
 * it never edits source code, invents training labels, or lowers the user's baseline.
 */
export function deriveAdaptiveThreshold(
  configuredMinScore: number,
  trades: Pick<Trade, "pnl">[],
  windowSize = 20,
): AdaptiveDecision {
  if (!Number.isFinite(configuredMinScore) || configuredMinScore < 0 || configuredMinScore > 100) {
    throw new RangeError("Configured minimum score must be between 0 and 100");
  }
  if (!Number.isSafeInteger(windowSize) || windowSize < 5 || windowSize > 100) {
    throw new RangeError("Adaptive window must be an integer between 5 and 100");
  }
  if (!Array.isArray(trades) || trades.some((trade) => !trade || !Number.isFinite(trade.pnl))) {
    throw new TypeError("Adaptive history must contain finite realized trade P&L values");
  }

  const sample = trades.slice(0, windowSize);
  let consecutiveLosses = 0;
  for (const trade of sample) {
    if (trade.pnl >= 0) break;
    consecutiveLosses++;
  }
  if (sample.length < 8) {
    return { minScore: configuredMinScore, sampleSize: sample.length, winRatePct: null, expectancy: null, consecutiveLosses, state: "insufficient_history" };
  }

  const wins = sample.filter((trade) => trade.pnl > 0).length;
  const expectancy = sample.reduce((sum, trade) => sum + trade.pnl, 0) / sample.length;
  const winRatePct = (wins / sample.length) * 100;
  if (consecutiveLosses >= 4) {
    return { minScore: Math.min(85, configuredMinScore + 10), sampleSize: sample.length, winRatePct, expectancy, consecutiveLosses, state: "loss_streak" };
  }
  if (expectancy < 0 || winRatePct < 40) {
    return { minScore: Math.min(85, configuredMinScore + 5), sampleSize: sample.length, winRatePct, expectancy, consecutiveLosses, state: "protective_filter" };
  }
  return { minScore: configuredMinScore, sampleSize: sample.length, winRatePct, expectancy, consecutiveLosses, state: "baseline" };
}
