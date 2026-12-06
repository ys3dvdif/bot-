import { describe, expect, it } from "vitest";
import { createStrategyRegistry, addStrategyCandidate } from "./strategy-registry";
import { generateStrategyCandidates, strategySignature } from "./candidate-generator";
import { DEFAULT_STRATEGY } from "./types";

describe("deterministic strategy candidate generation", () => {
  it("generates a bounded, deterministic set of one-factor candidates", () => {
    const registry = createStrategyRegistry(DEFAULT_STRATEGY, 1);
    const first = generateStrategyCandidates(registry);
    const second = generateStrategyCandidates(registry);
    expect(first.candidates.length).toBeGreaterThan(0);
    expect(first.candidates.length).toBeLessThanOrEqual(12);
    expect(first.candidates.map((item) => item.id)).toEqual(second.candidates.map((item) => item.id));
    expect(first.candidates.map((item) => item.signature)).toEqual(second.candidates.map((item) => item.signature));
    for (const candidate of first.candidates) {
      const changed = Object.keys(DEFAULT_STRATEGY).filter((key) =>
        DEFAULT_STRATEGY[key as keyof typeof DEFAULT_STRATEGY] !== candidate.params[key as keyof typeof DEFAULT_STRATEGY],
      );
      expect(changed).toEqual([candidate.changedField]);
    }
  });

  it("does not mutate registry or baseline parameters", () => {
    const registry = createStrategyRegistry(DEFAULT_STRATEGY, 1);
    const before = JSON.stringify(registry);
    generateStrategyCandidates(registry);
    expect(JSON.stringify(registry)).toBe(before);
    expect(strategySignature(registry.profiles[0]!.params)).toBe(strategySignature(DEFAULT_STRATEGY));
  });

  it("skips candidates already present in version history", () => {
    const registry = createStrategyRegistry(DEFAULT_STRATEGY, 1);
    const first = generateStrategyCandidates(registry);
    const withKnown = addStrategyCandidate(registry, first.candidates[0]!.id, first.candidates[0]!.params, 2);
    const next = generateStrategyCandidates(withKnown);
    expect(next.candidates.some((item) => item.signature === first.candidates[0]!.signature)).toBe(false);
    expect(next.skippedDuplicates).toBeGreaterThan(0);
  });

  it("skips only exact profiles marked as repeatedly rejected by research memory", () => {
    const registry = createStrategyRegistry(DEFAULT_STRATEGY, 1);
    const first = generateStrategyCandidates(registry);
    const rejected = first.candidates[0]!;
    const withRejectedProfile = addStrategyCandidate(registry, rejected.id, rejected.params, 2);
    const next = generateStrategyCandidates(withRejectedProfile, { previouslyRejectedSignatures: [rejected.signature] });
    expect(next.candidates.some((item) => item.signature === rejected.signature)).toBe(false);
    expect(next.skippedPreviouslyRejected).toBe(1);
    expect(next.skippedDuplicates).toBe(0);
  });

  it("respects a smaller requested limit and rejects invalid limits", () => {
    const registry = createStrategyRegistry(DEFAULT_STRATEGY, 1);
    expect(generateStrategyCandidates(registry, { limit: 3 }).candidates).toHaveLength(3);
    expect(() => generateStrategyCandidates(registry, { limit: 13 })).toThrow(/limit/);
  });

  it("blocks generation while a paper trial is active", () => {
    const registry = createStrategyRegistry(DEFAULT_STRATEGY, 1);
    const candidate = generateStrategyCandidates(registry).candidates[0]!;
    const withCandidate = addStrategyCandidate(registry, candidate.id, candidate.params, 2);
    const trialRegistry = {
      ...withCandidate,
      activeProfileId: candidate.id,
      trialProfileId: candidate.id,
      profiles: withCandidate.profiles.map((profile) => profile.id === "baseline-v1"
        ? { ...profile, status: "retired" as const }
        : profile.id === candidate.id ? { ...profile, status: "paper_trial" as const } : profile),
    };
    expect(() => generateStrategyCandidates(trialRegistry)).toThrow(/active paper trial/);
  });
});
