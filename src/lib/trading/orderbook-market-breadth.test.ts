import { describe, expect, it } from "vitest";
import { summarizeTheTrueTradeMarketBreadth } from "./orderbook-market-breadth";
import type { TheTrueTradeResearchRow } from "./orderbook-market-scan";

const row = (
  tickerId: string,
  pressure: TheTrueTradeResearchRow["pressure"],
  overrides: Partial<TheTrueTradeResearchRow> = {},
): TheTrueTradeResearchRow => ({
  tickerId, ok: true, observedAt: 1_800_000_000_000, quality: "fresh", pressure,
  ageMs: 100, midPrice: 100, spreadBps: 2, imbalance: 0.2,
  micropriceEdgeBps: 0.5, bidNotional: 1_000, askNotional: 900,
  depthLevels: 10, explanation: "Fresh descriptive snapshot",
  ...overrides,
});

describe("TheTrueTrade cross-market breadth", () => {
  it("summarizes only fresh usable markets and excludes stale or unavailable rows", () => {
    const result = summarizeTheTrueTradeMarketBreadth([
      row("BTCUSDT-PERP", "buy_pressure", { spreadBps: 2, imbalance: 0.2 }),
      row("ETHUSDT-PERP", "sell_pressure", { spreadBps: 4, imbalance: -0.4, micropriceEdgeBps: -0.5 }),
      row("SOLUSDT-PERP", "balanced"),
      row("XRPUSDT-PERP", "buy_pressure", { ok: false, quality: "stale" }),
      row("DOGEUSDT-PERP", "insufficient_depth", { ok: false, quality: "invalid" }),
    ]);
    expect(result).toMatchObject({
      requestedMarkets: 5, freshMarkets: 3, excludedMarkets: 2,
      pressureCounts: { buy_pressure: 1, sell_pressure: 1, balanced: 1 },
      medianSpreadBps: 2, medianAbsImbalancePct: 20, medianMicropriceEdgeBps: 0.5,
    });
    expect(result.buyPressurePct).toBeCloseTo(100 / 3, 12);
    expect(result.sellPressurePct).toBeCloseTo(100 / 3, 12);
    expect(result.balancedPct).toBeCloseTo(100 / 3, 12);
  });

  it("returns null percentages and medians when every market is excluded", () => {
    const result = summarizeTheTrueTradeMarketBreadth([
      row("BTCUSDT-PERP", "buy_pressure", { ok: false, quality: "stale" }),
    ]);
    expect(result.freshMarkets).toBe(0);
    expect(result.excludedMarkets).toBe(1);
    expect(result.buyPressurePct).toBeNull();
    expect(result.medianSpreadBps).toBeNull();
  });

  it("handles an empty batch without inventing market breadth", () => {
    expect(summarizeTheTrueTradeMarketBreadth([])).toMatchObject({
      requestedMarkets: 0, freshMarkets: 0, excludedMarkets: 0,
      buyPressurePct: null, sellPressurePct: null, balancedPct: null,
      medianSpreadBps: null, medianAbsImbalancePct: null, medianMicropriceEdgeBps: null,
    });
  });

  it("rejects duplicate contracts, malformed rows, and batches over eight", () => {
    expect(() => summarizeTheTrueTradeMarketBreadth([
      row("BTCUSDT-PERP", "buy_pressure"), row("BTCUSDT-PERP", "sell_pressure"),
    ])).toThrow("Invalid or duplicate");
    expect(() => summarizeTheTrueTradeMarketBreadth([
      row("not-a-contract", "buy_pressure"),
    ])).toThrow("Invalid or duplicate");
    expect(() => summarizeTheTrueTradeMarketBreadth(Array.from({ length: 9 }, (_, i) =>
      row(`T${i}-PERP`, "balanced")
    ))).toThrow("between zero and eight");
  });
});
