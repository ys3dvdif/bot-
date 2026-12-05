import { describe, expect, it } from "vitest";
import { fetchPreferredQuote } from "./quote-source";

const response = (payload: unknown, status = 200) => new Response(JSON.stringify(payload), { status });
const ttt = (bid: string, ask: string) => response([{
  ticker_id: "BTCUSDT-PERP", base_currency: "BTC", target_currency: "USDT",
  last_price: "10", bid, ask,
}]);

describe("best top-of-book quote selection", () => {
  it("selects the lower ask for buys across exchanges", async () => {
    const quote = await fetchPreferredQuote("BTC/USDT", {
      side: "buy",
      theTrueTradeFetcher: async () => ttt("9.97", "9.98"),
      binanceFetcher: async () => response({ symbol: "BTCUSDT", bidPrice: "9.96", askPrice: "10.00" }),
      now: () => 123,
    });
    expect(quote).toMatchObject({ side: "buy", price: 9.98, source: "TheTrueTrade", fetchedAt: 123, selectionRule: "best_top_of_book" });
  });

  it("selects the higher bid for sells", async () => {
    const quote = await fetchPreferredQuote("BTC/USDT", {
      side: "sell",
      theTrueTradeFetcher: async () => ttt("9.97", "9.99"),
      binanceFetcher: async () => response({ symbol: "BTCUSDT", bidPrice: "10.00", askPrice: "10.01" }),
    });
    expect(quote).toMatchObject({ side: "sell", price: 10, source: "Binance USD-M Futures" });
  });

  it("prefers Binance when prices are equal", async () => {
    const quote = await fetchPreferredQuote("BTC/USDT", {
      side: "buy",
      theTrueTradeFetcher: async () => ttt("9.9", "10"),
      binanceFetcher: async () => response({ symbol: "BTCUSDT", bidPrice: "9.9", askPrice: "10" }),
    });
    expect(quote.source).toBe("Binance USD-M Futures");
  });

  it("uses the available venue when the other feed is unavailable", async () => {
    const quote = await fetchPreferredQuote("ETH/USDT", {
      theTrueTradeFetcher: async () => new Response("unavailable", { status: 503 }),
      binanceFetcher: async () => response({ symbol: "ETHUSDT", bidPrice: "2499", askPrice: "2500" }),
    });
    expect(quote).toMatchObject({ price: 2500, source: "Binance USD-M Futures", fallbackReason: "TheTrueTrade top-of-book quote unavailable" });
  });

  it("rejects invalid symbols and fails closed when both feeds are unavailable", async () => {
    await expect(fetchPreferredQuote("BTCUSDT")).rejects.toThrow("Invalid quote symbol");
    await expect(fetchPreferredQuote("BTC/USDT", {
      theTrueTradeFetcher: async () => response([]),
      binanceFetcher: async () => response({ symbol: "ETHUSDT", bidPrice: "10", askPrice: "10" }),
    })).rejects.toThrow("Neither TheTrueTrade nor Binance returned");
  });
});
