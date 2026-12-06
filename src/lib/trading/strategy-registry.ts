import type { CandidateEvaluation } from "./walk-forward";
import type { StrategyParams } from "./types";

export type ProfileStatus = "candidate" | "eligible" | "paper_trial" | "active" | "retired" | "rolled_back";
export type StrategyProfile = { id: string; version: number; parentId: string | null; createdAt: number; status: ProfileStatus; params: StrategyParams; evaluation: CandidateEvaluation | null };
export type TrialObservation = { at: number; closedTrades: number; expectancy: number; drawdownPct: number };
export type TrialPolicy = { minimumTrades: number; maximumDrawdownPct: number };
export type StrategyRegistry = { schemaVersion: 1; nextVersion: number; activeProfileId: string; previousProfileId: string | null; trialProfileId: string | null; profiles: StrategyProfile[]; observations: TrialObservation[]; lastDecision: string };
export type RegistryDecision = { registry: StrategyRegistry; changed: boolean; reason: string };

const validTime = (v: number) => Number.isFinite(v) && v >= 0;
const validTrialObservations = (value: unknown): value is TrialObservation[] => {
  if (!Array.isArray(value)) return false;
  let previousAt = -1;
  let previousClosedTrades = 0;
  for (const item of value) {
    if (!item || typeof item !== "object" ||
        !Number.isFinite(item.at) || item.at < 0 ||
        !Number.isSafeInteger(item.closedTrades) || item.closedTrades < 0 ||
        !Number.isFinite(item.expectancy) ||
        !Number.isFinite(item.drawdownPct) || item.drawdownPct < 0 ||
        item.at <= previousAt || item.closedTrades < previousClosedTrades) return false;
    previousAt = item.at;
    previousClosedTrades = item.closedTrades;
  }
  return true;
};
const validParams = (p: StrategyParams) => !!p && Object.values(p).every((v) => typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v))) &&
  p.emaFast > 0 && p.emaSlow > p.emaFast && p.rsiPeriod > 0 && p.rsiOversold >= 0 && p.rsiOversold < p.rsiOverbought && p.rsiOverbought <= 100 &&
  p.macdFast > 0 && p.macdSlow > p.macdFast && p.macdSignal > 0 && p.bbPeriod > 0 && p.bbStdDev > 0 && p.atrPeriod > 0 &&
  p.volumePeriod > 0 && p.volumeMultiplier > 0 && p.srLookback > 0 && p.htfMultiplier > 0 && p.minScore >= 0 && p.minScore <= 100 &&
  p.atrStopMult > 0 && p.atrTakeProfitMult > 0;
const replaceProfile = (r: StrategyRegistry, p: StrategyProfile): StrategyRegistry => ({ ...r, profiles: r.profiles.map((x) => x.id === p.id ? p : x) });

export function createStrategyRegistry(params: StrategyParams, at: number, id = "baseline-v1"): StrategyRegistry {
  if (!validParams(params)) throw new TypeError("Initial strategy parameters are invalid");
  if (!validTime(at) || !id.trim()) throw new RangeError("A valid timestamp and profile id are required");
  return { schemaVersion: 1, nextVersion: 2, activeProfileId: id, previousProfileId: null, trialProfileId: null,
    profiles: [{ id, version: 1, parentId: null, createdAt: at, status: "active", params: { ...params }, evaluation: null }],
    observations: [], lastDecision: "Baseline initialized" };
}

export function addStrategyCandidate(r: StrategyRegistry, id: string, params: StrategyParams, at: number): StrategyRegistry {
  if (!id.trim() || r.profiles.some((p) => p.id === id)) throw new Error("Candidate id must be unique and non-empty");
  if (!validParams(params) || !validTime(at)) throw new TypeError("Candidate parameters or timestamp are invalid");
  if (r.trialProfileId) throw new Error("A paper trial is already in progress");
  const profile: StrategyProfile = { id, version: r.nextVersion, parentId: r.activeProfileId, createdAt: at, status: "candidate", params: { ...params }, evaluation: null };
  return { ...r, nextVersion: r.nextVersion + 1, profiles: [...r.profiles, profile], lastDecision: `Candidate ${id} registered` };
}

