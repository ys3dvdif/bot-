import { describe, expect, it } from "vitest";
import { DEFAULT_STRATEGY } from "./types";
import { addStrategyCandidate, completePaperTrial, createStrategyRegistry, observePaperTrial, parseStrategyRegistry, recordCandidateEvaluation, serializeStrategyRegistry, startPaperTrial, updateActiveStrategy } from "./strategy-registry";
import type { CandidateEvaluation } from "./walk-forward";

const pass = (candidateId: string): CandidateEvaluation => ({
  candidateId, eligible: true, promoted: true, reason: "passed", totalTrades: 12, medianReturnImprovementPct: 1, worstDrawdownPct: 4, positiveReturnFolds: 3, worstFoldReturnImprovementPct: 1, minimumPositiveReturnFolds: 2, maximumFoldUnderperformancePct: 5, regimesCovered: 3, minimumDistinctRegimes: 2,
  folds: [1, 2, 3].map((index) => ({ index, startAt: index * 100, endAt: index * 200, regime: (["trend_up", "range", "trend_down"] as const)[index - 1]!,
    baseline: { totalReturnPct: 1, maxDrawdownPct: 3, performance: { expectancy: 1 }, trades: [{ id: "b" } as never] },
    candidate: { totalReturnPct: 2, maxDrawdownPct: 4, performance: { expectancy: 2 }, trades: [{ id: "c" } as never] } })),
});

