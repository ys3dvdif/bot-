import { describe, expect, it } from "vitest";
import { analyzeTheTrueTradeOrderBook } from "./orderbook-intelligence";
import type { TheTrueTradeOrderBook } from "./thetruetrade";

const book = (overrides: Partial<TheTrueTradeOrderBook> = {}): TheTrueTradeOrderBook => ({
  tickerId: "BTCUSDT-PERP",
  timestamp: 100_000,
  bids: [{price:99,amount:8},{price:98,amount:7},{price:97,amount:6},{price:96,amount:5}],
  asks: [{price:101,amount:2},{price:102,amount:2},{price:103,amount:2},{price:104,amount:2}],
  spread: 2,
  spreadPct: (2/101)*100,
  ...overrides,
});

describe("TheTrueTrade order-book intelligence", () => {
  it("detects aligned bid pressure from depth and microprice", () => {
    const result = analyzeTheTrueTradeOrderBook(book(), 101_000);
    expect(result.quality).toBe("fresh");
    expect(result.pressure).toBe("buy_pressure");
    expect(result.imbalance).toBeGreaterThan(0.15);
    expect(result.micropriceEdgeBps).toBeGreaterThan(0);
    expect(result.depthLevels).toBe(4);
  });

  it("detects ask pressure when both depth and microprice lean down", () => {
    const result = analyzeTheTrueTradeOrderBook(book({
      bids:[{price:99,amount:1},{price:98,amount:1},{price:97,amount:1}],
      asks:[{price:101,amount:10},{price:102,amount:9},{price:103,amount:8}],
    }), 101_000);
    expect(result.pressure).toBe("sell_pressure");
  });

  it("does not infer pressure when the snapshot is stale or from the future", () => {
    expect(analyzeTheTrueTradeOrderBook(book(), 131_000).quality).toBe("stale");
    expect(analyzeTheTrueTradeOrderBook(book(), 90_000).quality).toBe("invalid");
  });

  it("fails closed on crossed, unsorted, malformed or shallow books", () => {
    expect(analyzeTheTrueTradeOrderBook(book({asks:[{price:99,amount:1},{price:102,amount:1},{price:103,amount:1}]}),101_000).quality).toBe("invalid");
    expect(analyzeTheTrueTradeOrderBook(book({bids:[{price:98,amount:1},{price:99,amount:1},{price:97,amount:1}]}),101_000).quality).toBe("invalid");
    expect(analyzeTheTrueTradeOrderBook(book({asks:[{price:101,amount:1},{price:102,amount:1}]}),101_000).pressure).toBe("insufficient_depth");
    expect(analyzeTheTrueTradeOrderBook(book({bids:[{price:99,amount:Number.NaN},{price:98,amount:1},{price:97,amount:1}]}),101_000).quality).toBe("invalid");
  });

  it("rejects invalid depth configuration", () => {
    expect(analyzeTheTrueTradeOrderBook(book(),101_000,2).quality).toBe("invalid");
    expect(analyzeTheTrueTradeOrderBook(book(),101_000,51).quality).toBe("invalid");
  });
});
