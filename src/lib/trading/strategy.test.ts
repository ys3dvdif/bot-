import { describe, expect, it } from "vitest";

import { generateCandles } from "./market";
import { evaluate } from "./strategy";
import { DEFAULT_STRATEGY } from "./types";

const validCandles = generateCandles("BTC/USDT", "1h", 0, 60_000 * 360);

describe("strategy input validation", () => {
  it("returns a finite no-trade signal for valid market data", () => {
    const signal = evaluate(validCandles, DEFAULT_STRATEGY);
    expect(signal.side).toMatch(/^(long|short|none)$/);
    expect(Number.isFinite(signal.score)).toBe(true);
    expect(Number.isFinite(signal.price)).toBe(true);
    if (signal.side !== "none") {
      expect(signal.stop).toBeTypeOf("number");
      expect(signal.takeProfit).toBeTypeOf("number");
    }
  });

  it("blocks NaN candle prices", () => {
    const broken = validCandles.map((c, i) => i === validCandles.length - 1 ? { ...c, c: Number.NaN } : c);
    const signal = evaluate(broken, DEFAULT_STRATEGY);
    expect(signal.side).toBe("none");
    expect(signal.reasons[0]).toMatch(/Invalid OHLCV/);
    expect(signal.stop).toBeNull();
  });

  it("blocks inconsistent OHLC ranges", () => {
    const broken = validCandles.map((c, i) => i === validCandles.length - 1 ? { ...c, h: c.l - 1 } : c);
    const signal = evaluate(broken, DEFAULT_STRATEGY);
    expect(signal.side).toBe("none");
    expect(signal.reasons[0]).toMatch(/Invalid OHLCV/);
  });

  it("blocks duplicate or out-of-order candle timestamps", () => {
    const broken = validCandles.map((c, i) => i === validCandles.length - 1 ? { ...c, t: validCandles[i - 1]!.t } : c);
    const signal = evaluate(broken, DEFAULT_STRATEGY);
    expect(signal.side).toBe("none");
    expect(signal.reasons[0]).toMatch(/Invalid OHLCV/);
  });

  it("blocks non-finite strategy parameters", () => {
    const signal = evaluate(validCandles, { ...DEFAULT_STRATEGY, atrStopMult: Number.POSITIVE_INFINITY });
    expect(signal.side).toBe("none");
    expect(signal.reasons[0]).toMatch(/Invalid strategy settings/);
  });

  it("blocks invalid fast/slow indicator relationships", () => {
    const signal = evaluate(validCandles, { ...DEFAULT_STRATEGY, emaFast: 30, emaSlow: 20 });
    expect(signal.side).toBe("none");
    expect(signal.reasons[0]).toMatch(/Invalid strategy settings/);
  });

  it("blocks candles with negative volume", () => {
    const broken = validCandles.map((c, i) => i === 4 ? { ...c, v: -1 } : c);
    const signal = evaluate(broken, DEFAULT_STRATEGY);
    expect(signal.side).toBe("none");
    expect(signal.reasons[0]).toMatch(/Invalid OHLCV/);
  });
  it("uses independently supplied closed higher-timeframe candles", () => {
    const higher = Array.from({ length: 40 }, (_, i) => ({
      t: i * 4 * 60 * 60_000,
      o: 100 + i,
      h: 102 + i,
      l: 99 + i,
      c: 101 + i,
      v: 100 + i,
    }));
    const primary = generateCandles("BTC/USDT", "1h", 0, 60_000 * 60 * 360);
    const signal = evaluate(primary, DEFAULT_STRATEGY, higher);
    expect(signal.htfTrend).toBe("up");
  });

  it("fails closed when independent higher-timeframe data is malformed or insufficient", () => {
    const short = validCandles.slice(0, 10);
    const primary = generateCandles("BTC/USDT", "1h", 0, 60_000 * 60 * 360);
    const insufficient = evaluate(primary, DEFAULT_STRATEGY, short);
    expect(insufficient.side).toBe("none");
    expect(insufficient.reasons[0]).toMatch(/NO_TRADE/);

    const malformed = Array.from({ length: 40 }, (_, i) => ({
      t: i * 60_000,
      o: 100 + i,
      h: 102 + i,
      l: 99 + i,
      c: i === 39 ? Number.NaN : 101 + i,
      v: 100 + i,
    }));
    const invalid = evaluate(primary, DEFAULT_STRATEGY, malformed);
    expect(invalid.side).toBe("none");
    expect(invalid.reasons[0]).toMatch(/NO_TRADE/);
  });
});
