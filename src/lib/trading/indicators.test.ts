import { describe, expect, it } from "vitest";
import { aggregate } from "./indicators";
import type { Candle } from "./types";

const makeCandles = (count: number, start = 0): Candle[] =>
  Array.from({ length: count }, (_, i) => ({
    t: start + i * 60_000,
    o: 100 + i,
    h: 102 + i,
    l: 99 + i,
    c: 101 + i,
    v: 10 + i,
  }));

describe("higher-timeframe candle aggregation", () => {
  it("aligns buckets to epoch boundaries rather than the supplied window start", () => {
    const candles = makeCandles(12, 60_000);
    const result = aggregate(candles, 4);
    expect(result.map((c) => c.t)).toEqual([4 * 60_000, 8 * 60_000]);
    expect(result[0]).toMatchObject({ o: 103, c: 104, h: 106, l: 102, v: 42 });
  });

  it("discards incomplete leading and trailing buckets", () => {
    const candles = makeCandles(7);
    const result = aggregate(candles, 4);
    expect(result).toHaveLength(1);
    expect(result[0]?.t).toBe(0);
  });

  it("discards a bucket with a missing sub-candle", () => {
    const candles = makeCandles(8).filter((_, index) => index !== 2);
    const result = aggregate(candles, 4);
    expect(result).toHaveLength(1);
    expect(result[0]?.t).toBe(4 * 60_000);
  });

  it("rejects invalid multipliers and insufficient input", () => {
    expect(aggregate(makeCandles(5), 0)).toEqual([]);
    expect(aggregate(makeCandles(5), 1.5)).toEqual([]);
    expect(aggregate(makeCandles(3), 4)).toEqual([]);
  });
});
