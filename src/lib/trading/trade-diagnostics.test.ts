import { describe, expect, it } from "vitest";
import { analyzeTradeOutcomes, buildDiagnosticInsights } from "./trade-diagnostics";
import type { Candle, Trade } from "./types";

function risingCandles(count = 100): Candle[] {
  return Array.from({ length: count }, (_, i) => ({
    t: i * 3_600_000, o: 100 + i, h: 101.2 + i, l: 99.8 + i, c: 101 + i, v: 1000,
  }));
}
function trade(id: string, openedAt: number, pnl: number, reason = "Stop-loss"): Trade {
  return { id, symbol: "BTC/USDT", side: pnl > 0 ? "long" : "short", qty: 1, entry: 100, exit: pnl > 0 ? 102 : 98, pnl, fees: 0, openedAt, closedAt: openedAt + 3_600_000, reason };
}

describe("trade outcome diagnostics", () => {
  it("groups closed trades by causal entry regime, side and exit reason", () => {
    const candles = risingCandles();
    const trades = [
      trade("a", 70 * 3_600_000, 2, "Take-profit"),
      trade("b", 72 * 3_600_000, -1, "Stop-loss"),
      trade("c", 74 * 3_600_000, 3, "Take-profit"),
    ];
    const result = analyzeTradeOutcomes(trades, candles);
    expect(result.totalTrades).toBe(3);
    expect(result.classifiedTrades).toBe(3);
    expect(result.unclassifiedTrades).toBe(0);
    expect(result.byRegime).toEqual([expect.objectContaining({ key: "trend_up", trades: 3, wins: 2, losses: 1, netPnl: 4, expectancy: 4 / 3 })]);
    expect(result.bySide).toHaveLength(2);
    expect(result.byRegimeAndSide).toHaveLength(2);
    expect(result.byExitReason.map((item) => item.key)).toEqual(["Stop-loss", "Take-profit"]);
  });

  it("never uses candles after a trade's entry timestamp", () => {
    const candles = risingCandles(100);
    const tradeAt = 70 * 3_600_000;
    const before = analyzeTradeOutcomes([trade("a", tradeAt, 1)], candles);
    const futureOnly = [...candles, ...Array.from({ length: 20 }, (_, i) => ({
      t: (100 + i) * 3_600_000, o: 200, h: 230, l: 170, c: 200 + (i % 2 ? 1 : -1), v: 1000,
    }))];
    const after = analyzeTradeOutcomes([trade("a", tradeAt, 1)], futureOnly);
    expect(after.byRegime).toEqual(before.byRegime);
  });

  it("marks early trades unclassified rather than guessing a regime", () => {
    const result = analyzeTradeOutcomes([trade("early", 5 * 3_600_000, -1)], risingCandles());
    expect(result.classifiedTrades).toBe(0);
    expect(result.unclassifiedTrades).toBe(1);
    expect(result.byRegime[0]!.key).toBe("unclassified");
  });

  it("rejects malformed trade and candle inputs", () => {
    expect(() => analyzeTradeOutcomes([{ ...trade("bad", 10, 1), pnl: Number.NaN }], risingCandles())).toThrow("invalid outcomes");
    const broken = risingCandles();
    broken[10] = { ...broken[10]!, c: -1 };
    expect(() => analyzeTradeOutcomes([trade("a", 70 * 3_600_000, 1)], broken)).toThrow("strictly chronological");
  });
});


describe("evidence-gated diagnostic insights", () => {
  it("surfaces negative and positive regime-direction segments only after the sample floor", () => {
    const rows = [
      { key: "trend_up|short", trades: 8, wins: 1, losses: 7, winRatePct: 12.5, netPnl: -12, expectancy: -1.5, averageHoldingMs: 1000 },
      { key: "trend_up|long", trades: 8, wins: 7, losses: 1, winRatePct: 87.5, netPnl: 16, expectancy: 2, averageHoldingMs: 1000 },
      { key: "range|long", trades: 7, wins: 0, losses: 7, winRatePct: 0, netPnl: -7, expectancy: -1, averageHoldingMs: 1000 },
    ];
    const insights = buildDiagnosticInsights(rows);
    expect(insights).toHaveLength(2);
    expect(insights[0]).toMatchObject({ key: "trend_up|short", kind: "caution", sampleSize: 8 });
    expect(insights[1]).toMatchObject({ key: "trend_up|long", kind: "favorable" });
  });

  it("rejects invalid sample thresholds and malformed metrics", () => {
    expect(() => buildDiagnosticInsights([], 4)).toThrow(/minimum sample/);
    expect(() => buildDiagnosticInsights([{ key: "trend_up|long", trades: 8, wins: 0, losses: 8, winRatePct: 0, netPnl: Number.NaN, expectancy: -1, averageHoldingMs: 1 }])).toThrow(/invalid metrics/);
  });

  it("ignores unclassified or malformed segment labels", () => {
    const rows = [{ key: "unclassified|long", trades: 20, wins: 0, losses: 20, winRatePct: 0, netPnl: -20, expectancy: -1, averageHoldingMs: 1 }];
    expect(buildDiagnosticInsights(rows)).toEqual([]);\n    expect(buildDiagnosticInsights([{ ...rows[0]!, key: "trend_up|sideways" }])).toEqual([]);
  });
});
