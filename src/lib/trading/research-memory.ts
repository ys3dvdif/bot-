import type { HistoricalEvaluationRun } from "./evaluation-history";
import { strategySignature } from "./candidate-generator";
import type { StrategyProfile } from "./strategy-registry";

export type CandidateResearchMemory = {
  candidateId: string;
  evaluations: number;
  passed: number;
  rejected: number;
  distinctDatasets: number;
  distinctPolicies: number;
  distinctContexts: number;
  rejectedContexts: number;
  latestAt: number;
  latestReason: string;
  averageReturnImprovementPct: number;
  worstDrawdownPct: number;
};

/**
 * Derives a compact, read-only memory from archived walk-forward evidence.
 * It does not infer parameter causality or promote a strategy.
 */
export function summarizeCandidateResearchMemory(
  runs: HistoricalEvaluationRun[],
): CandidateResearchMemory[] {
  if (!Array.isArray(runs)) throw new TypeError("Evaluation runs must be an array");
  const grouped = new Map<string, {
    evaluations: number; passed: number; rejected: number;
    datasets: Set<string>; policies: Set<string>; contexts: Set<string>; rejectedContexts: Set<string>; latestAt: number; latestReason: string;
    returnTotal: number; worstDrawdownPct: number;
  }>();

  for (const run of runs) {
    if (!run || typeof run.id !== "string" || !Number.isFinite(run.createdAt) ||
        typeof run.dataLabel !== "string" || !Number.isInteger(run.candleCount) ||
        !Array.isArray(run.outcomes)) throw new TypeError("Invalid archived evaluation run");
    const datasetKey = [run.dataLabel, run.candleCount, run.firstCandleAt, run.lastCandleAt].join("|");
    const policyKey = JSON.stringify(Object.keys(run.policy).sort().map((key) => [key, run.policy[key as keyof typeof run.policy]]));
    const contextKey = JSON.stringify([datasetKey, policyKey]);
    for (const outcome of run.outcomes) {
      if (!outcome || typeof outcome.candidateId !== "string" || outcome.candidateId.trim().length === 0 ||
          typeof outcome.promoted !== "boolean" ||
          !Number.isFinite(outcome.medianReturnImprovementPct) ||
          !Number.isFinite(outcome.worstDrawdownPct) || typeof outcome.reason !== "string") {
        throw new TypeError("Invalid candidate evidence");
      }
      const item = grouped.get(outcome.candidateId) ?? {
        evaluations: 0, passed: 0, rejected: 0, datasets: new Set<string>(), policies: new Set<string>(), contexts: new Set<string>(), rejectedContexts: new Set<string>(),
        latestAt: -Infinity, latestReason: "", returnTotal: 0, worstDrawdownPct: 0,
      };
      item.evaluations++;
      if (outcome.promoted) item.passed++; else item.rejected++;
      item.datasets.add(datasetKey);
      item.policies.add(policyKey);
      item.contexts.add(contextKey);
      if (!outcome.promoted) item.rejectedContexts.add(contextKey);
      item.returnTotal += outcome.medianReturnImprovementPct;
      item.worstDrawdownPct = Math.max(item.worstDrawdownPct, outcome.worstDrawdownPct);
      if (run.createdAt >= item.latestAt) {
        item.latestAt = run.createdAt;
        item.latestReason = outcome.reason;
      }
      grouped.set(outcome.candidateId, item);
    }
  }

  return [...grouped.entries()].map(([candidateId, item]) => ({
    candidateId,
    evaluations: item.evaluations,
    passed: item.passed,
    rejected: item.rejected,
    distinctDatasets: item.datasets.size,
    distinctPolicies: item.policies.size,
    distinctContexts: item.contexts.size,
    rejectedContexts: item.rejectedContexts.size,
    latestAt: item.latestAt,
    latestReason: item.latestReason,
    averageReturnImprovementPct: item.returnTotal / item.evaluations,
    worstDrawdownPct: item.worstDrawdownPct,
  })).sort((a, b) => b.evaluations - a.evaluations || b.latestAt - a.latestAt);
}


export type RepeatedlyRejectedCandidate = {
  candidateId: string;
  signature: string;
  rejectedContexts: number;
  latestReason: string;
};

/**
 * Returns parameter signatures rejected in at least two distinct data/policy contexts
 * with no recorded pass. Missing profile snapshots are ignored rather than guessed.
 */
export function findRepeatedlyRejectedCandidates(
  runs: HistoricalEvaluationRun[],
  profiles: readonly StrategyProfile[],
  minimumRejectedContexts = 2,
): RepeatedlyRejectedCandidate[] {
  if (!Number.isInteger(minimumRejectedContexts) || minimumRejectedContexts < 2 || minimumRejectedContexts > 10) {
    throw new RangeError("Minimum rejected contexts must be an integer from 2 to 10");
  }
  const profileById = new Map(profiles.map((profile) => [profile.id, profile]));
  const evidence = new Map<string, { rejected: Set<string>; passed: boolean; latestAt: number; latestReason: string }>();
  for (const run of runs) {
    const datasetKey = [run.dataLabel, run.candleCount, run.firstCandleAt, run.lastCandleAt].join("|");
    const policyKey = JSON.stringify(Object.keys(run.policy).sort().map((key) => [key, run.policy[key as keyof typeof run.policy]]));
    const contextKey = JSON.stringify([datasetKey, policyKey]);
    for (const outcome of run.outcomes) {
      const profile = profileById.get(outcome.candidateId);
      if (!profile) continue;
      const signature = strategySignature(profile.params);
      const item = evidence.get(signature) ?? { rejected: new Set<string>(), passed: false, latestAt: -Infinity, latestReason: "" };
      if (outcome.promoted) item.passed = true;
      else item.rejected.add(contextKey);
      if (run.createdAt >= item.latestAt) {
        item.latestAt = run.createdAt;
        item.latestReason = outcome.reason;
      }
      evidence.set(signature, item);
    }
  }
  return [...evidence.entries()]
    .filter(([, item]) => !item.passed && item.rejected.size >= minimumRejectedContexts)
    .map(([signature, item]) => ({
      candidateId: profiles.find((profile) => strategySignature(profile.params) === signature)?.id ?? "unknown",
      signature,
      rejectedContexts: item.rejected.size,
      latestReason: item.latestReason,
    }))
    .sort((a, b) => b.rejectedContexts - a.rejectedContexts || a.candidateId.localeCompare(b.candidateId));
}
