import { detectMarketRegime, type MarketRegime } from "./regime";
import type { Candle, Trade } from "./types";

export type DiagnosticRegime = Exclude<MarketRegime["state"], "insufficient_data"> | "unclassified";
export type TradeGroupStats = {
  key: string;
  trades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netPnl: number;
  expectancy: number;
  averageHoldingMs: number;
};
export type TradeDiagnostics = {
  totalTrades: number;
  classifiedTrades: number;
  unclassifiedTrades: number;
  byRegime: TradeGroupStats[];
  byRegimeAndSide: TradeGroupStats[];
  bySide: TradeGroupStats[];
  byExitReason: TradeGroupStats[];
};

function summarize(key: string, trades: Trade[]): TradeGroupStats {
  const wins = trades.filter((trade) => trade.pnl > 0).length;
  const losses = trades.filter((trade) => trade.pnl < 0).length;
  const netPnl = trades.reduce((sum, trade) => sum + trade.pnl, 0);
  return {
    key,
    trades: trades.length,
    wins,
    losses,
    winRatePct: trades.length ? wins / trades.length * 100 : 0,
    netPnl,
    expectancy: trades.length ? netPnl / trades.length : 0,
    averageHoldingMs: trades.length
      ? trades.reduce((sum, trade) => sum + Math.max(0, trade.closedAt - trade.openedAt), 0) / trades.length
      : 0,
  };
}

function group(trades: Trade[], keyOf: (trade: Trade) => string): TradeGroupStats[] {
  const buckets = new Map<string, Trade[]>();
  for (const trade of trades) {
    const key = keyOf(trade);
    const bucket = buckets.get(key) ?? [];
    bucket.push(trade);
    buckets.set(key, bucket);
  }
  return [...buckets.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([key, items]) => summarize(key, items));
}

/**
 * Labels each closed trade with the regime visible at its entry timestamp.
 * The classifier receives only candles at or before entry, never later candles.
 * This is diagnostic attribution, not a predictive model or proof of edge.
 */
export function analyzeTradeOutcomes(trades: Trade[], candles: Candle[], lookback = 80): TradeDiagnostics {
  if (!Array.isArray(trades) || !Array.isArray(candles) ||
      !Number.isSafeInteger(lookback) || lookback < 32 || lookback > 500) {
    throw new TypeError("Trade diagnostics require arrays and a 32–500 candle lookback");
  }
  for (let i = 0; i < candles.length; i++) {
    const candle = candles[i]!;
    if (![candle.t, candle.o, candle.h, candle.l, candle.c, candle.v].every(Number.isFinite) ||
        candle.t < 0 || candle.o <= 0 || candle.h <= 0 || candle.l <= 0 || candle.c <= 0 || candle.v < 0 ||
        candle.h < Math.max(candle.o, candle.c, candle.l) || candle.l > Math.min(candle.o, candle.c, candle.h) ||
        (i > 0 && candle.t <= candles[i - 1]!.t)) {
      throw new RangeError("Diagnostic candles must be valid and strictly chronological");
    }
  }
  for (const trade of trades) {
    if (!trade || ![trade.pnl, trade.openedAt, trade.closedAt, trade.entry, trade.exit, trade.qty].every(Number.isFinite) ||
        trade.openedAt < 0 || trade.closedAt < trade.openedAt || trade.entry <= 0 || trade.exit <= 0 || trade.qty <= 0 ||
        (trade.side !== "long" && trade.side !== "short")) {
      throw new RangeError("Diagnostic trades contain invalid outcomes or timestamps");
    }
  }

  const labelled: { trade: Trade; regime: DiagnosticRegime }[] = [];
  let cursor = 0;
  for (const trade of [...trades].sort((a, b) => a.openedAt - b.openedAt)) {
    while (cursor < candles.length && candles[cursor]!.t <= trade.openedAt) cursor++;
    const history = candles.slice(Math.max(0, cursor - lookback), cursor);
    const regime = detectMarketRegime(history).state;
    labelled.push({ trade, regime: regime === "insufficient_data" ? "unclassified" : regime });
  }

  const classified = labelled.filter((item) => item.regime !== "unclassified");
  return {
    totalTrades: trades.length,
    classifiedTrades: classified.length,
    unclassifiedTrades: trades.length - classified.length,
    byRegime: group(labelled.map((item) => ({ ...item.trade, reason: item.regime })), (trade) => trade.reason),
    byRegimeAndSide: group(labelled.map((item) => ({ ...item.trade, reason: `${item.regime}|${item.trade.side}` })), (trade) => trade.reason),
    bySide: group(trades, (trade) => trade.side),
    byExitReason: group(trades, (trade) => trade.reason || "unspecified"),
  };
}


export type DiagnosticInsight = {
  key: string;
  regime: string;
  side: "long" | "short";
  sampleSize: number;
  expectancy: number;
  netPnl: number;
  kind: "caution" | "favorable";
  message: string;
};

/**
 * Turns regime/side segments into cautious review prompts.
 * Eight observations are a minimum screening threshold, not statistical proof.
 * Insights never change strategy parameters or authorize trading.
 */
export function buildDiagnosticInsights(
  rows: TradeGroupStats[],
  minimumTrades = 8,
): DiagnosticInsight[] {
  if (!Array.isArray(rows) || !Number.isSafeInteger(minimumTrades) || minimumTrades < 5 || minimumTrades > 100) {
    throw new RangeError("Diagnostic insight minimum sample must be an integer from 5 to 100");
  }
  const insights: DiagnosticInsight[] = [];
  for (const row of rows) {
    if (!row || !Number.isSafeInteger(row.trades) || row.trades < 0 ||
        ![row.expectancy, row.netPnl].every(Number.isFinite)) {
      throw new TypeError("Diagnostic insight rows contain invalid metrics");
    }
    if (row.trades < minimumTrades) continue;
    const [regime, side, extra] = row.key.split("|");
    if (!regime || regime === "unclassified" || (side !== "long" && side !== "short") || extra !== undefined) continue;
    if (row.expectancy < 0 && row.netPnl < 0) {
      insights.push({
        key: row.key, regime, side, sampleSize: row.trades,
        expectancy: row.expectancy, netPnl: row.netPnl, kind: "caution",
        message: `Review ${side} entries during ${regime.replaceAll("_", " ")}: this segment has negative net P&L and expectancy. Test a stricter entry filter in walk-forward evaluation before considering any change.`,
      });
    } else if (row.expectancy > 0 && row.netPnl > 0) {
      insights.push({
        key: row.key, regime, side, sampleSize: row.trades,
        expectancy: row.expectancy, netPnl: row.netPnl, kind: "favorable",
        message: `Potentially favorable ${side} segment during ${regime.replaceAll("_", " ")}. Check whether the result persists across unseen periods before relying on it.`,
      });
    }
  }
  return insights.sort((a, b) =>
    (a.kind === b.kind ? 0 : a.kind === "caution" ? -1 : 1) ||
    a.expectancy - b.expectancy || a.key.localeCompare(b.key),
  );
}
