import { describe, expect, it } from "vitest";
import { analyzeHistoricalDataQuality } from "./data-quality";
import type { Candle } from "./types";

function candles(count = 120): Candle[] {
  return Array.from({ length: count }, (_, i) => ({
    t: i * 60_000,
    o: 100 + i * 0.01,
    h: 101 + i * 0.01,
    l: 99 + i * 0.01,
    c: 100.5 + i * 0.01,
    v: 10,
  }));
}

describe("historical candle quality diagnostics", () => {
  it("recognizes regular intervals without mutating the input", () => {
    const input = candles();
    const before = structuredClone(input);
    const result = analyzeHistoricalDataQuality(input);
    expect(result.usable).toBe(true);
    expect(result.inferredIntervalMs).toBe(60_000);
    expect(result.intervalConsistencyPct).toBe(100);
    expect(result.gapCount).toBe(0);
    expect(input).toEqual(before);
  });

  it("reports timestamp gaps without filling or dropping data", () => {
    const input = candles();
    input[50]!.t += 60_000;
    for (let i = 51; i < input.length; i++) input[i]!.t += 60_000;
    const result = analyzeHistoricalDataQuality(input);
    expect(result.gapCount).toBe(1);
    expect(result.warnings.some((warning) => warning.includes("timestamp gaps"))).toBe(true);
  });

  it("flags repeated flat candles and zero volume", () => {
    const input = candles();
    for (let i = 0; i < 20; i++) {
      input[i] = { ...input[i]!, o: 100, h: 100, l: 100, c: 100, v: 0 };
    }
    const result = analyzeHistoricalDataQuality(input);
    expect(result.flatCandleCount).toBe(20);
    expect(result.zeroVolumeCount).toBe(20);
    expect(result.warnings.some((warning) => warning.includes("zero volume"))).toBe(true);
  });

  it("rejects invalid and unordered candle data", () => {
    const input = candles();
    input[10]!.t = input[9]!.t;
    expect(() => analyzeHistoricalDataQuality(input)).toThrow(/Invalid or unordered/);
    expect(() => analyzeHistoricalDataQuality(candles(99))).toThrow(/At least 100/);
  });

  it("flags isolated extreme returns for source review", () => {
    const input = candles();
    input[60] = { ...input[60]!, o: 100, h: 250, l: 99, c: 240 };
    const result = analyzeHistoricalDataQuality(input);
    expect(result.extremeReturnCount).toBeGreaterThan(0);
    expect(result.warnings.some((warning) => warning.includes("source verification"))).toBe(true);
  });
});
