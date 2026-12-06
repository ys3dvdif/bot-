import type { OrderBookIntelligence } from "./orderbook-intelligence";

export const ORDER_BOOK_HISTORY_KEY = "yaqoobi-ttt-orderbook-history";
export const MAX_ORDER_BOOK_OBSERVATIONS = 5_000;
export const ORDER_BOOK_FORWARD_HORIZONS = [1, 3, 6] as const;

export type OrderBookObservation = {
  tickerId: string;
  timestamp: number;
  midPrice: number;
  pressure: "buy_pressure" | "sell_pressure" | "balanced";
  imbalance: number;
  micropriceEdgeBps: number;
  spreadBps: number;
};

export type OrderBookEvidenceLevel = "early" | "developing" | "larger_sample";

export function getOrderBookEvidenceLevel(samples: number): OrderBookEvidenceLevel {
  if (!Number.isSafeInteger(samples) || samples < 0) throw new RangeError("Sample count must be a non-negative safe integer");
  return samples >= 50 ? "larger_sample" : samples >= 20 ? "developing" : "early";
}

export type OrderBookForwardMetric = {
  horizon: number;
  pressure: OrderBookObservation["pressure"];
  samples: number;
  evidenceLevel: OrderBookEvidenceLevel;
  averageForwardReturnPct: number | null;
  medianForwardReturnPct: number | null;
  directionalHitRatePct: number | null;
};

export type OrderBookSamplingCoverage = {
  tickerId: string;
  snapshots: number;
  firstTimestamp: number | null;
  lastTimestamp: number | null;
  collectionDurationMs: number;
  medianGapMs: number | null;
  maxGapMs: number | null;
  connectedTransitions: number;
  longGapTransitions: number;
  connectedTransitionPct: number | null;
  pressureCounts: Record<OrderBookObservation["pressure"], number>;
};

export type OrderBookRequestEvent = {
  tickerId: string;
  timestamp: number;
  outcome: "success" | "failure";
  latencyMs: number;
};

export type OrderBookRequestHealth = {
  tickerId: string;
  requests: number;
  succeeded: number;
  failed: number;
  failureRatePct: number | null;
  medianLatencyMs: number | null;
  p95LatencyMs: number | null;
  maxLatencyMs: number | null;
  slowRequests: number;
  lastRequestTimestamp: number | null;
  lastOutcome: OrderBookRequestEvent["outcome"] | null;
};

/** Summarizes actual client fetch attempts, including failed query attempts and retries. */
export function summarizeOrderBookRequestHealth(
  events: readonly OrderBookRequestEvent[],
  tickerId: string,
): OrderBookRequestHealth {
  if (!Array.isArray(events) || !/^[A-Z0-9]+-PERP$/.test(tickerId)) {
    throw new TypeError("Invalid order-book request health input");
  }
  const selected = events.filter((event) => {
    if (!event || typeof event !== "object" ||
        typeof event.tickerId !== "string" ||
        !Number.isSafeInteger(event.timestamp) || event.timestamp < 0 ||
        (event.outcome !== "success" && event.outcome !== "failure") ||
        !Number.isFinite(event.latencyMs) || event.latencyMs < 0) {
      throw new TypeError("Invalid order-book request event");
    }
    return event.tickerId === tickerId;
  }).slice().sort((a, b) => a.timestamp - b.timestamp);
  const succeeded = selected.filter((event) => event.outcome === "success").length;
  const failed = selected.length - succeeded;
  const latencies = selected.map((event) => event.latencyMs).sort((a, b) => a - b);
  const percentile = (ratio: number) => latencies.length
    ? latencies[Math.max(0, Math.ceil(latencies.length * ratio) - 1)]!
    : null;
  const last = selected[selected.length - 1] ?? null;
  return {
    tickerId,
    requests: selected.length,
    succeeded,
    failed,
    failureRatePct: selected.length ? failed / selected.length * 100 : null,
    medianLatencyMs: latencies.length ? latencies.length % 2
      ? latencies[(latencies.length - 1) / 2]!
      : (latencies[latencies.length / 2 - 1]! + latencies[latencies.length / 2]!) / 2 : null,
    p95LatencyMs: percentile(0.95),
    maxLatencyMs: latencies.length ? latencies[latencies.length - 1]! : null,
    slowRequests: latencies.filter((latency) => latency >= 2_000).length,
    lastRequestTimestamp: last?.timestamp ?? null,
    lastOutcome: last?.outcome ?? null,
  };
}

export type OrderBookSnapshotQuality = "usable" | "stale" | "invalid" | "insufficient_depth";
export type OrderBookQualityEvent = {
  tickerId: string;
  timestamp: number;
  quality: OrderBookSnapshotQuality;
};
export type OrderBookQualityCounts = Record<OrderBookSnapshotQuality, number> & { total: number };

