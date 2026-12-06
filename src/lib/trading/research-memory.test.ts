import { describe, expect, it } from "vitest";
import { findRepeatedlyRejectedCandidates, summarizeCandidateResearchMemory } from "./research-memory";
import { createStrategyRegistry, addStrategyCandidate } from "./strategy-registry";
import { generateStrategyCandidates } from "./candidate-generator";
import { DEFAULT_STRATEGY } from "./types";
import { summarizeEvaluationRun } from "./evaluation-history";
import type { CandidateEvaluation } from "./walk-forward";

function evaluation(candidateId: string, promoted: boolean, improvement: number): CandidateEvaluation {
  return {
    candidateId, eligible: promoted, promoted, reason: promoted ? "Passed gates" : "Rejected by fold consistency",
    totalTrades: 9, medianReturnImprovementPct: improvement, worstDrawdownPct: 4,
    positiveReturnFolds: 2, worstFoldReturnImprovementPct: -1,
    minimumPositiveReturnFolds: 2, maximumFoldUnderperformancePct: 5,
    regimesCovered: 3, minimumDistinctRegimes: 2,
    folds: [1, 2, 3].map((index) => ({
      index, startAt: index * 1000, endAt: index * 2000,
      regime: (["trend_up", "range", "trend_down"] as const)[index - 1]!,
      baseline: { totalReturnPct: 1, maxDrawdownPct: 3, performance: { expectancy: 0.2 }, trades: [{} as never] },
      candidate: { totalReturnPct: 1 + improvement, maxDrawdownPct: 4, performance: { expectancy: 0.4 }, trades: [{} as never] },
    })),
  };
}

function run(id: string, createdAt: number, label: string, result: CandidateEvaluation, feePct = 0.04) {
  return summarizeEvaluationRun({
    id, createdAt, dataLabel: label,
    candles: Array.from({ length: 100 }, (_, i) => ({ t: i * 60_000, o: 100, h: 102, l: 99, c: 101, v: 10 })),
    baselineProfileId: "baseline-v1", evaluations: [result],
    policy: {
      initialCapital: 10000, positionPct: 10, leverage: 1, feePct,
      slippagePct: 0.02, maintenanceMarginPct: 0.5, liquidationFeePct: 0.5,
      folds: 3, testFraction: 0.3, minimumTradesPerFold: 3,
      minimumReturnImprovementPct: 0.1, maximumDrawdownPct: 15,
      minimumPositiveReturnFolds: 2, maximumFoldUnderperformancePct: 5,
      minimumDistinctRegimes: 2,
    },
  });
}

describe("candidate research memory", () => {
  it("aggregates repeated evidence and distinguishes datasets", () => {
    const runs = [
      run("r1", 100, "btc.csv", evaluation("candidate-v2", false, -0.4)),
      run("r2", 200, "btc.csv", evaluation("candidate-v2", true, 0.8), 0.05),
      run("r3", 300, "eth.csv", evaluation("candidate-v3", false, -0.2)),
    ];
    const memory = summarizeCandidateResearchMemory(runs);
    expect(memory[0]).toMatchObject({
      candidateId: "candidate-v2", evaluations: 2, passed: 1, rejected: 1,
      distinctDatasets: 1, distinctPolicies: 2, distinctContexts: 2, rejectedContexts: 1, latestAt: 200, latestReason: "Passed gates",
      averageReturnImprovementPct: 0.2, worstDrawdownPct: 4,
    });
    expect(memory[1]).toMatchObject({ candidateId: "candidate-v3", evaluations: 1, distinctDatasets: 1, distinctPolicies: 1, distinctContexts: 1, rejectedContexts: 1 });
  });

  it("returns an empty memory for no archived evidence", () => {
    expect(summarizeCandidateResearchMemory([])).toEqual([]);
  });

  it("rejects malformed evidence rather than silently learning from it", () => {
    expect(() => summarizeCandidateResearchMemory([{} as never])).toThrow(/Invalid archived/);
    const malformed = run("r1", 100, "btc.csv", evaluation("candidate-v2", false, 0));
    malformed.outcomes[0]!.candidateId = "" as never;
    expect(() => summarizeCandidateResearchMemory([malformed])).toThrow(/Invalid candidate/);
  });
});
