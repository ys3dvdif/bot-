import type { TheTrueTradeOrderBook } from "./thetruetrade";

export type OrderBookPressure = "buy_pressure" | "sell_pressure" | "balanced" | "insufficient_depth";
export type OrderBookQuality = "fresh" | "stale" | "invalid";

export type OrderBookIntelligence = {
  quality: OrderBookQuality;
  pressure: OrderBookPressure;
  ageMs: number;
  midPrice: number | null;
  spreadBps: number | null;
  depthLevels: number;
  bidNotional: number;
  askNotional: number;
  imbalance: number | null;
  microprice: number | null;
  micropriceEdgeBps: number | null;
  bidTop3ConcentrationPct: number | null;
  askTop3ConcentrationPct: number | null;
  explanation: string;
};

const MAX_AGE_MS = 30_000;
const FUTURE_TOLERANCE_MS = 2_000;
const MIN_LEVELS = 3;
const DEFAULT_DEPTH_LEVELS = 10;

function invalid(ageMs = 0, explanation = "Order-book snapshot is invalid"): OrderBookIntelligence {
  return {
    quality: "invalid", pressure: "insufficient_depth", ageMs, midPrice: null, spreadBps: null,
    depthLevels: 0, bidNotional: 0, askNotional: 0, imbalance: null, microprice: null,
    micropriceEdgeBps: null, bidTop3ConcentrationPct: null, askTop3ConcentrationPct: null, explanation,
  };
}

/**
 * Descriptive top-of-book/depth analytics for TheTrueTrade snapshots.
 * This is not a trade signal and must never override candle-based or risk gates.
 */
export function analyzeTheTrueTradeOrderBook(
  book: TheTrueTradeOrderBook,
  now = Date.now(),
  depthLevels = DEFAULT_DEPTH_LEVELS,
): OrderBookIntelligence {
  if (!book || !Number.isFinite(now) || !Number.isSafeInteger(book.timestamp) ||
      !Number.isInteger(depthLevels) || depthLevels < MIN_LEVELS || depthLevels > 50 ||
      !Array.isArray(book.bids) || !Array.isArray(book.asks)) {
    return invalid();
  }
  const ageMs = now - book.timestamp;
  if (ageMs < -FUTURE_TOLERANCE_MS) return invalid(ageMs, "Order-book timestamp is in the future");
  if (ageMs > MAX_AGE_MS) {
    return { ...invalid(ageMs, "Order-book snapshot is stale; pressure analysis is blocked"), quality: "stale" };
  }
  if (book.bids.length < MIN_LEVELS || book.asks.length < MIN_LEVELS) {
    return { ...invalid(ageMs, "At least three valid levels on each side are required"), quality: "fresh" };
  }

  const bids = book.bids.slice(0, depthLevels);
  const asks = book.asks.slice(0, depthLevels);
  const validLevels = (levels: typeof bids) => levels.every((level) =>
    Number.isFinite(level.price) && level.price > 0 && Number.isFinite(level.amount) && level.amount > 0,
  );
  if (!validLevels(bids) || !validLevels(asks)) return invalid(ageMs, "Order-book levels contain invalid prices or quantities");
  if (bids.some((level, index) => index > 0 && level.price > bids[index - 1]!.price) ||
      asks.some((level, index) => index > 0 && level.price < asks[index - 1]!.price)) {
    return invalid(ageMs, "Order-book levels are not sorted best-to-worst");
  }

  const bestBid = bids[0]!;
  const bestAsk = asks[0]!;
  if (bestBid.price >= bestAsk.price) return invalid(ageMs, "Order book is crossed or locked");
  const midPrice = (bestBid.price + bestAsk.price) / 2;
  const spreadBps = ((bestAsk.price - bestBid.price) / midPrice) * 10_000;
  const notional = (levels: typeof bids) => levels.reduce((sum, level) => sum + level.price * level.amount, 0);
  const bidNotional = notional(bids);
  const askNotional = notional(asks);
  const totalDepth = bidNotional + askNotional;
  if (!Number.isFinite(totalDepth) || totalDepth <= 0) return invalid(ageMs, "Order-book depth cannot be calculated");

  const imbalance = (bidNotional - askNotional) / totalDepth;
  const topQuantity = bestBid.amount + bestAsk.amount;
  const microprice = topQuantity > 0
    ? (bestAsk.price * bestBid.amount + bestBid.price * bestAsk.amount) / topQuantity
    : null;
  const micropriceEdgeBps = microprice == null ? null : ((microprice - midPrice) / midPrice) * 10_000;
  const bidTop3 = notional(bids.slice(0, 3));
  const askTop3 = notional(asks.slice(0, 3));
  const bidTop3ConcentrationPct = bidNotional > 0 ? (bidTop3 / bidNotional) * 100 : null;
  const askTop3ConcentrationPct = askNotional > 0 ? (askTop3 / askNotional) * 100 : null;

  let pressure: OrderBookPressure = "balanced";
  let explanation = "Bid and ask depth are relatively balanced; no directional pressure is inferred.";
  if (imbalance >= 0.15 && (micropriceEdgeBps ?? 0) >= 0.25) {
    pressure = "buy_pressure";
    explanation = "Bid-side notional depth and the top-level microprice both lean upward; this is order-book context, not a buy instruction.";
  } else if (imbalance <= -0.15 && (micropriceEdgeBps ?? 0) <= -0.25) {
    pressure = "sell_pressure";
    explanation = "Ask-side notional depth and the top-level microprice both lean downward; this is order-book context, not a sell instruction.";
  }

  return {
    quality: "fresh", pressure, ageMs, midPrice, spreadBps, depthLevels: Math.min(bids.length, asks.length),
    bidNotional, askNotional, imbalance, microprice, micropriceEdgeBps,
    bidTop3ConcentrationPct, askTop3ConcentrationPct, explanation,
  };
}
