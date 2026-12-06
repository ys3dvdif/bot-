import { describe, expect, it } from "vitest";
import { createTheTrueTradeBreadthObservation, type TheTrueTradeBreadthObservation } from "./orderbook-market-breadth-history";
import { summarizeTheTrueTradeBreadthHistoryQuality } from "./orderbook-market-breadth-history-quality";
import type { TheTrueTradeMarketBreadth } from "./orderbook-market-breadth";

const breadth: TheTrueTradeMarketBreadth = {
  requestedMarkets: 4,
  freshMarkets: 2,
  excludedMarkets: 2,
  pressureCounts: { buy_pressure: 1, sell_pressure: 1, balanced: 0 },
  buyPressurePct: 50,
  sellPressurePct: 50,
  balancedPct: 0,
  medianSpreadBps: 2,
  medianAbsImbalancePct: 20,
  medianMicropriceEdgeBps: 0.5,
};

const observation = (timestamp: number, overrides: Partial<TheTrueTradeMarketBreadth> = {}) =>
  createTheTrueTradeBreadthObservation({ ...breadth, ...overrides }, timestamp)!;

describe("TheTrueTrade breadth history quality", () => {
  it("summarizes scan gaps, connected coverage, and weighted fresh-market coverage", () => {
    const history = [observation(1_000), observation(31_000), observation(151_000)];
    expect(summarizeTheTrueTradeBreadthHistoryQuality(history)).toMatchObject({
      scans: 3,
      collectionDurationMs: 150_000,
      medianScanIntervalMs: 75_000,
      maximumScanGapMs: 120_000,
      longGapCount: 1,
      connectedTransitions: 1,
      connectedTransitionPct: 50,
      freshMarketCoveragePct: 50,
    });
  });

  it("measures population variability without treating it as predictive accuracy", () => {
    const history = [
      observation(1_000),
      observation(2_000, {
        buyPressurePct: 100,
        sellPressurePct: 0,
        balancedPct: 0,
        pressureCounts: { buy_pressure: 2, sell_pressure: 0, balanced: 0 },
        medianSpreadBps: 4,
      }),
    ];
    expect(summarizeTheTrueTradeBreadthHistoryQuality(history)).toMatchObject({
      buyPressureStdDevPct: 25,
      sellPressureStdDevPct: 25,
      balancedStdDevPct: 0,
      medianSpreadStdDevBps: 1,
    });
  });

  it("measures imbalance and microprice-edge variability across scans", () => {
    const history = [
      observation(1_000, { medianAbsImbalancePct: 10, medianMicropriceEdgeBps: -2 }),
      observation(2_000, { medianAbsImbalancePct: 30, medianMicropriceEdgeBps: 2 }),
    ];
    expect(summarizeTheTrueTradeBreadthHistoryQuality(history)).toMatchObject({
      medianAbsImbalanceStdDevPct: 10,
      medianMicropriceEdgeStdDevBps: 2,
    });
  });

  it("returns null for metrics without enough observations and handles empty history", () => {
    expect(summarizeTheTrueTradeBreadthHistoryQuality([])).toMatchObject({
      scans: 0,
      collectionDurationMs: null,
      medianScanIntervalMs: null,
      connectedTransitionPct: null,
      freshMarketCoveragePct: null,
      buyPressureStdDevPct: null,
    });
    expect(summarizeTheTrueTradeBreadthHistoryQuality([observation(1_000)])).toMatchObject({
      scans: 1,
      collectionDurationMs: null,
      medianScanIntervalMs: null,
      connectedTransitionPct: null,
      freshMarketCoveragePct: 50,
      buyPressureStdDevPct: null,
      sellPressureStdDevPct: null,
      balancedStdDevPct: null,
      medianSpreadStdDevBps: null,
    });
  });

  it("reports zero variability only after at least two valid scans", () => {
    const identical = [observation(1_000), observation(2_000)];
    expect(summarizeTheTrueTradeBreadthHistoryQuality(identical)).toMatchObject({
      buyPressureStdDevPct: 0,
      sellPressureStdDevPct: 0,
      balancedStdDevPct: 0,
      medianSpreadStdDevBps: 0,
    });
  });

  it("deduplicates timestamps and ignores malformed history entries", () => {
    const duplicate = observation(1_000, { medianSpreadBps: 8 });
    const result = summarizeTheTrueTradeBreadthHistoryQuality([
      observation(1_000),
      duplicate,
      { ...observation(2_000), freshMarkets: 9 } as TheTrueTradeBreadthObservation,
    ]);
    expect(result.scans).toBe(1);
    expect(result.medianSpreadStdDevBps).toBeNull();
  });

  it("rejects invalid continuity thresholds", () => {
    expect(() => summarizeTheTrueTradeBreadthHistoryQuality([], 0)).toThrow();
    expect(() => summarizeTheTrueTradeBreadthHistoryQuality([], 1.5)).toThrow();
  });
});
