import { describe, expect, it } from "vitest";
import { analyzeOrderBookPressureStability } from "./orderbook-stability";
import type { OrderBookObservation } from "./orderbook-research";

const observation = (
  timestamp: number,
  pressure: OrderBookObservation["pressure"],
  tickerId = "BTCUSDT-PERP",
): OrderBookObservation => ({
  tickerId,
  timestamp,
  midPrice: 100 + timestamp / 1_000_000,
  pressure,
  imbalance: pressure === "buy_pressure" ? 0.4 : pressure === "sell_pressure" ? -0.4 : 0,
  micropriceEdgeBps: 0,
  spreadBps: 2,
});

describe("TheTrueTrade order-book pressure stability", () => {
  it("measures flips, runs, counts and collection timing", () => {
    const result = analyzeOrderBookPressureStability([
      observation(1_000, "buy_pressure"),
      observation(2_000, "buy_pressure"),
      observation(3_000, "sell_pressure"),
      observation(4_000, "sell_pressure"),
      observation(5_000, "balanced"),
    ], "BTCUSDT-PERP");

    expect(result.snapshots).toBe(5);
    expect(result.collectionDurationMs).toBe(4_000);
    expect(result.medianGapMs).toBe(1_000);
    expect(result.maxGapMs).toBe(1_000);
    expect(result.pressureFlipCount).toBe(2);
    expect(result.pressureFlipRatePct).toBe(50);
    expect(result.averageRunLength).toBeCloseTo(5 / 3);
    expect(result.longestRun).toBe(2);
    expect(result.pressureCounts).toEqual({ buy_pressure: 2, sell_pressure: 2, balanced: 1 });
  });

  it("isolates contracts and breaks runs across long collection gaps", () => {
    const result = analyzeOrderBookPressureStability([
      observation(1_000, "buy_pressure"),
      observation(2_000, "sell_pressure", "ETHUSDT-PERP"),
      observation(3_000, "buy_pressure"),
      observation(40_000, "buy_pressure"),
      observation(41_000, "sell_pressure"),
    ], "BTCUSDT-PERP");

    expect(result.snapshots).toBe(4);
    expect(result.pressureFlipCount).toBe(1);
    expect(result.pressureFlipRatePct).toBe(50);
    expect(result.longestRun).toBe(2);
    expect(result.maxGapMs).toBe(37_000);
  });

  it("ignores duplicate timestamps so repeated snapshots cannot inflate persistence", () => {
    const result = analyzeOrderBookPressureStability([
      observation(1_000, "buy_pressure"),
      observation(1_000, "sell_pressure"),
      observation(2_000, "buy_pressure"),
    ], "BTCUSDT-PERP");

    expect(result.snapshots).toBe(2);
    expect(result.pressureCounts).toEqual({ buy_pressure: 2, sell_pressure: 0, balanced: 0 });
    expect(result.pressureFlipCount).toBe(0);
    expect(result.collectionDurationMs).toBe(1_000);
  });

  it("uses only the most recent bounded window", () => {
    const history = Array.from({ length: 8 }, (_, index) =>
      observation((index + 1) * 1_000, index < 4 ? "buy_pressure" : "sell_pressure"));
    const result = analyzeOrderBookPressureStability(history, "BTCUSDT-PERP", 4);
    expect(result.snapshots).toBe(4);
    expect(result.pressureCounts).toEqual({ buy_pressure: 0, sell_pressure: 4, balanced: 0 });
    expect(result.pressureFlipCount).toBe(0);
  });

  it("returns null rates when there are not enough connected observations", () => {
    const result = analyzeOrderBookPressureStability([
      observation(1_000, "balanced"),
      observation(50_000, "balanced"),
    ], "BTCUSDT-PERP");
    expect(result.pressureFlipRatePct).toBeNull();
    expect(result.medianGapMs).toBe(49_000);
  });

  it("rejects invalid parameters", () => {
    expect(() => analyzeOrderBookPressureStability([], "BTCUSDT-PERP", 1)).toThrow();
    expect(() => analyzeOrderBookPressureStability([], "BTCUSDT-PERP", 501)).toThrow();
    expect(() => analyzeOrderBookPressureStability([], "BTCUSDT-PERP", 10, 0)).toThrow();
  });
});
