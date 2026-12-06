import type { HistoricalEvaluationRun } from "./evaluation-history";
import type { StrategyProfile } from "./strategy-registry";
import type { StrategyParams } from "./types";

export type ResearchRegime = "trend_up" | "trend_down" | "range" | "high_volatility";
export type RegimeResearchEvidence = {
  regime: ResearchRegime;
  supportingProfiles: number;
  distinctContexts: number;
  averageReturnImprovementPct: number | null;
  averageExpectancyChange: number | null;
  worstCandidateDrawdownPct: number | null;
  candidateTrades: number;
  evidence: "supported" | "insufficient";
};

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
  regimeBreakdown: Record<ResearchRegime, RegimeResearchEvidence>;
};

const REGIMES: readonly ResearchRegime[] = ["trend_up", "trend_down", "range", "high_volatility"];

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

type Observation = {
  profileId: string;
  context: string;
  improvement: number;
  expectancyChange: number;
  drawdown: number;
  trades: number;
  passed: boolean;
};

function emptyRegime(regime: ResearchRegime): RegimeResearchEvidence {
  return { regime, supportingProfiles: 0, distinctContexts: 0, averageReturnImprovementPct: null,
    averageExpectancyChange: null, worstCandidateDrawdownPct: null, candidateTrades: 0, evidence: "insufficient" };
}

/**
 * Descriptive research ordering only: compares pending candidates with previously
 * evaluated one-factor siblings of the same parent, parameter and direction.
 * Regime observations are grouped by training-prefix regime labels stored per fold.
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
  const outcomes = new Map<string, { contexts: Set<string>; profiles: Set<string>; observations: Set<string>; returns: number[]; passes: number; total: number; regimes: Map<ResearchRegime, Observation[]> }>();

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
      const item = outcomes.get(key) ?? {
        contexts: new Set<string>(), profiles: new Set<string>(), observations: new Set<string>(),
        returns: [], passes: 0, total: 0, regimes: new Map<ResearchRegime, Observation[]>(),
      };
      const observationKey = JSON.stringify([profile.id, context]);
      if (!item.observations.has(observationKey)) {
        item.observations.add(observationKey);
        item.contexts.add(context);
        item.profiles.add(profile.id);
        item.returns.push(outcome.medianReturnImprovementPct);
        item.passes += outcome.promoted ? 1 : 0;
        item.total++;
      }

      const byRegime = new Map<ResearchRegime, typeof outcome.folds>();
      for (const fold of outcome.folds) {
        if (!REGIMES.includes(fold.regime as ResearchRegime)) continue;
        const regime = fold.regime as ResearchRegime;
        const bucket = byRegime.get(regime) ?? [];
        bucket.push(fold);
        byRegime.set(regime, bucket);
      }
      for (const [regime, folds] of byRegime) {
        const regimeObservationKey = JSON.stringify([profile.id, context, regime]);
        const existing = item.regimes.get(regime) ?? [];
        if (existing.some((entry) => JSON.stringify([entry.profileId, entry.context]) === regimeObservationKey)) continue;
        const improvement = folds.map((fold) => fold.candidateReturnPct - fold.baselineReturnPct);
        const expectancy = folds.map((fold) => fold.candidateExpectancy - fold.baselineExpectancy);
        existing.push({
          profileId: profile.id,
          context,
          improvement: improvement.reduce((sum, value) => sum + value, 0) / improvement.length,
          expectancyChange: expectancy.reduce((sum, value) => sum + value, 0) / expectancy.length,
          drawdown: Math.max(...folds.map((fold) => fold.candidateDrawdownPct)),
          trades: folds.reduce((sum, fold) => sum + fold.candidateTrades, 0),
          passed: outcome.promoted,
        });
        item.regimes.set(regime, existing);
      }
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
    const regimeBreakdown = Object.fromEntries(REGIMES.map((regime) => {
      const observations = evidence?.regimes.get(regime) ?? [];
      const profilesSeen = new Set(observations.map((item) => item.profileId));
      const contextsSeen = new Set(observations.map((item) => item.context));
      const enough = profilesSeen.size >= minimumSupportingProfiles && contextsSeen.size >= 2;
      const count = observations.length;
      return [regime, {
        regime,
        supportingProfiles: profilesSeen.size,
        distinctContexts: contextsSeen.size,
        averageReturnImprovementPct: enough ? observations.reduce((sum, item) => sum + item.improvement, 0) / count : null,
        averageExpectancyChange: enough ? observations.reduce((sum, item) => sum + item.expectancyChange, 0) / count : null,
        worstCandidateDrawdownPct: enough ? Math.max(...observations.map((item) => item.drawdown)) : null,
        candidateTrades: observations.reduce((sum, item) => sum + item.trades, 0),
        evidence: enough ? "supported" as const : "insufficient" as const,
      }];
    })) as Record<ResearchRegime, RegimeResearchEvidence>;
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
      regimeBreakdown,
    };
  }).sort((a, b) => {
    if (a.evidence !== b.evidence) return a.evidence === "supported" ? -1 : 1;
    return (b.priorityScore ?? -Infinity) - (a.priorityScore ?? -Infinity) ||
      (b.passRatePct ?? -Infinity) - (a.passRatePct ?? -Infinity) ||
      a.candidateId.localeCompare(b.candidateId);
  });
}
