import { analyzeTheTrueTradeOrderBook } from "./orderbook-intelligence";
import { fetchTheTrueTradeOrderBook, type TheTrueTradeOrderBook } from "./thetruetrade";

export type TheTrueTradeResearchRow = {
  tickerId: string;
  ok: boolean;
  observedAt: number | null;
  quality: "fresh" | "stale" | "invalid" | "unavailable";
  pressure: "buy_pressure" | "sell_pressure" | "balanced" | "insufficient_depth";
  ageMs: number | null;
  midPrice: number | null;
  spreadBps: number | null;
  imbalance: number | null;
  micropriceEdgeBps: number | null;
  bidNotional: number | null;
  askNotional: number | null;
  depthLevels: number;
  explanation: string;
};

export type OrderBookFetcher = (tickerId: string, now: number) => Promise<TheTrueTradeOrderBook>;
const TICKER_PATTERN = /^[A-Z0-9]+-PERP$/;
const MAX_RESEARCH_MARKETS = 8;

/** Bounded, read-only cross-market observations; never trade signals or execution instructions. */
export async function researchTheTrueTradeMarkets(
  tickerIds: string[],
  fetchBook: OrderBookFetcher = (tickerId, now) => fetchTheTrueTradeOrderBook(tickerId, fetch, now),
  now = Date.now(),
): Promise<TheTrueTradeResearchRow[]> {
  if (!Array.isArray(tickerIds) || tickerIds.length < 1 || tickerIds.length > MAX_RESEARCH_MARKETS) {
    throw new Error(`Select between 1 and ${MAX_RESEARCH_MARKETS} TheTrueTrade contracts`);
  }
  if (!Number.isFinite(now)) throw new Error("Research timestamp is invalid");
  const unique = [...new Set(tickerIds)];
  if (unique.length !== tickerIds.length || unique.some((tickerId) => !TICKER_PATTERN.test(tickerId))) {
    throw new Error("Contract identifiers must be unique valid TheTrueTrade perpetual tickers");
  }
  return Promise.all(unique.map(async (tickerId): Promise<TheTrueTradeResearchRow> => {
    try {
      const book = await fetchBook(tickerId, now);
      const result = analyzeTheTrueTradeOrderBook(book, now);
      return {
        tickerId, ok: result.quality === "fresh", observedAt: book.timestamp, quality: result.quality,
        pressure: result.pressure, ageMs: result.ageMs, midPrice: result.midPrice,
        spreadBps: result.spreadBps, imbalance: result.imbalance,
        micropriceEdgeBps: result.micropriceEdgeBps, bidNotional: result.bidNotional,
        askNotional: result.askNotional, depthLevels: result.depthLevels, explanation: result.explanation,
      };
    } catch (error) {
      return {
        tickerId, ok: false, observedAt: null, quality: "unavailable", pressure: "insufficient_depth",
        ageMs: null, midPrice: null, spreadBps: null, imbalance: null, micropriceEdgeBps: null,
        bidNotional: null, askNotional: null, depthLevels: 0,
        explanation: error instanceof Error ? error.message : "TheTrueTrade order-book data is unavailable",
      };
    }
  }));
}
