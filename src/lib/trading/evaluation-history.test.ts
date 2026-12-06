import { describe, expect, it } from "vitest";
import { appendEvaluationRun, EVALUATION_HISTORY_KEY, MAX_EVALUATION_RUNS, parseEvaluationHistory, serializeEvaluationHistory, summarizeEvaluationRun } from "./evaluation-history";
import type { CandidateEvaluation } from "./walk-forward";

function evaluation(candidateId: string): CandidateEvaluation {
  return {
    candidateId, eligible: true, promoted: true, reason: "Passed gates", totalTrades: 9,
    medianReturnImprovementPct: 0.8, worstDrawdownPct: 4, positiveReturnFolds: 3, worstFoldReturnImprovementPct: 0.5, minimumPositiveReturnFolds: 2, maximumFoldUnderperformancePct: 5, regimesCovered: 3, minimumDistinctRegimes: 2,
    folds: [1, 2, 3].map((index) => ({
      index, startAt: index * 1000, endAt: index * 2000, regime: (["trend_up", "range", "trend_down"] as const)[index - 1]!,
      baseline: { totalReturnPct: 1, maxDrawdownPct: 3, performance: { expectancy: 0.2 }, trades: [{ id: "baseline-trade" } as never] },
      candidate: { totalReturnPct: 2, maxDrawdownPct: 4, performance: { expectancy: 0.4 }, trades: [{ id: "candidate-trade" } as never] },
    })),
  };
}

function run(id = "run-1") {
  return summarizeEvaluationRun({
    id, createdAt: 10_000, dataLabel: "market.csv",
    candles: Array.from({ length: 100 }, (_, i) => ({ t: i * 60_000, o: 100, h: 102, l: 99, c: 101, v: 10 })),
    baselineProfileId: "baseline-v1", evaluations: [evaluation("candidate-v2")],
    policy: { initialCapital: 10_000, positionPct: 10, leverage: 1, feePct: 0.04, slippagePct: 0.02, maintenanceMarginPct: 0.5, liquidationFeePct: 0.5, folds: 3, testFraction: 0.3, minimumTradesPerFold: 3, minimumReturnImprovementPct: 0.1, maximumDrawdownPct: 15, minimumPositiveReturnFolds: 2, maximumFoldUnderperformancePct: 5, minimumDistinctRegimes: 2 },
  });
}

describe("historical evaluation run archive", () => {
  it("stores only compact fold metrics and round-trips validated summaries", () => {
    const item = run();
    expect(item.candleCount).toBe(100);\n    expect(item.dataFingerprint).toMatch(/^[a-f0-9]{16}$/);
    expect(item.policy.folds).toBe(3);
    expect(item.policy.feePct).toBe(0.04);
    expect(item.sourceNote).toContain("not independently verified");
    expect("candles" in item).toBe(false);
    expect("trades" in item.outcomes[0]!).toBe(false);
    expect(parseEvaluationHistory(serializeEvaluationHistory([item]))).toEqual([item]);
    expect(EVALUATION_HISTORY_KEY).toBe("yaqoobi-evaluation-history");
  });

  it("rejects corrupt, oversized, malformed and non-finite history", () => {
    expect(parseEvaluationHistory("{broken")).toEqual([]);
    expect(parseEvaluationHistory(JSON.stringify({ runs: [] }))).toEqual([]);
    const item = run();
    expect(parseEvaluationHistory(JSON.stringify([{ ...item, candleCount: -1 }]))).toEqual([]);\n    expect(parseEvaluationHistory(JSON.stringify([{ ...item, dataFingerprint: "invalid" }]))).toEqual([]);
    expect(parseEvaluationHistory(JSON.stringify([{ ...item, outcomes: [{ ...item.outcomes[0], worstDrawdownPct: null }] }]))).toEqual([]);
    expect(parseEvaluationHistory(JSON.stringify([{ ...item, policy: { ...item.policy, leverage: Number.POSITIVE_INFINITY } }]))).toEqual([]);
    expect(() => serializeEvaluationHistory([ { ...item, candleCount: Number.NaN } ])).toThrow();
  });

  it("rejects archived regime counts that do not match fold classifications", () => {
    const item = run();
    const forged = { ...item, outcomes: [{ ...item.outcomes[0]!, regimesCovered: 2 }] };
    expect(parseEvaluationHistory(JSON.stringify([forged]))).toEqual([]);
  });

  it("keeps newest entries first, de-duplicates ids and caps retention", () => {
    let history = [run("old")];
    history = appendEvaluationRun(history, run("new"));
    history = appendEvaluationRun(history, run("new"));
    expect(history.map((item) => item.id)).toEqual(["new", "old"]);
    for (let i = 0; i < MAX_EVALUATION_RUNS + 5; i++) history = appendEvaluationRun(history, run("item-" + i));
    expect(history).toHaveLength(MAX_EVALUATION_RUNS);
    expect(history[0]!.id).toBe("item-" + (MAX_EVALUATION_RUNS + 4));
  });

  it("fingerprints OHLCV values, not only file labels and timestamp ranges", () => {
    const first = run("first");
    const second = summarizeEvaluationRun({
      ...{
        id: "second", createdAt: 11_000, dataLabel: "market.csv",
        candles: Array.from({ length: 100 }, (_, i) => ({ t: i * 60_000, o: 100, h: 103, l: 99, c: 102, v: 11 })),
        baselineProfileId: "baseline-v1", evaluations: [evaluation("candidate-v2")],
        policy: first.policy,
      },
    });
    expect(first.dataFingerprint).not.toBe(second.dataFingerprint);
    expect(first.firstCandleAt).toBe(second.firstCandleAt);
    expect(first.lastCandleAt).toBe(second.lastCandleAt);
  });

  it("rejects invalid metadata, empty windows and unordered candles", () => {
    const valid = {
      id: "run", createdAt: 1, dataLabel: "x",
      candles: Array.from({ length: 100 }, (_, i) => ({ t: i * 60_000, o: 100, h: 102, l: 99, c: 101, v: 10 })),
      baselineProfileId: "b", evaluations: [evaluation("c")],
      policy: { initialCapital: 10_000, positionPct: 10, leverage: 1, feePct: 0.04, slippagePct: 0.02, maintenanceMarginPct: 0.5, liquidationFeePct: 0.5, folds: 3, testFraction: 0.3, minimumTradesPerFold: 3, minimumReturnImprovementPct: 0.1, maximumDrawdownPct: 15, minimumPositiveReturnFolds: 2, maximumFoldUnderperformancePct: 5 },
    };
    expect(() => summarizeEvaluationRun({ ...valid, id: "", candles: [] })).toThrow();
    expect(() => summarizeEvaluationRun({ ...valid, candles: valid.candles.map((c, i) => i === 50 ? { ...c, t: 0 } : c) })).toThrow();
  });
});
