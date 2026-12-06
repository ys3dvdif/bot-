import type { HistoricalEvaluationRun } from "./evaluation-history";
import type { StrategyProfile } from "./strategy-registry";
import type { StrategyParams } from "./types";

export type CandidateResearchPriority = {
  candidateId: string;
  changedField: keyof StrategyParams | null;
  direction: "higher" | "lower" | "changed" | "unknown";
  priorityScore: number | null;
  supportingProfiles: number;
  distinctContexts: number;
  passRatePct: number | null;
  averageReturnImprovementPct: number | null;
  evidence: "supported" | "insufficient";
};

function changedDimension(profile: StrategyProfile, parent: StrategyProfile | undefined) {
  if (!parent) return null;
  const changed = (Object.keys(profile.params) as (keyof StrategyParams)[]).filter(
    (key) => profile.params[key] !== parent.params[key],
  );
  return changed.length === 1 ? changed[0]! : null;
}

function directionFor(field: keyof StrategyParams | null, params: StrategyParams, parent?: StrategyProfile) {
  if (!field || !parent) return "unknown" as const;
  const next = params[field];
  const previous = parent.params[field];
  if (typeof next === "number" && typeof previous === "number") {
    return next > previous ? "higher" as const : "lower" as const;
  }
  return "changed" as const;
}

function contextKey(run: HistoricalEvaluationRun) {
  const policy = JSON.stringify(Object.keys(run.policy).sort().map((key) => [key, run.policy[key as keyof typeof run.policy]]));
  return JSON.stringify([run.dataFingerprint ?? [run.dataLabel, run.candleCount, run.firstCandleAt, run.lastCandleAt], policy]);
}

/**
 * Descriptive research ordering only: compares pending candidates with previously
 * evaluated one-factor siblings of the same parent, parameter and direction.
 * It never estimates win probability or changes candidate eligibility.
 */
export function rankCandidateResearchPriorities(
  pending: readonly StrategyProfile[],
  runs: readonly HistoricalEvaluationRun[],
  profiles: readonly StrategyProfile[],
  minimumSupportingProfiles = 1,
): CandidateResearchPriority[] {
  if (!Number.isInteger(minimumSupportingProfiles) || minimumSupportingProfiles < 1 || minimumSupportingProfiles > 10) {
    throw new RangeError("Minimum supporting profiles must be an integer from 1 to 10");
  }
  const byId = new Map(profiles.map((profile) => [profile.id, profile]));
  const outcomes = new Map<string, { contexts: Set<string>; profiles: Set<string>; observations: Set<string>; returns: number[]; passes: number; total: number }>();
  for (const run of runs) {
    const context = contextKey(run);
    for (const outcome of run.outcomes) {
      const profile = byId.get(outcome.candidateId);
      if (!profile || !profile.parentId) continue;
      const parent = byId.get(profile.parentId);
      const field = changedDimension(profile, parent);
      if (!field) continue;
      const direction = directionFor(field, profile.params, parent);
      const key = JSON.stringify([profile.parentId, field, direction]);
      const item = outcomes.get(key) ?? { contexts: new Set<string>(), profiles: new Set<string>(), observations: new Set<string>(), returns: [], passes: 0, total: 0 };
      const observationKey = JSON.stringify([profile.id, context]);
      if (item.observations.has(observationKey)) continue;
      item.observations.add(observationKey);
      item.contexts.add(context);
      item.profiles.add(profile.id);
      item.returns.push(outcome.medianReturnImprovementPct);
      item.passes += outcome.promoted ? 1 : 0;
      item.total++;
      outcomes.set(key, item);
    }
  }

  return pending.map((candidate) => {
    const parent = candidate.parentId ? byId.get(candidate.parentId) : undefined;
    const field = changedDimension(candidate, parent);
    const direction = directionFor(field, candidate.params, parent);
    const key = JSON.stringify([candidate.parentId, field, direction]);
    const evidence = outcomes.get(key);
    const supported = !!evidence && evidence.profiles.size >= minimumSupportingProfiles && evidence.contexts.size >= 2;
    const average = supported ? evidence.returns.reduce((sum, value) => sum + value, 0) / evidence.returns.length : null;
    const passRate = supported ? (evidence.passes / evidence.total) * 100 : null;
    return {
      candidateId: candidate.id,
      changedField: field,
      direction,
      priorityScore: average,
      supportingProfiles: evidence?.profiles.size ?? 0,
      distinctContexts: evidence?.contexts.size ?? 0,
      passRatePct: passRate,
      averageReturnImprovementPct: average,
      evidence: supported ? "supported" as const : "insufficient" as const,
    };
  }).sort((a, b) => {
    if (a.evidence !== b.evidence) return a.evidence === "supported" ? -1 : 1;
    return (b.priorityScore ?? -Infinity) - (a.priorityScore ?? -Infinity) ||
      (b.passRatePct ?? -Infinity) - (a.passRatePct ?? -Infinity) ||
      a.candidateId.localeCompare(b.candidateId);
  });
}
