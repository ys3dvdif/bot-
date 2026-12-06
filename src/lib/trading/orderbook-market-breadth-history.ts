import type { TheTrueTradeMarketBreadth } from "./orderbook-market-breadth";

export const THE_TRUETRADE_BREADTH_HISTORY_KEY = "thetruetrade-market-breadth-history-v1";
export const THE_TRUETRADE_BREADTH_HISTORY_LIMIT = 500;

export type TheTrueTradeBreadthObservation = TheTrueTradeMarketBreadth & {
  timestamp: number;
};

function isNullableFinite(value: unknown): value is number | null {
  return value === null || (typeof value === "number" && Number.isFinite(value));
}

export function isTheTrueTradeBreadthObservation(
  value: unknown,
): value is TheTrueTradeBreadthObservation {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  const counts = item.pressureCounts as Record<string, unknown> | null;
  if (!counts || typeof counts !== "object") return false;
  const integer = (v: unknown) => Number.isInteger(v) && (v as number) >= 0;
  if (!Number.isSafeInteger(item.timestamp) || (item.timestamp as number) <= 0 ||
      !integer(item.requestedMarkets) || (item.requestedMarkets as number) > 8 ||
      !integer(item.freshMarkets) || !integer(item.excludedMarkets) ||
      (item.freshMarkets as number) + (item.excludedMarkets as number) !== item.requestedMarkets ||
      !integer(counts.buy_pressure) || !integer(counts.sell_pressure) || !integer(counts.balanced) ||
      (counts.buy_pressure as number) + (counts.sell_pressure as number) + (counts.balanced as number) !== item.freshMarkets) {
    return false;
  }
  const expectedPercentages = [
    ["buyPressurePct", counts.buy_pressure],
    ["sellPressurePct", counts.sell_pressure],
    ["balancedPct", counts.balanced],
  ] as const;
  for (const [key, count] of expectedPercentages) {
    const metric = item[key];
    if (item.freshMarkets === 0) {
      if (metric !== null) return false;
    } else if (!isNullableFinite(metric) || metric === null ||
      metric < 0 || metric > 100 ||
      Math.abs(metric - ((count as number) / (item.freshMarkets as number)) * 100) > 1e-8) {
      return false;
    }
  }
  if (!isNullableFinite(item.medianSpreadBps) ||
      (item.medianSpreadBps !== null && item.medianSpreadBps < 0) ||
      !isNullableFinite(item.medianAbsImbalancePct) ||
      (item.medianAbsImbalancePct !== null &&
        (item.medianAbsImbalancePct < 0 || item.medianAbsImbalancePct > 100)) ||
      !isNullableFinite(item.medianMicropriceEdgeBps)) {
    return false;
  }
  return true;
}

export function createTheTrueTradeBreadthObservation(
  breadth: TheTrueTradeMarketBreadth,
  timestamp: number,
): TheTrueTradeBreadthObservation | null {
  const observation = { ...breadth, timestamp };
  return isTheTrueTradeBreadthObservation(observation) ? observation : null;
}

export function appendTheTrueTradeBreadthObservation(
  history: readonly TheTrueTradeBreadthObservation[],
  observation: TheTrueTradeBreadthObservation,
): TheTrueTradeBreadthObservation[] {
  if (!isTheTrueTradeBreadthObservation(observation)) return [...history];
  const next = history.filter((item) =>
    isTheTrueTradeBreadthObservation(item) && item.timestamp !== observation.timestamp
  );
  next.push(observation);
  next.sort((a, b) => a.timestamp - b.timestamp);
  return next.slice(-THE_TRUETRADE_BREADTH_HISTORY_LIMIT);
}

export function parseTheTrueTradeBreadthHistory(raw: string | null): TheTrueTradeBreadthObservation[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.reduce<TheTrueTradeBreadthObservation[]>((history, item) => {
      if (isTheTrueTradeBreadthObservation(item)) {
        return appendTheTrueTradeBreadthObservation(history, item);
      }
      return history;
    }, []);
  } catch {
    return [];
  }
}

export function serializeTheTrueTradeBreadthHistory(
  history: readonly TheTrueTradeBreadthObservation[],
): string {
  return JSON.stringify(history.filter(isTheTrueTradeBreadthObservation)
    .slice(-THE_TRUETRADE_BREADTH_HISTORY_LIMIT));
}

export type TheTrueTradeBreadthComparison = {
  elapsedMs: number;
  freshMarketsDelta: number;
  buyPressureDeltaPct: number | null;
  sellPressureDeltaPct: number | null;
  balancedDeltaPct: number | null;
  medianSpreadDeltaBps: number | null;
  medianAbsImbalanceDeltaPct: number | null;
  medianMicropriceEdgeDeltaBps: number | null;
};

function difference(current: number | null, previous: number | null): number | null {
  return current === null || previous === null ? null : current - previous;
}

/** Descriptive difference between two chronological breadth scans; never a signal. */
export function compareTheTrueTradeBreadthObservations(
  current: TheTrueTradeBreadthObservation,
  previous: TheTrueTradeBreadthObservation,
): TheTrueTradeBreadthComparison | null {
  if (!isTheTrueTradeBreadthObservation(current) ||
      !isTheTrueTradeBreadthObservation(previous) ||
      current.timestamp <= previous.timestamp) return null;
  return {
    elapsedMs: current.timestamp - previous.timestamp,
    freshMarketsDelta: current.freshMarkets - previous.freshMarkets,
    buyPressureDeltaPct: difference(current.buyPressurePct, previous.buyPressurePct),
    sellPressureDeltaPct: difference(current.sellPressurePct, previous.sellPressurePct),
    balancedDeltaPct: difference(current.balancedPct, previous.balancedPct),
    medianSpreadDeltaBps: difference(current.medianSpreadBps, previous.medianSpreadBps),
    medianAbsImbalanceDeltaPct: difference(current.medianAbsImbalancePct, previous.medianAbsImbalancePct),
    medianMicropriceEdgeDeltaBps: difference(current.medianMicropriceEdgeBps, previous.medianMicropriceEdgeBps),
  };
}
