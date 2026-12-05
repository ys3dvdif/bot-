import { describe, expect, it } from "vitest";
import { analyzeMarketStructure } from "./market-structure";
import type { Candle } from "./types";

function fixture(lastClose = 15.5): Candle[] {
  const rows = [
    [8, 10, 7, 9],
    [9, 11, 8, 10],
    [10, 15, 7, 12],
    [11, 12, 6, 10],
    [9, 11, 5, 8],
    [7, 10, 3, 6],
    [8, 11, 4, 9],
    [9, 12, 5, 10],
    [10, 13, 6, 11],
    [11, 14, 7, 13],
    [14.7, 16, lastClose < 15 ? 14.2 : 14.5, lastClose],
  ];
  return rows.map(([o, h, l, c], i) => ({ t: i * 60_000, o: o!, h: h!, l: l!, c: c!, v: 100 }));
}

describe("confirmed-pivot market structure", () => {
  it("detects a bullish break only after the swing high is confirmed", () => {
    const result = analyzeMarketStructure(fixture());
    expect(result.event).toBe("BOS_UP");
    expect(result.bias).toBe("up");
    expect(result.swingHigh).toBe(15);
    expect(result.swingLow).toBe(3);
  });

  it("detects a liquidity sweep when price wicks above a swing high and closes below", () => {
    const result = analyzeMarketStructure(fixture(14.5));
    expect(result.event).toBe("LIQUIDITY_SWEEP_HIGH");
    expect(result.bias).toBe("neutral");
    expect(result.explanation).toMatch(/closed back below/);
  });

  it("fails closed for insufficient or malformed candles", () => {
    expect(analyzeMarketStructure(fixture().slice(0, 4)).event).toBe("NONE");
    const malformed = fixture();
    malformed[10] = { ...malformed[10]!, c: Number.NaN };
    expect(analyzeMarketStructure(malformed).explanation).toMatch(/Invalid OHLCV/);
  });
});