describe("versioned strategy registry", () => {
  it("keeps immutable snapshots and allocates monotonic versions", () => {
    const initial = createStrategyRegistry(DEFAULT_STRATEGY, 100);
    const params = { ...DEFAULT_STRATEGY, minScore: 66 };
    const next = addStrategyCandidate(initial, "candidate-2", params, 200);
    params.minScore = 90;
    expect(initial.profiles[0]!.params.minScore).toBe(60);
    expect(next.profiles[1]!.params.minScore).toBe(66);
    expect(next.profiles[1]!.version).toBe(2);
    expect(next.profiles[1]!.parentId).toBe("baseline-v1");
  });
  it("records manual parameter edits as new immutable active versions", () => {
    const initial = createStrategyRegistry(DEFAULT_STRATEGY, 100);
    const next = updateActiveStrategy(initial, { ...DEFAULT_STRATEGY, minScore: 67 }, 200);
    expect(next.activeProfileId).toBe("manual-v2");
    expect(next.profiles[0]!.status).toBe("retired");
    expect(next.profiles[0]!.params.minScore).toBe(60);
    expect(next.profiles[1]!.params.minScore).toBe(67);
    expect(() => updateActiveStrategy(next, DEFAULT_STRATEGY, 300)).not.toThrow();
  });
  it("requires walk-forward pass and explicit paper trial approval", () => {
    let r = createStrategyRegistry(DEFAULT_STRATEGY, 100);
    r = addStrategyCandidate(r, "candidate-a", { ...DEFAULT_STRATEGY, minScore: 65 }, 200);
    expect(() => startPaperTrial(r, "candidate-a")).toThrow("has not passed");
    r = recordCandidateEvaluation(r, "candidate-a", pass("candidate-a"));
    expect(r.profiles[1]!.status).toBe("eligible");
    const trial = startPaperTrial(r, "candidate-a");
    expect(trial.activeProfileId).toBe("candidate-a");
    expect(trial.profiles[0]!.status).toBe("retired");
    expect(completePaperTrial(trial, "candidate-a").profiles[1]!.status).toBe("active");
  });
  it("rejects a claimed pass without valid fold consistency evidence", () => {
    let r = createStrategyRegistry(DEFAULT_STRATEGY, 100);
    r = addStrategyCandidate(r, "candidate-invalid-consistency", { ...DEFAULT_STRATEGY, minScore: 65 }, 200);
    const invalid = { ...pass("candidate-invalid-consistency"), positiveReturnFolds: 0 };
    r = recordCandidateEvaluation(r, "candidate-invalid-consistency", invalid);
    expect(r.profiles[1]!.status).toBe("retired");
    expect(() => startPaperTrial(r, "candidate-invalid-consistency")).toThrow("has not passed");
  });
  it("rechecks full evaluation evidence before starting a trial or restoring eligible state", () => {
    let r = createStrategyRegistry(DEFAULT_STRATEGY, 100);
    r = addStrategyCandidate(r, "candidate-forged", { ...DEFAULT_STRATEGY, minScore: 65 }, 200);
    const accepted = recordCandidateEvaluation(r, "candidate-forged", pass("candidate-forged"));
    const forged = { ...accepted, profiles: accepted.profiles.map((profile) => profile.id === "candidate-forged" ? { ...profile, evaluation: { ...profile.evaluation!, positiveReturnFolds: 0 } } : profile) };
    expect(() => startPaperTrial(forged, "candidate-forged")).toThrow("has not passed");
    expect(parseStrategyRegistry(serializeStrategyRegistry(forged))).toBeNull();
  });
  it("rejects eligible evidence whose regime count does not match its folds", () => {
    let r = createStrategyRegistry(DEFAULT_STRATEGY, 100);
    r = addStrategyCandidate(r, "candidate-forged-regimes", { ...DEFAULT_STRATEGY, minScore: 65 }, 200);
    const invalid = { ...pass("candidate-forged-regimes"), regimesCovered: 2 };
    r = recordCandidateEvaluation(r, "candidate-forged-regimes", invalid);
    expect(r.profiles[1]!.status).toBe("retired");
    expect(() => startPaperTrial(r, "candidate-forged-regimes")).toThrow("has not passed");
  });
  it("rolls back after minimum sample when drawdown or expectancy breaches policy", () => {
    let r = createStrategyRegistry(DEFAULT_STRATEGY, 100);
    r = addStrategyCandidate(r, "candidate-a", { ...DEFAULT_STRATEGY, minScore: 65 }, 200);
    r = startPaperTrial(recordCandidateEvaluation(r, "candidate-a", pass("candidate-a")), "candidate-a");
    const waiting = observePaperTrial(r, { at: 300, closedTrades: 2, expectancy: -1, drawdownPct: 20 }, { minimumTrades: 5, maximumDrawdownPct: 10 });
    expect(waiting.changed).toBe(false);
    const rolled = observePaperTrial(waiting.registry, { at: 400, closedTrades: 5, expectancy: -1, drawdownPct: 8 }, { minimumTrades: 5, maximumDrawdownPct: 10 });
    expect(rolled.changed).toBe(true);
    expect(rolled.registry.activeProfileId).toBe("baseline-v1");
    expect(rolled.registry.trialProfileId).toBeNull();
    expect(rolled.registry.profiles.find((p) => p.id === "candidate-a")!.status).toBe("rolled_back");
  });
  it("rejects stale or out-of-order paper-trial observations", () => {
    let r = createStrategyRegistry(DEFAULT_STRATEGY, 100);
    r = addStrategyCandidate(r, "candidate-a", { ...DEFAULT_STRATEGY, minScore: 65 }, 200);
    r = startPaperTrial(recordCandidateEvaluation(r, "candidate-a", pass("candidate-a")), "candidate-a");
    const first = observePaperTrial(r, { at: 300, closedTrades: 3, expectancy: 1, drawdownPct: 2 }, { minimumTrades: 5, maximumDrawdownPct: 10 });
    expect(() => observePaperTrial(first.registry, { at: 300, closedTrades: 4, expectancy: 1, drawdownPct: 2 }, { minimumTrades: 5, maximumDrawdownPct: 10 })).toThrow("chronological");
    expect(() => observePaperTrial(first.registry, { at: 400, closedTrades: 2, expectancy: 1, drawdownPct: 2 }, { minimumTrades: 5, maximumDrawdownPct: 10 })).toThrow("chronological");
    expect(parseStrategyRegistry(JSON.stringify({ ...first.registry, observations: [
      { at: 400, closedTrades: 3, expectancy: 1, drawdownPct: 2 },
      { at: 350, closedTrades: 4, expectancy: 1, drawdownPct: 2 },
    ] }))).toBeNull();
  });

  it("rejects mismatched evaluations, overlapping trials and invalid observations", () => {
    let r = createStrategyRegistry(DEFAULT_STRATEGY, 100);
    r = addStrategyCandidate(r, "candidate-a", { ...DEFAULT_STRATEGY, minScore: 65 }, 200);
    expect(() => recordCandidateEvaluation(r, "candidate-a", pass("other"))).toThrow("does not match");
    r = startPaperTrial(recordCandidateEvaluation(r, "candidate-a", pass("candidate-a")), "candidate-a");
    expect(() => addStrategyCandidate(r, "candidate-b", DEFAULT_STRATEGY, 300)).toThrow("already in progress");
    expect(() => observePaperTrial(r, { at: 300, closedTrades: -1, expectancy: 1, drawdownPct: 1 }, { minimumTrades: 5, maximumDrawdownPct: 10 })).toThrow("invalid");
  });
  it("round-trips valid state and rejects corrupt or unsupported persisted data", () => {
    const r = createStrategyRegistry(DEFAULT_STRATEGY, 100);
    expect(parseStrategyRegistry(serializeStrategyRegistry(r))).toEqual(r);
    expect(parseStrategyRegistry("{broken")).toBeNull();
    expect(parseStrategyRegistry(JSON.stringify({ ...r, schemaVersion: 9 }))).toBeNull();
    expect(parseStrategyRegistry(JSON.stringify({ ...r, activeProfileId: "missing" }))).toBeNull();
  });
});
