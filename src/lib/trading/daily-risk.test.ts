import { describe, expect, it } from "vitest";
import { rollDailyRiskBaseline } from "./daily-risk";

describe("daily risk baseline", () => {
  it("keeps the baseline within the same UTC day", () => {
    const baseline = { dayKey: "2026-12-05", dayStartEquity: 10_000 };
    expect(rollDailyRiskBaseline(baseline, Date.parse("2026-12-05T23:59:59Z"), 9_500)).toBe(baseline);
  });

  it("resets the baseline at the first observed UTC day change", () => {
    expect(rollDailyRiskBaseline(
      { dayKey: "2026-12-05", dayStartEquity: 10_000 },
      Date.parse("2026-12-06T00:00:01Z"),
      9_750,
    )).toEqual({ dayKey: "2026-12-06", dayStartEquity: 9_750 });
  });

  it("does not replace a valid baseline with invalid equity or time", () => {
    const baseline = { dayKey: "2026-12-05", dayStartEquity: 10_000 };
    expect(rollDailyRiskBaseline(baseline, Date.now(), Number.NaN)).toBe(baseline);
    expect(rollDailyRiskBaseline(baseline, Number.NaN, 9_000)).toBe(baseline);
    expect(rollDailyRiskBaseline(baseline, 8_640_000_000_000_001, 9_000)).toBe(baseline);
  });
});
