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
    bySide: group(trades, (trade) => trade.side),
    byExitReason: group(trades, (trade) => trade.reason || "unspecified"),
  };
}
