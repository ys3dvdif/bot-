import type { StrategyParams } from "./types";
import type { StrategyProfile, StrategyRegistry } from "./strategy-registry";

export type GeneratedCandidate = {
  id: string;
  changedField: keyof StrategyParams;
  params: StrategyParams;
  signature: string;
};

export type CandidateGenerationResult = {
  candidates: GeneratedCandidate[];
  skippedDuplicates: number;
  skippedPreviouslyRejected: number;
  skippedInvalid: number;
};

const MAX_CANDIDATES = 12;
const PARAM_KEYS: (keyof StrategyParams)[] = [
  "emaFast", "emaSlow", "rsiPeriod", "rsiOverbought", "rsiOversold",
  "macdFast", "macdSlow", "macdSignal", "bbPeriod", "bbStdDev",
  "atrPeriod", "volumePeriod", "volumeMultiplier", "srLookback",
  "htfMultiplier", "requireHtfConfirmation", "minScore", "atrStopMult",
  "atrTakeProfitMult",
];

export function strategySignature(params: StrategyParams): string {
  return PARAM_KEYS.map((key) => `${key}=${String(params[key])}`).join("|");
}

function isValidCandidate(p: StrategyParams): boolean {
  const integers = [p.emaFast, p.emaSlow, p.rsiPeriod, p.macdFast, p.macdSlow, p.macdSignal, p.bbPeriod, p.atrPeriod, p.volumePeriod, p.srLookback, p.htfMultiplier];
  const numbers = [p.rsiOverbought, p.rsiOversold, p.bbStdDev, p.volumeMultiplier, p.minScore, p.atrStopMult, p.atrTakeProfitMult];
  return integers.every((v) => Number.isSafeInteger(v) && v > 0) &&
    numbers.every(Number.isFinite) &&
    p.emaFast < p.emaSlow && p.macdFast < p.macdSlow &&
    p.rsiOversold >= 0 && p.rsiOverbought <= 100 && p.rsiOversold < p.rsiOverbought &&
    p.bbPeriod >= 2 && p.bbStdDev > 0 && p.volumeMultiplier > 0 &&
    p.minScore >= 0 && p.minScore <= 100 && p.atrStopMult > 0 &&
    p.atrTakeProfitMult > 0 && typeof p.requireHtfConfirmation === "boolean";
}

function candidateValues(base: StrategyParams): { field: keyof StrategyParams; value: number }[] {
  return [
    { field: "minScore", value: Math.max(0, base.minScore - 5) },
    { field: "minScore", value: Math.min(100, base.minScore + 5) },
    { field: "emaFast", value: Math.max(2, base.emaFast - 2) },
    { field: "emaFast", value: Math.min(base.emaSlow - 1, base.emaFast + 2) },
    { field: "rsiOversold", value: Math.max(5, base.rsiOversold - 5) },
    { field: "rsiOversold", value: Math.min(base.rsiOverbought - 5, base.rsiOversold + 5) },
    { field: "atrStopMult", value: Math.max(0.5, Number((base.atrStopMult - 0.25).toFixed(4))) },
    { field: "atrStopMult", value: Number((base.atrStopMult + 0.25).toFixed(4)) },
    { field: "atrTakeProfitMult", value: Math.max(0.5, Number((base.atrTakeProfitMult - 0.5).toFixed(4))) },
    { field: "atrTakeProfitMult", value: Number((base.atrTakeProfitMult + 0.5).toFixed(4)) },
    { field: "volumeMultiplier", value: Math.max(0.1, Number((base.volumeMultiplier - 0.1).toFixed(4))) },
    { field: "volumeMultiplier", value: Number((base.volumeMultiplier + 0.1).toFixed(4)) },
  ];
}

/**
 * Deterministic, bounded one-factor-at-a-time search around the active profile.
 * It only proposes parameter snapshots; it never evaluates, promotes, or activates them.
 */
export function generateStrategyCandidates(
  registry: StrategyRegistry,
  options: { limit?: number; previouslyRejectedSignatures?: readonly string[] } = {},
): CandidateGenerationResult {
  const limit = options.limit ?? MAX_CANDIDATES;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_CANDIDATES) {
    throw new RangeError(`Candidate limit must be an integer from 1 to ${MAX_CANDIDATES}`);
  }
  if (registry.trialProfileId) throw new Error("Candidate generation is blocked during an active paper trial");
  const active = registry.profiles.find((profile) => profile.id === registry.activeProfileId);
  if (!active || active.status !== "active") throw new Error("Active strategy profile is unavailable");

  const known = new Set(registry.profiles.map((profile) => strategySignature(profile.params)));
  const previouslyRejected = new Set(options.previouslyRejectedSignatures ?? []);
  const seen = new Set<string>();
  const candidates: GeneratedCandidate[] = [];
  let skippedDuplicates = 0;
  let skippedPreviouslyRejected = 0;
  let skippedInvalid = 0;

  for (const proposal of candidateValues(active.params)) {
    if (candidates.length >= limit) break;
    const params = { ...active.params, [proposal.field]: proposal.value } as StrategyParams;
    if (!isValidCandidate(params)) {
      skippedInvalid++;
      continue;
    }
    const signature = strategySignature(params);
    if (known.has(signature) || seen.has(signature)) {
      skippedDuplicates++;
      continue;
    }
    if (previouslyRejected.has(signature)) {
      skippedPreviouslyRejected++;
      continue;
    }
    seen.add(signature);
    const version = registry.nextVersion + candidates.length;
    const value = String(proposal.value).replace(".", "_");
    candidates.push({
      id: `auto-v${version}-${proposal.field}-${value}`,
      changedField: proposal.field,
      params,
      signature,
    });
  }

  return { candidates, skippedDuplicates, skippedPreviouslyRejected, skippedInvalid };
}
