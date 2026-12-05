import { describe, expect, it } from "vitest";
import { deriveAdaptiveThreshold } from "./adaptive";

const outcomes = (values: number[]) => values.map((pnl) => ({ pnl }));

describe("conservative adaptive signal filter", () => {
  it("keeps the configured threshold until enough closed trades exist", () => {
    expect(deriveAdaptiveThreshold(60, outcomes([-1, 2, -1, 2])).minScore).toBe(60);
    expect(deriveAdaptiveThreshold(60, outcomes([-1, 2, -1, 2])).state).toBe("insufficient_history");
  });

  it("tightens the threshold after a negative rolling expectancy", () => {
    const decision = deriveAdaptiveThreshold(60, outcomes([-2, -1, 1, -1, 1, -2, 1, -1]));
    expect(decision.minScore).toBe(65);
    expect(decision.state).toBe("protective_filter");
    expect(decision.sampleSize).toBe(8);
  });

  it("tightens more after four consecutive realized losses", () => {
    const decision = deriveAdaptiveThreshold(60, outcomes([-1, -2, -1, -3, 2, 2, 2, 2]));
    expect(decision.minScore).toBe(70);
    expect(decision.consecutiveLosses).toBe(4);
    expect(decision.state).toBe("loss_streak");
  });

  it("never exceeds the protective cap or lowers the user's configured baseline", () => {
    expect(deriveAdaptiveThreshold(82, outcomes([-2, -2, -2, -2, 1, 1, 1, 1])).minScore).toBe(85);
    expect(deriveAdaptiveThreshold(70, outcomes(Array(12).fill(2))).minScore).toBe(70);
  });

  it("rejects invalid history and configuration", () => {
    expect(() => deriveAdaptiveThreshold(101, [])).toThrow("between 0 and 100");
    expect(() => deriveAdaptiveThreshold(60, [{ pnl: Number.NaN }])).toThrow("finite realized");
    expect(() => deriveAdaptiveThreshold(60, [], 2)).toThrow("between 5 and 100");
  });
});
