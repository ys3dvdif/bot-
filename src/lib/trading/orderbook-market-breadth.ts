import type { TheTrueTradeResearchRow } from "./orderbook-market-scan";

export type TheTrueTradeMarketBreadth = {
  requestedMarkets: number;
  freshMarkets: number;
  excludedMarkets: number;
  pressureCounts: {
    buy_pressure: number;
    sell_pressure: number;
    balanced: number;
  };
  buyPressurePct: number | null;
  sellPressurePct: number | null;
  balancedPct: number | null;
  medianSpreadBps: number | null;
  medianAbsImbalancePct: number | null;
  medianMicropriceEdgeBps: number | null;
};

/**
 * Cross-sectional summary of fresh public order-book snapshots.
 * Stale, invalid, unavailable, or insufficient-depth markets are excluded.
 * Breadth is descriptive context, never a market-wide signal or trade instruction.
 */
export function summarizeTheTrueTradeMarketBreadth(
  rows: readonly TheTrueTradeResearchRow[],
): TheTrueTradeMarketBreadth {
  if (!Array.isArray(rows) || rows.length > 8) {
    throw new TypeError("Market breadth requires between zero and eight research rows");
  }
  const seen = new Set<string>();
  for (const row of rows) {
    if (!row || typeof row !== "object" ||
        typeof row.tickerId !== "string" || !/^[A-Z0-9]+-PERP$/.test(row.tickerId) ||
        seen.has(row.tickerId) ||
        typeof row.ok !== "boolean" ||
        !["fresh", "stale", "invalid", "unavailable"].includes(row.quality) ||
        !["buy_pressure", "sell_pressure", "balanced", "insufficient_depth"].includes(row.pressure)) {
      throw new TypeError("Invalid or duplicate TheTrueTrade research row");
    }
    seen.add(row.tickerId);
  }

  const fresh = rows.filter((row) => row.ok && row.quality === "fresh" &&
    row.pressure !== "insufficient_depth");
  const pressureCounts = { buy_pressure: 0, sell_pressure: 0, balanced: 0 };
  for (const row of fresh) pressureCounts[row.pressure as keyof typeof pressureCounts] += 1;

  const median = (values: number[]): number | null => {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
  };
  const validMetric = (value: number | null): value is number =>
    value !== null && Number.isFinite(value);

  const pct = (count: number) => fresh.length ? count / fresh.length * 100 : null;
  return {
    requestedMarkets: rows.length,
    freshMarkets: fresh.length,
    excludedMarkets: rows.length - fresh.length,
    pressureCounts,
    buyPressurePct: pct(pressureCounts.buy_pressure),
    sellPressurePct: pct(pressureCounts.sell_pressure),
    balancedPct: pct(pressureCounts.balanced),
    medianSpreadBps: median(fresh.map((row) => row.spreadBps).filter(validMetric)),
    medianAbsImbalancePct: median(fresh.map((row) => row.imbalance)
      .filter(validMetric).map((value) => Math.abs(value) * 100)),
    medianMicropriceEdgeBps: median(fresh.map((row) => row.micropriceEdgeBps).filter(validMetric)),
  };
}