/** Manual parameter edits create a new immutable active version; they never mutate history. */
export function updateActiveStrategy(r: StrategyRegistry, params: StrategyParams, at: number): StrategyRegistry {
  if (r.trialProfileId) throw new Error("Manual strategy edits are blocked during a paper trial");
  if (!validParams(params) || !validTime(at)) throw new TypeError("Strategy parameters or timestamp are invalid");
  const active = r.profiles.find((p) => p.id === r.activeProfileId && p.status === "active");
  if (!active) throw new Error("Current active strategy profile is invalid");
  const id = `manual-v${r.nextVersion}`;
  const retired = replaceProfile(r, { ...active, status: "retired" });
  const profile: StrategyProfile = { id, version: r.nextVersion, parentId: active.id, createdAt: at, status: "active", params: { ...params }, evaluation: null };
  return { ...retired, nextVersion: r.nextVersion + 1, activeProfileId: id, profiles: [...retired.profiles, profile], lastDecision: `Manual settings saved as immutable strategy version ${id}` };
}

function hasPassedEvaluation(e: CandidateEvaluation | null | undefined): e is CandidateEvaluation {
  return !!e && e.promoted === true && e.eligible === true &&
    Number.isFinite(e.medianReturnImprovementPct) && Number.isFinite(e.worstDrawdownPct) && e.worstDrawdownPct >= 0 &&
    Number.isInteger(e.totalTrades) && e.totalTrades > 0 && Array.isArray(e.folds) && e.folds.length >= 2 &&
    Number.isInteger(e.minimumPositiveReturnFolds) && e.minimumPositiveReturnFolds >= 1 && e.minimumPositiveReturnFolds <= e.folds.length &&
    Number.isInteger(e.positiveReturnFolds) && e.positiveReturnFolds >= e.minimumPositiveReturnFolds && e.positiveReturnFolds <= e.folds.length &&
    Number.isFinite(e.maximumFoldUnderperformancePct) && e.maximumFoldUnderperformancePct >= 0 &&
    Number.isFinite(e.worstFoldReturnImprovementPct) && e.worstFoldReturnImprovementPct >= -e.maximumFoldUnderperformancePct &&
    Number.isInteger(e.regimesCovered) && e.regimesCovered >= e.minimumDistinctRegimes && e.regimesCovered <= e.folds.length &&
    Number.isInteger(e.minimumDistinctRegimes) && e.minimumDistinctRegimes >= 1 && e.minimumDistinctRegimes <= e.folds.length &&
    e.regimesCovered === new Set(e.folds.map((fold) => fold.regime)).size &&
    e.folds.every((f, index) => f.index === index + 1 && ["trend_up", "trend_down", "range", "high_volatility"].includes(f.regime) && Number.isFinite(f.startAt) && Number.isFinite(f.endAt) && f.startAt < f.endAt &&
      [f.baseline.totalReturnPct, f.baseline.maxDrawdownPct, f.baseline.performance.expectancy,
        f.candidate.totalReturnPct, f.candidate.maxDrawdownPct, f.candidate.performance.expectancy].every(Number.isFinite) &&
      f.baseline.maxDrawdownPct >= 0 && f.candidate.maxDrawdownPct >= 0 &&
      Array.isArray(f.baseline.trades) && Array.isArray(f.candidate.trades) && f.candidate.trades.length > 0);
}

export function recordCandidateEvaluation(r: StrategyRegistry, id: string, e: CandidateEvaluation): StrategyRegistry {
  const p = r.profiles.find((x) => x.id === id);
  if (!p || p.status !== "candidate") throw new Error("Only a registered candidate can be evaluated");
  if (e.candidateId !== id) throw new Error("Evaluation candidate id does not match profile");
  const passed = hasPassedEvaluation(e);
  const evaluation = { ...e, folds: e.folds.map((f) => ({ ...f, baseline: { ...f.baseline, performance: { ...f.baseline.performance }, trades: [...f.baseline.trades] }, candidate: { ...f.candidate, performance: { ...f.candidate.performance }, trades: [...f.candidate.trades] } })) };
  return { ...replaceProfile(r, { ...p, status: passed ? "eligible" : "retired", evaluation }),
    lastDecision: passed ? `Candidate ${id} passed walk-forward; awaiting paper trial approval` : `Candidate ${id} rejected by walk-forward gates` };
}

export function startPaperTrial(r: StrategyRegistry, id: string): StrategyRegistry {
  if (r.trialProfileId) throw new Error("A paper trial is already in progress");
  const candidate = r.profiles.find((p) => p.id === id);
  if (!candidate || candidate.status !== "eligible" || !hasPassedEvaluation(candidate.evaluation)) throw new Error("Candidate has not passed walk-forward evaluation");
  const active = r.profiles.find((p) => p.id === r.activeProfileId);
  if (!active || active.status !== "active") throw new Error("Current active profile is invalid");
  let next = replaceProfile(r, { ...active, status: "retired" });
  next = replaceProfile(next, { ...candidate, status: "paper_trial" });
  return { ...next, previousProfileId: active.id, activeProfileId: id, trialProfileId: id, observations: [], lastDecision: `Paper trial started for ${id}; live trading remains disabled` };
}

