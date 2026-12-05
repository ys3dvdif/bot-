import { describe, expect, it } from "vitest";
import { analyzePriceAction } from "./price-action";
import type { Candle } from "./types";

function candles(rows: number[][]): Candle[] {
  return rows.map(([o, h, l, c], i) => ({
    t: i * 60_000, o: o!, h: h!, l: l!, c: c!, v: 100,
  }));
}

describe("deterministic price-action zones", () => {
  it("detects a bullish three-candle FVG and reports its boundaries", () => {
    const data = candles([
      [10, 11, 9, 10],
      [10, 13, 10, 12],
      [13, 15, 12, 14],
      [14, 15, 13, 14.5],
      [14.5, 15.5, 13.5, 15],
      [15, 16, 14, 15.5],
    ]);
    const result = analyzePriceAction(data);
    expect(result.fairValueGap?.side).toBe("bullish");
    expect(result.fairValueGap?.low).toBe(11);
    expect(result.fairValueGap?.high).toBe(12);
  });

  it("does not report an FVG after price trades through its far boundary", () => {
    const data = candles([
      [10, 11, 9, 10],
      [10, 13, 10, 12],
      [13, 15, 12, 14],
      [14, 15, 10.5, 11],
      [11, 12, 10, 11.5],
      [11.5, 12, 10.5, 11],
    ]);
    expect(analyzePriceAction(data).fairValueGap).toBeNull();
  });

  it("fails closed for malformed candle data", () => {
    const data = candles([
      [10, 11, 9, 10], [10, 12, 9, 11], [11, 13, 10, 12],
      [12, 14, 11, 13], [13, 15, 12, 14],
    ]);
    data[4]!.v = -1;
    expect(analyzePriceAction(data).orderBlock).toBeNull();
    expect(analyzePriceAction(data).explanation).toMatch(/Invalid OHLCV/);
  });
});