export function summarizeOrderBookSnapshotQuality(
  events: readonly OrderBookQualityEvent[],
  tickerId: string,
): OrderBookQualityCounts {
  if (!Array.isArray(events) || !/^[A-Z0-9]+-PERP$/.test(tickerId)) {
    throw new TypeError("Invalid order-book snapshot quality input");
  }
  const seen = new Set<number>();
  const counts: OrderBookQualityCounts = {
    usable: 0, stale: 0, invalid: 0, insufficient_depth: 0, total: 0,
  };
  for (const event of events) {
    if (!event || typeof event !== "object" ||
        typeof event.tickerId !== "string" ||
        !Number.isSafeInteger(event.timestamp) || event.timestamp < 0 ||
        !["usable", "stale", "invalid", "insufficient_depth"].includes(event.quality)) {
      throw new TypeError("Invalid order-book snapshot quality event");
    }
    if (event.tickerId !== tickerId || seen.has(event.timestamp)) continue;
    seen.add(event.timestamp);
    counts[event.quality] += 1;
    counts.total += 1;
  }
  return counts;
}

function validObservation(value: unknown): value is OrderBookObservation {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<OrderBookObservation>;
  return typeof item.tickerId === "string" && /^[A-Z0-9]+-PERP$/.test(item.tickerId) &&
    Number.isSafeInteger(item.timestamp) && (item.timestamp ?? -1) >= 0 &&
    Number.isFinite(item.midPrice) && (item.midPrice ?? 0) > 0 &&
    ["buy_pressure", "sell_pressure", "balanced"].includes(item.pressure ?? "") &&
    Number.isFinite(item.imbalance) && Math.abs(item.imbalance ?? 2) <= 1 &&
    Number.isFinite(item.micropriceEdgeBps) && Number.isFinite(item.spreadBps) && (item.spreadBps ?? -1) >= 0;
}

