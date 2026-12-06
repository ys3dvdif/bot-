import { describe, expect, it } from "vitest";
import {
  appendOrderBookObservation, evaluateOrderBookForwardOutcomes, getOrderBookEvidenceLevel, parseOrderBookHistory,
  serializeOrderBookHistory, type OrderBookObservation,
} from "./orderbook-research";

const observation = (timestamp: number, midPrice: number, pressure: OrderBookObservation["pressure"] = "buy_pressure"): OrderBookObservation => ({
  tickerId:"BTCUSDT-PERP", timestamp, midPrice, pressure, imbalance:0.2,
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

  it("skips forward outcomes across collection gaps and isolates contracts", () => {
    const history = [
      observation(0,100,"buy_pressure"),
      observation(10_000,101),
      observation(100_000,102),
      {...observation(110_000,50),tickerId:"ETHUSDT-PERP"},
    ];
    const result = evaluateOrderBookForwardOutcomes(history,"BTCUSDT-PERP",20_000);
    expect(result.find((item)=>item.horizon===1&&item.pressure==="buy_pressure")?.samples).toBe(1);
    expect(evaluateOrderBookForwardOutcomes(history,"ETHUSDT-PERP",20_000).every((item)=>item.samples===0)).toBe(true);
  });
});
