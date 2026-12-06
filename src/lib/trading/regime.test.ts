import { describe, expect, it } from "vitest";
import { generateCandles } from "./market";
import { detectMarketRegime } from "./regime";

describe("market regime detector", () => {
  it("fails closed when there is not enough history", () => {
    expect(detectMarketRegime([]).state).toBe("insufficient_data");
  });

  it("classifies a sustained rising market as an uptrend", () => {
    const candles = Array.from({ length: 80 }, (_, i) => ({
      t: i * 3_600_000, o: 100 + i, h: 101.2 + i, l: 99.8 + i, c: 101 + i, v: 1000,
    }));
    expect(detectMarketRegime(candles).state).toBe("trend_up");
  });

  it("blocks extreme volatility", () => {
    const candles = Array.from({ length: 80 }, (_, i) => ({
      t: i * 3_600_000, o: 100, h: 106, l: 94, c: 100 + (i % 2 ? 0.2 : -0.2), v: 1000,
    }));
    expect(detectMarketRegime(candles).state).toBe("high_volatility");
  });

  it("classifies a quiet flat market as range", () => {
    const candles = Array.from({ length: 80 }, (_, i) => ({
      t: i * 3_600_000, o: 100, h: 100.2, l: 99.8, c: 100 + (i % 2 ? 0.02 : -0.02), v: 1000,
    }));
    expect(detectMarketRegime(candles).state).toBe("range");
  });

  it("does not mutate the supplied candles", () => {
    const candles = generateCandles("BTC/USDT", "1h", 0, 3_600_000 * 100);
    const before = JSON.stringify(candles);
    detectMarketRegime(candles);
    expect(JSON.stringify(candles)).toBe(before);
  });
});