function normalizeOrderBookObservations(history: readonly OrderBookObservation[]): OrderBookObservation[] {
  const seen = new Set<string>();
  return history
    .slice()
    .sort((a, b) => a.timestamp - b.timestamp || a.tickerId.localeCompare(b.tickerId))
    .filter((item) => {
      const key = `${item.tickerId}:${item.timestamp}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(-MAX_ORDER_BOOK_OBSERVATIONS);
}

export function createOrderBookObservation(
  tickerId: string,
  intelligence: OrderBookIntelligence,
  timestamp: number,
): OrderBookObservation | null {
  if (!/^[A-Z0-9]+-PERP$/.test(tickerId) || intelligence.quality !== "fresh" ||
      intelligence.pressure === "insufficient_depth" || !Number.isSafeInteger(timestamp) ||
      intelligence.midPrice == null || intelligence.imbalance == null ||
      intelligence.micropriceEdgeBps == null || intelligence.spreadBps == null) return null;
  const observation: OrderBookObservation = {
    tickerId, timestamp, midPrice: intelligence.midPrice, pressure: intelligence.pressure,
    imbalance: intelligence.imbalance, micropriceEdgeBps: intelligence.micropriceEdgeBps,
    spreadBps: intelligence.spreadBps,
  };
  return validObservation(observation) ? observation : null;
}

export function appendOrderBookObservation(
  history: readonly OrderBookObservation[],
  next: OrderBookObservation,
): OrderBookObservation[] {
  if (!Array.isArray(history) || !history.every(validObservation) || !validObservation(next)) {
    throw new TypeError("Invalid TheTrueTrade order-book research history");
  }
  return normalizeOrderBookObservations([...history, next]);
}

export function parseOrderBookHistory(raw: string | null): OrderBookObservation[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length > MAX_ORDER_BOOK_OBSERVATIONS || !parsed.every(validObservation)) return [];
    return normalizeOrderBookObservations(parsed);
  } catch {
    return [];
  }
}

export function serializeOrderBookHistory(history: readonly OrderBookObservation[]): string {
  if (!Array.isArray(history) || history.length > MAX_ORDER_BOOK_OBSERVATIONS || !history.every(validObservation)) {
    throw new TypeError("Invalid TheTrueTrade order-book research history");
  }
  return JSON.stringify(normalizeOrderBookObservations(history));
}

/**
 * Measures the actual observation coverage for one contract.
 * Long gaps are reported separately instead of being mistaken for continuous sampling.
 */
export function summarizeOrderBookSamplingCoverage(
  history: readonly OrderBookObservation[],
  tickerId: string,
  maxGapPerStepMs = 30_000,
): OrderBookSamplingCoverage {
  if (!Array.isArray(history) || !history.every(validObservation) ||
      !/^[A-Z0-9]+-PERP$/.test(tickerId) ||
      !Number.isFinite(maxGapPerStepMs) || maxGapPerStepMs <= 0) {
    throw new TypeError("Invalid order-book sampling coverage input");
  }
  const observations = history
    .filter((item) => item.tickerId === tickerId)
    .slice()
    .sort((a, b) => a.timestamp - b.timestamp)
    .filter((item, index, items) => index === 0 || item.timestamp !== items[index - 1]!.timestamp);
  const pressureCounts = { buy_pressure: 0, sell_pressure: 0, balanced: 0 };
  for (const item of observations) pressureCounts[item.pressure] += 1;

  const gaps = observations.slice(1).map((item, index) => item.timestamp - observations[index]!.timestamp);
  const connectedTransitions = gaps.filter((gap) => gap <= maxGapPerStepMs).length;
  const longGapTransitions = gaps.length - connectedTransitions;
  const sortedGaps = [...gaps].sort((a, b) => a - b);
  const medianGapMs = sortedGaps.length === 0 ? null : sortedGaps.length % 2
    ? sortedGaps[(sortedGaps.length - 1) / 2]!
    : (sortedGaps[sortedGaps.length / 2 - 1]! + sortedGaps[sortedGaps.length / 2]!) / 2;

  return {
    tickerId,
    snapshots: observations.length,
    firstTimestamp: observations[0]?.timestamp ?? null,
    lastTimestamp: observations[observations.length - 1]?.timestamp ?? null,
    collectionDurationMs: observations.length > 1
      ? observations[observations.length - 1]!.timestamp - observations[0]!.timestamp
      : 0,
    medianGapMs,
    maxGapMs: gaps.length ? Math.max(...gaps) : null,
    connectedTransitions,
    longGapTransitions,
    connectedTransitionPct: gaps.length ? connectedTransitions / gaps.length * 100 : null,
    pressureCounts,
  };
}

/**
 * Retrospective descriptive study: each pressure snapshot is compared with
 * later same-contract observations. Outcomes with long collection gaps are skipped.
 * Overlapping horizons are correlated; these metrics are not statistical proof.
 */
export function evaluateOrderBookForwardOutcomes(
  history: readonly OrderBookObservation[],
  tickerId: string,
  maxGapPerStepMs = 30_000,
): OrderBookForwardMetric[] {
  if (!Array.isArray(history) || !history.every(validObservation) ||
      !/^[A-Z0-9]+-PERP$/.test(tickerId) ||
      !Number.isFinite(maxGapPerStepMs) || maxGapPerStepMs <= 0) {
    throw new TypeError("Invalid order-book outcome evaluation input");
  }
  // Collapse duplicate timestamps before calculating snapshot horizons. Without this,
  // duplicate records could be counted as separate future snapshots and distort returns.
  const observations = history
    .filter((item) => item.tickerId === tickerId)
    .slice()
    .sort((a, b) => a.timestamp - b.timestamp)
    .filter((item, index, items) => index === 0 || item.timestamp !== items[index - 1]!.timestamp);
  return ORDER_BOOK_FORWARD_HORIZONS.flatMap((horizon) =>
    (["buy_pressure", "sell_pressure", "balanced"] as const).map((pressure) => {
      const returns: number[] = [];
      for (let index = 0; index + horizon < observations.length; index++) {
        const current = observations[index]!;
        if (current.pressure !== pressure) continue;
        const future = observations[index + horizon]!;
        let continuous = true;
        for (let step = index + 1; step <= index + horizon; step++) {
          if (observations[step]!.timestamp - observations[step - 1]!.timestamp > maxGapPerStepMs) {
            continuous = false;
            break;
          }
        }
        if (!continuous) continue;
        returns.push(((future.midPrice - current.midPrice) / current.midPrice) * 100);
      }
      const sorted = [...returns].sort((a, b) => a - b);
      const median = sorted.length === 0 ? null : sorted.length % 2
        ? sorted[(sorted.length - 1) / 2]!
        : (sorted[sorted.length / 2 - 1]! + sorted[sorted.length / 2]!) / 2;
      const directionalHitRatePct = returns.length === 0 || pressure === "balanced" ? null
        : (returns.filter((value) => pressure === "buy_pressure" ? value > 0 : value < 0).length / returns.length) * 100;
      return {
        horizon, pressure, samples: returns.length, evidenceLevel: getOrderBookEvidenceLevel(returns.length),
        averageForwardReturnPct: returns.length ? returns.reduce((sum, value) => sum + value, 0) / returns.length : null,
        medianForwardReturnPct: median,
        directionalHitRatePct,
      };
    }),
  );
}


export type OrderBookTemporalHoldout = {
  tickerId: string;
  holdoutRatio: number;
  trainingSnapshots: number;
  holdoutSnapshots: number;
  holdoutStartTimestamp: number | null;
  metrics: OrderBookForwardMetric[];
};

/**
 * Evaluates forward outcomes only in the chronologically latest holdout slice.
 * The split is made before outcome calculation, so no outcome can cross from
 * the training period into the holdout period. This is descriptive validation,
 * not a strategy backtest or a guarantee of independence/profitability.
 */
export function evaluateOrderBookTemporalHoldoutForwardOutcomes(
  history: readonly OrderBookObservation[],
  tickerId: string,
  holdoutRatio = 0.3,
  maxGapPerStepMs = 30_000,
): OrderBookTemporalHoldout {
  if (!Array.isArray(history) || !history.every(validObservation) ||
      !/^[A-Z0-9]+-PERP$/.test(tickerId) ||
      !Number.isFinite(holdoutRatio) || holdoutRatio <= 0 || holdoutRatio >= 1 ||
      !Number.isFinite(maxGapPerStepMs) || maxGapPerStepMs <= 0) {
    throw new TypeError("Invalid order-book temporal holdout input");
  }
  const observations = history
    .filter((item) => item.tickerId === tickerId)
    .slice()
    .sort((a, b) => a.timestamp - b.timestamp)
    .filter((item, index, items) => index === 0 || item.timestamp !== items[index - 1]!.timestamp);
  if (observations.length < 2) {
    return {
      tickerId, holdoutRatio, trainingSnapshots: 0,
      holdoutSnapshots: observations.length, holdoutStartTimestamp: null, metrics: [],
    };
  }
  const splitIndex = Math.min(
    observations.length - 1,
    Math.max(1, Math.floor(observations.length * (1 - holdoutRatio))),
  );
  const holdout = observations.slice(splitIndex);
  return {
    tickerId,
    holdoutRatio,
    trainingSnapshots: splitIndex,
    holdoutSnapshots: holdout.length,
    holdoutStartTimestamp: holdout[0]!.timestamp,
    metrics: evaluateOrderBookForwardOutcomes(holdout, tickerId, maxGapPerStepMs),
  };
}


/**
 * Sensitivity check using greedily selected, non-overlapping forward windows
 * within each pressure/horizon group. This reduces repeated reuse of the same
 * future snapshots, but groups can still overlap with one another and are not
 * independent statistical samples.
 */
export function evaluateOrderBookNonOverlappingForwardOutcomes(
  history: readonly OrderBookObservation[],
  tickerId: string,
  maxGapPerStepMs = 30_000,
): OrderBookForwardMetric[] {
  if (!Array.isArray(history) || !history.every(validObservation) ||
      !/^[A-Z0-9]+-PERP$/.test(tickerId) ||
      !Number.isFinite(maxGapPerStepMs) || maxGapPerStepMs <= 0) {
    throw new TypeError("Invalid non-overlapping order-book outcome evaluation input");
  }
  const observations = history
    .filter((item) => item.tickerId === tickerId)
    .slice()
    .sort((a, b) => a.timestamp - b.timestamp)
    .filter((item, index, items) => index === 0 || item.timestamp !== items[index - 1]!.timestamp);

  return ORDER_BOOK_FORWARD_HORIZONS.flatMap((horizon) =>
    (["buy_pressure", "sell_pressure", "balanced"] as const).map((pressure) => {
      const returns: number[] = [];
      let nextEligibleIndex = 0;
      for (let index = 0; index + horizon < observations.length; index++) {
        if (index < nextEligibleIndex) continue;
        const current = observations[index]!;
        if (current.pressure !== pressure) continue;
        const future = observations[index + horizon]!;
        let continuous = true;
        for (let step = index + 1; step <= index + horizon; step++) {
          if (observations[step]!.timestamp - observations[step - 1]!.timestamp > maxGapPerStepMs) {
            continuous = false;
            break;
          }
        }
        if (!continuous) continue;
        returns.push(((future.midPrice - current.midPrice) / current.midPrice) * 100);
        nextEligibleIndex = index + horizon + 1;
      }
      const sorted = [...returns].sort((a, b) => a - b);
      const median = sorted.length === 0 ? null : sorted.length % 2
        ? sorted[(sorted.length - 1) / 2]!
        : (sorted[sorted.length / 2 - 1]! + sorted[sorted.length / 2]!) / 2;
      const directionalHitRatePct = returns.length === 0 || pressure === "balanced" ? null
        : (returns.filter((value) => pressure === "buy_pressure" ? value > 0 : value < 0).length / returns.length) * 100;
      return {
        horizon, pressure, samples: returns.length, evidenceLevel: getOrderBookEvidenceLevel(returns.length),
        averageForwardReturnPct: returns.length ? returns.reduce((sum, value) => sum + value, 0) / returns.length : null,
        medianForwardReturnPct: median,
        directionalHitRatePct,
      };
    }),
  );
}
