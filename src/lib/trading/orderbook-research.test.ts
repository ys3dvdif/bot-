import { describe, expect, it } from "vitest";
import {
  appendOrderBookObservation, evaluateOrderBookForwardOutcomes, evaluateOrderBookNonOverlappingForwardOutcomes, evaluateOrderBookTemporalHoldoutForwardOutcomes, getOrderBookEvidenceLevel,
  parseOrderBookHistory, serializeOrderBookHistory, summarizeOrderBookRequestHealth, summarizeOrderBookSamplingCoverage, summarizeOrderBookSnapshotQuality,
  type OrderBookObservation,
} from "./orderbook-research";

const observation = (timestamp: number, midPrice: number, pressure: OrderBookObservation["pressure"] = "buy_pressure", tickerId = "BTCUSDT-PERP"): OrderBookObservation => ({
  tickerId, timestamp, midPrice, pressure, imbalance:0.2,
  micropriceEdgeBps:0.5, spreadBps:2,
});

describe("TheTrueTrade order-book research memory", () => {
  it("labels small samples conservatively without implying statistical significance", () => {
    expect(getOrderBookEvidenceLevel(0)).toBe("early");
    expect(getOrderBookEvidenceLevel(19)).toBe("early");
    expect(getOrderBookEvidenceLevel(20)).toBe("developing");
    expect(getOrderBookEvidenceLevel(49)).toBe("developing");
    expect(getOrderBookEvidenceLevel(50)).toBe("larger_sample");
    expect(() => getOrderBookEvidenceLevel(-1)).toThrow();
  });
  it("deduplicates identical contract timestamps and preserves chronology", () => {
    const first = observation(20_000, 100);
    const result = appendOrderBookObservation([observation(30_000, 102)], first);
    expect(result.map((item) => item.timestamp)).toEqual([20_000,30_000]);
    expect(appendOrderBookObservation(result, first)).toHaveLength(2);
  });

  it("round-trips bounded valid observations and rejects malformed history", () => {
    const history = [observation(10_000,100),observation(20_000,101)];
    expect(parseOrderBookHistory(serializeOrderBookHistory(history))).toEqual(history);
    expect(parseOrderBookHistory(JSON.stringify([{...history[0],midPrice:0}]))).toEqual([]);
    expect(parseOrderBookHistory("{broken")).toEqual([]);
  });

  it("normalizes legacy local history by timestamp and contract without merging different markets", () => {
    const history = [
      observation(20_000, 102, "sell_pressure"),
      observation(10_000, 100, "buy_pressure"),
      observation(10_000, 999, "sell_pressure"),
      observation(10_000, 50, "balanced", "ETHUSDT-PERP"),
    ];
    const normalized = parseOrderBookHistory(JSON.stringify(history));
    expect(normalized.map((item) => [item.tickerId, item.timestamp, item.midPrice])).toEqual([
      ["BTCUSDT-PERP", 10_000, 100],
      ["ETHUSDT-PERP", 10_000, 50],
      ["BTCUSDT-PERP", 20_000, 102],
    ]);
    expect(parseOrderBookHistory(serializeOrderBookHistory(history))).toEqual(normalized);
  });

  it("measures later same-contract returns by pressure and horizon", () => {
    const history = [
      observation(0,100,"buy_pressure"),
      observation(10_000,101,"balanced"),
      observation(20_000,102,"sell_pressure"),
      observation(30_000,101,"buy_pressure"),
      observation(40_000,100,"balanced"),
      observation(50_000,99,"sell_pressure"),
      observation(60_000,98,"balanced"),
    ];
    const result = evaluateOrderBookForwardOutcomes(history,"BTCUSDT-PERP",15_000);
    const buyOne = result.find((item) => item.horizon===1 && item.pressure==="buy_pressure")!;
    expect(buyOne.samples).toBe(2);
    expect(buyOne.averageForwardReturnPct).toBeCloseTo(0.00495,5);
    expect(buyOne.directionalHitRatePct).toBe(50);
  });

  it("deduplicates same-contract timestamps before counting forward snapshot outcomes", () => {
    const history = [
      observation(0, 100, "buy_pressure"),
      observation(0, 500, "sell_pressure"),
      observation(10_000, 101, "balanced"),
      observation(20_000, 102, "balanced"),
    ];
    const result = evaluateOrderBookForwardOutcomes(history, "BTCUSDT-PERP", 15_000);
    const buyOne = result.find((item) => item.horizon === 1 && item.pressure === "buy_pressure")!;
    expect(buyOne.samples).toBe(1);
    expect(buyOne.averageForwardReturnPct).toBeCloseTo(1, 10);
    expect(result.find((item) => item.horizon === 1 && item.pressure === "sell_pressure")?.samples).toBe(0);
  });

  it("skips forward outcomes across collection gaps and isolates contracts", () => {
    const history = [
      observation(0,100,"buy_pressure"),
      observation(10_000,101),
      observation(100_000,102),
      observation(110_000,50,"buy_pressure","ETHUSDT-PERP"),
    ];
    const result = evaluateOrderBookForwardOutcomes(history,"BTCUSDT-PERP",20_000);
    expect(result.find((item)=>item.horizon===1&&item.pressure==="buy_pressure")?.samples).toBe(1);
    expect(evaluateOrderBookForwardOutcomes(history,"ETHUSDT-PERP",20_000).every((item)=>item.samples===0)).toBe(true);
  });

  it("reports connected and long-gap coverage without hiding missing collection periods", () => {
    const history = [
      observation(1_000, 100, "buy_pressure"),
      observation(6_000, 101, "sell_pressure"),
      observation(50_000, 102, "balanced"),
      observation(55_000, 103, "buy_pressure", "ETHUSDT-PERP"),
    ];
    const coverage = summarizeOrderBookSamplingCoverage(history, "BTCUSDT-PERP", 10_000);
    expect(coverage.snapshots).toBe(3);
    expect(coverage.collectionDurationMs).toBe(49_000);
    expect(coverage.medianGapMs).toBe(24_500);
    expect(coverage.maxGapMs).toBe(44_000);
    expect(coverage.connectedTransitions).toBe(1);
    expect(coverage.longGapTransitions).toBe(1);
    expect(coverage.connectedTransitionPct).toBe(50);
    expect(coverage.pressureCounts).toEqual({buy_pressure:1,sell_pressure:1,balanced:1});
  });

  it("returns empty coverage safely and rejects invalid thresholds", () => {
    const coverage = summarizeOrderBookSamplingCoverage([], "BTCUSDT-PERP");
    expect(coverage.snapshots).toBe(0);
    expect(coverage.firstTimestamp).toBeNull();
    expect(coverage.connectedTransitionPct).toBeNull();
    expect(() => summarizeOrderBookSamplingCoverage([], "BTCUSDT-PERP", 0)).toThrow();
  });

  it("reports successful and failed order-book fetch attempts per contract", () => {
    const events = [
      { tickerId: "BTCUSDT-PERP", timestamp: 1_000, outcome: "success" as const, latencyMs: 100 },
      { tickerId: "BTCUSDT-PERP", timestamp: 2_000, outcome: "failure" as const, latencyMs: 2_500 },
      { tickerId: "ETHUSDT-PERP", timestamp: 3_000, outcome: "failure" as const, latencyMs: 9_999 },
      { tickerId: "BTCUSDT-PERP", timestamp: 4_000, outcome: "success" as const, latencyMs: 300 },
    ];
    expect(summarizeOrderBookRequestHealth(events, "BTCUSDT-PERP")).toEqual({
      tickerId: "BTCUSDT-PERP",
      requests: 3,
      succeeded: 2,
      failed: 1,
      failureRatePct: 1 / 3 * 100,
      medianLatencyMs: 300,
      p95LatencyMs: 2_500,
      maxLatencyMs: 2_500,
      slowRequests: 1,
      lastRequestTimestamp: 4_000,
      lastOutcome: "success",
    });
    expect(summarizeOrderBookRequestHealth([], "BTCUSDT-PERP")).toMatchObject({
      requests: 0, succeeded: 0, failed: 0, failureRatePct: null,
      medianLatencyMs: null, p95LatencyMs: null, maxLatencyMs: null, slowRequests: 0, lastOutcome: null,
    });
    expect(() => summarizeOrderBookRequestHealth(events, "bad")).toThrow();
    expect(() => summarizeOrderBookRequestHealth([
      { tickerId: "BTCUSDT-PERP", timestamp: -1, outcome: "success" as const, latencyMs: 10 },
    ], "BTCUSDT-PERP")).toThrow();
  });

  it("summarizes unique session snapshot quality by contract", () => {
    const events = [
      { tickerId: "BTCUSDT-PERP", timestamp: 1_000, quality: "usable" as const },
      { tickerId: "BTCUSDT-PERP", timestamp: 2_000, quality: "stale" as const },
      { tickerId: "BTCUSDT-PERP", timestamp: 2_000, quality: "invalid" as const },
      { tickerId: "BTCUSDT-PERP", timestamp: 3_000, quality: "insufficient_depth" as const },
      { tickerId: "ETHUSDT-PERP", timestamp: 4_000, quality: "invalid" as const },
    ];
    expect(summarizeOrderBookSnapshotQuality(events, "BTCUSDT-PERP")).toEqual({
      usable: 1, stale: 1, invalid: 0, insufficient_depth: 1, total: 3,
    });
    expect(summarizeOrderBookSnapshotQuality([], "BTCUSDT-PERP").total).toBe(0);
    expect(() => summarizeOrderBookSnapshotQuality(events, "invalid")).toThrow();
  });

  it("evaluates non-overlapping forward windows without reusing adjacent outcomes", () => {
    const history = [
      observation(0, 100, "buy_pressure"),
      observation(10_000, 101, "buy_pressure"),
      observation(20_000, 102, "buy_pressure"),
      observation(30_000, 103, "buy_pressure"),
      observation(40_000, 104, "buy_pressure"),
      observation(50_000, 105, "sell_pressure"),
      observation(60_000, 106, "buy_pressure"),
      observation(70_000, 107, "buy_pressure"),
    ];
    const overlapping = evaluateOrderBookForwardOutcomes(history, "BTCUSDT-PERP", 15_000);
    const independentWindows = evaluateOrderBookNonOverlappingForwardOutcomes(history, "BTCUSDT-PERP", 15_000);
    expect(overlapping.find((item) => item.horizon === 1 && item.pressure === "buy_pressure")?.samples).toBe(6);
    expect(independentWindows.find((item) => item.horizon === 1 && item.pressure === "buy_pressure")?.samples).toBe(4);
    expect(independentWindows.find((item) => item.horizon === 3 && item.pressure === "buy_pressure")?.samples).toBeLessThanOrEqual(2);
  });

  it("deduplicates timestamps and skips non-overlapping windows across long gaps", () => {
    const history = [
      observation(0, 100, "buy_pressure"),
      observation(10_000, 101, "buy_pressure"),
      observation(100_000, 102, "buy_pressure"),
      observation(110_000, 103, "buy_pressure"),
      observation(120_000, 104, "sell_pressure"),
    ];
    const metrics = evaluateOrderBookNonOverlappingForwardOutcomes(history, "BTCUSDT-PERP", 20_000);
    expect(metrics.find((item) => item.horizon === 1 && item.pressure === "buy_pressure")?.samples).toBe(2);
    expect(() => evaluateOrderBookNonOverlappingForwardOutcomes(history, "BTCUSDT-PERP", 0)).toThrow();
  });

  it("evaluates only the chronological holdout and never carries training snapshots into outcomes", () => {
    const history = Array.from({ length: 10 }, (_, index) =>
      observation(index * 10_000, 100 + index, index < 7 ? "sell_pressure" : "buy_pressure")
    );
    const result = evaluateOrderBookTemporalHoldoutForwardOutcomes(history, "BTCUSDT-PERP", 0.3, 15_000);
    expect(result.trainingSnapshots).toBe(7);
    expect(result.holdoutSnapshots).toBe(3);
    expect(result.holdoutStartTimestamp).toBe(70_000);
    expect(result.metrics.find((item) => item.horizon === 1 && item.pressure === "buy_pressure")?.samples).toBe(2);
    expect(result.metrics.find((item) => item.horizon === 1 && item.pressure === "sell_pressure")?.samples).toBe(0);
  });

  it("deduplicates holdout timestamps, isolates contracts, and validates temporal split settings", () => {
    const history = [
      observation(0, 100),
      observation(10_000, 101),
      observation(10_000, 999, "sell_pressure"),
      observation(20_000, 102, "buy_pressure", "ETHUSDT-PERP"),
    ];
    const result = evaluateOrderBookTemporalHoldoutForwardOutcomes(history, "BTCUSDT-PERP", 0.5);
    expect(result.trainingSnapshots).toBe(1);
    expect(result.holdoutSnapshots).toBe(1);
    expect(result.metrics.every((metric) => metric.samples === 0)).toBe(true);
    expect(() => evaluateOrderBookTemporalHoldoutForwardOutcomes(history, "BTCUSDT-PERP", 1)).toThrow();
    expect(() => evaluateOrderBookTemporalHoldoutForwardOutcomes(history, "BTCUSDT-PERP", 0, 0)).toThrow();
  });

});