export function completePaperTrial(r: StrategyRegistry, id: string): StrategyRegistry {
  if (r.trialProfileId !== id) throw new Error("Profile is not the active paper trial");
  const p = r.profiles.find((x) => x.id === id);
  if (!p || p.status !== "paper_trial") throw new Error("Paper trial profile is invalid");
  return { ...replaceProfile(r, { ...p, status: "active" }), trialProfileId: null, previousProfileId: null, observations: [], lastDecision: `Paper trial ${id} completed and marked active` };
}

export function observePaperTrial(r: StrategyRegistry, o: TrialObservation, policy: TrialPolicy): RegistryDecision {
  if (!r.trialProfileId) return { registry: r, changed: false, reason: "No paper trial is active" };
  if (!validTime(o.at) || !Number.isSafeInteger(o.closedTrades) || o.closedTrades < 0 ||
      ![o.expectancy, o.drawdownPct, policy.minimumTrades, policy.maximumDrawdownPct].every(Number.isFinite) ||
      policy.minimumTrades < 1 || policy.maximumDrawdownPct <= 0 || o.drawdownPct < 0) throw new TypeError("Paper trial observation or policy is invalid");
  const previousObservation = r.observations[r.observations.length - 1];
  if (previousObservation && (o.at <= previousObservation.at || o.closedTrades < previousObservation.closedTrades)) {
    throw new TypeError("Paper trial observations must be chronological and trade counts cannot decrease");
  }
  const observations = [...r.observations, { ...o }];
  const base = { ...r, observations };
  const enough = o.closedTrades >= policy.minimumTrades;
  const breached = enough && (o.drawdownPct > policy.maximumDrawdownPct || o.expectancy <= 0);
  if (!breached) return { registry: { ...base, lastDecision: enough ? "Paper trial remains within configured performance limits" : "Paper trial collecting minimum sample" },
    changed: false, reason: enough ? "Trial remains within limits" : "Insufficient sample; no decision" };
  const previous = r.previousProfileId ? r.profiles.find((p) => p.id === r.previousProfileId) : undefined;
  const trial = r.profiles.find((p) => p.id === r.trialProfileId);
  if (!previous || previous.status !== "retired" || !trial) throw new Error("Rollback target is unavailable");
  let next = replaceProfile(base, { ...trial, status: "rolled_back" });
  next = replaceProfile(next, { ...previous, status: "active" });
  const reason = o.drawdownPct > policy.maximumDrawdownPct ? "Paper trial exceeded maximum drawdown; previous profile restored" : "Paper trial expectancy is non-positive; previous profile restored";
  next = { ...next, activeProfileId: previous.id, previousProfileId: null, trialProfileId: null, lastDecision: reason };
  return { registry: next, changed: true, reason };
}

export const serializeStrategyRegistry = (r: StrategyRegistry) => JSON.stringify(r);

export function parseStrategyRegistry(raw: string | null): StrategyRegistry | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as StrategyRegistry;
    if (v.schemaVersion !== 1 || !Number.isSafeInteger(v.nextVersion) || v.nextVersion < 2 || !Array.isArray(v.profiles) ||
      !validTrialObservations(v.observations) || typeof v.activeProfileId !== "string" || !v.profiles.length ||
      !v.profiles.every((p) => p && typeof p.id === "string" && Number.isSafeInteger(p.version) && p.version > 0 && validTime(p.createdAt) && validParams(p.params) &&
        ["candidate", "eligible", "paper_trial", "active", "retired", "rolled_back"].includes(p.status) &&
        (p.status !== "eligible" && p.status !== "paper_trial" || hasPassedEvaluation(p.evaluation))) ||
      new Set(v.profiles.map((p) => p.id)).size !== v.profiles.length ||
      !v.profiles.some((p) => p.id === v.activeProfileId && (p.status === "active" || p.status === "paper_trial")) ||
      (v.trialProfileId !== null && (!v.profiles.some((p) => p.id === v.trialProfileId && p.status === "paper_trial") || v.activeProfileId !== v.trialProfileId)) ||
      (v.previousProfileId !== null && !v.profiles.some((p) => p.id === v.previousProfileId && p.status === "retired")) ||
      v.nextVersion <= Math.max(...v.profiles.map((p) => p.version))) return null;
    return v;
  } catch { return null; }
}
