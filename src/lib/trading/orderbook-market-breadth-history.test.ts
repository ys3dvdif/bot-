import { describe, expect, it } from "vitest";
import {
  THE_TRUETRADE_BREADTH_HISTORY_LIMIT,
  appendTheTrueTradeBreadthObservation,
  compareTheTrueTradeBreadthObservations,
  createTheTrueTradeBreadthObservation,
  isTheTrueTradeBreadthObservation,
  parseTheTrueTradeBreadthHistory,
  serializeTheTrueTradeBreadthHistory,
  type TheTrueTradeBreadthObservation,
} from "./orderbook-market-breadth-history";
import type { TheTrueTradeMarketBreadth } from "./orderbook-market-breadth";

const breadth: TheTrueTradeMarketBreadth = {
  requestedMarkets: 3,
  freshMarkets: 3,
  excludedMarkets: 0,
  pressureCounts: { buy_pressure: 1, sell_pressure: 1, balanced: 1 },
  buyPressurePct: 100 / 3,
  sellPressurePct: 100 / 3,
  balancedPct: 100 / 3,
  medianSpreadBps: 2,
  medianAbsImbalancePct: 20,
  medianMicropriceEdgeBps: 0.5,
};

const observation = (timestamp: number): TheTrueTradeBreadthObservation =>
  createTheTrueTradeBreadthObservation(breadth, timestamp)!;

describe("TheTrueTrade breadth history", () => {
  it("creates only finite timestamped observations", () => {
    expect(createTheTrueTradeBreadthObservation(breadth, 1_800_000_000_000)).not.toBeNull();
    expect(createTheTrueTradeBreadthObservation(breadth, Number.NaN)).toBeNull();
    expect(isTheTrueTradeBreadthObservation({ ...observation(1), freshMarkets: 9 })).toBe(false);
  });

  it("rejects inconsistent percentages, impossible metrics, and invalid timestamps", () => {
    const valid = observation(100);
    expect(isTheTrueTradeBreadthObservation({ ...valid, buyPressurePct: 50 })).toBe(false);
    expect(isTheTrueTradeBreadthObservation({ ...valid, medianSpreadBps: -0.1 })).toBe(false);
    expect(isTheTrueTradeBreadthObservation({ ...valid, medianAbsImbalancePct: 100.1 })).toBe(false);
    expect(isTheTrueTradeBreadthObservation({ ...valid, timestamp: 0 })).toBe(false);
    expect(isTheTrueTradeBreadthObservation({ ...valid, timestamp: 1.5 })).toBe(false);
  });

  it("accepts empty breadth only when all percentage metrics are null", () => {
    const empty: TheTrueTradeMarketBreadth = {
      requestedMarkets: 2,
      freshMarkets: 0,
      excludedMarkets: 2,
      pressureCounts: { buy_pressure: 0, sell_pressure: 0, balanced: 0 },
      buyPressurePct: null,
      sellPressurePct: null,
      balancedPct: null,
      medianSpreadBps: null,
      medianAbsImbalancePct: null,
      medianMicropriceEdgeBps: null,
    };
    expect(createTheTrueTradeBreadthObservation(empty, 100)).not.toBeNull();
    expect(createTheTrueTradeBreadthObservation({ ...empty, buyPressurePct: 0 }, 100)).toBeNull();
  });

  it("keeps observations chronological and replaces duplicate timestamps", () => {
    const first = observation(100);
    const later = observation(300);
    const replacement = { ...observation(100), medianSpreadBps: 9 };
    const result = appendTheTrueTradeBreadthObservation(
      appendTheTrueTradeBreadthObservation([later], first),
      replacement,
    );
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({ timestamp: 100, medianSpreadBps: 9 });
    expect(result[1].timestamp).toBe(300);
  });

  it("bounds history to the newest 500 observations", () => {
    const history = Array.from({ length: THE_TRUETRADE_BREADTH_HISTORY_LIMIT + 5 }, (_, i) => observation(i + 1));
    const result = history.reduce((items, item) => appendTheTrueTradeBreadthObservation(items, item), [] as TheTrueTradeBreadthObservation[]);
    expect(result).toHaveLength(THE_TRUETRADE_BREADTH_HISTORY_LIMIT);
    expect(result[0].timestamp).toBe(6);
    expect(result.at(-1)?.timestamp).toBe(THE_TRUETRADE_BREADTH_HISTORY_LIMIT + 5);
  });

  it("ignores malformed stored entries and safely handles invalid JSON", () => {
    const raw = JSON.stringify([observation(10), { ...observation(20), excludedMarkets: 99 }, observation(30)]);
    expect(parseTheTrueTradeBreadthHistory(raw).map((item) => item.timestamp)).toEqual([10, 30]);
    expect(parseTheTrueTradeBreadthHistory("{broken")).toEqual([]);
    expect(parseTheTrueTradeBreadthHistory(JSON.stringify({ timestamp: 1 }))).toEqual([]);
  });


  it("compares chronological scans and leaves unavailable metric deltas null", () => {
    const previous = observation(100);
    const current = {
      ...observation(300),
      freshMarkets: 2,
      excludedMarkets: 1,
      pressureCounts: { buy_pressure: 0, sell_pressure: 1, balanced: 1 },
      buyPressurePct: 0,
      sellPressurePct: 50,
      balancedPct: 50,
      medianSpreadBps: 3,
      medianMicropriceEdgeBps: null,
    };
    expect(compareTheTrueTradeBreadthObservations(current, previous)).toMatchObject({
      elapsedMs: 200,
      freshMarketsDelta: -1,
      buyPressureDeltaPct: -100 / 3,
      sellPressureDeltaPct: 50 - 100 / 3,
      balancedDeltaPct: 50 - 100 / 3,
      medianSpreadDeltaBps: 1,
      medianMicropriceEdgeDeltaBps: null,
    });
    expect(compareTheTrueTradeBreadthObservations(previous, current)).toBeNull();
  });

  it("round-trips validated observations through JSON storage", () => {
    const history = [observation(10), observation(20)];
    expect(parseTheTrueTradeBreadthHistory(serializeTheTrueTradeBreadthHistory(history))).toEqual(history);
  });
});
