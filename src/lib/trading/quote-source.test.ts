import { describe, expect, it } from "vitest";
import { fetchPreferredQuote } from "./quote-source";

const response = (payload: unknown, status = 200) =>
  new Response(JSON.stringify(payload), { status });
const contracts = () => response([{
  ticker_id: "BTCUSDT-PERP", base_currency: "BTC", target_currency: "USDT",
  last_price: "10", bid: "9.97", ask: "9.99",
}]);
const book = (bids = [["9.97", "2"], ["9.96", "4"]], asks = [["9.99", "3"], ["10.01", "1"]]) =>
  response({ ticker_id: "BTCUSDT-PERP", timestamp: 1_800_000_000_000, bids, asks });

describe("TheTrueTrade-only top-of-book quote", () => {
  it("uses the lowest ask for a buy from the TheTrueTrade order book", async () => {
    const fetcher = async (input: RequestInfo | URL) =>
      String(input).endsWith("/contracts") ? contracts() : book();
    const quote = await fetchPreferredQuote("BTC/USDT", {
      side: "buy", theTrueTradeFetcher: fetcher, now: () => 123,
    });
    expect(quote).toMatchObject({
      side: "buy", price: 9.99, source: "TheTrueTrade",
      tickerId: "BTCUSDT-PERP", fetchedAt: 123,
      selectionRule: "thetruetrade_orderbook_best_level",
    });
  });

  it("uses the highest bid for a sell from TheTrueTrade", async () => {
    const fetcher = async (input: RequestInfo | URL) =>
      String(input).endsWith("/contracts") ? contracts() : book();
    const quote = await fetchPreferredQuote("BTC/USDT", {
      side: "sell", theTrueTradeFetcher: fetcher,
    });
    expect(quote).toMatchObject({ side: "sell", price: 9.97, source: "TheTrueTrade" });
  });

  it("fails closed when the TheTrueTrade contract is not listed", async () => {
    await expect(fetchPreferredQuote("BTC/USDT", {
      theTrueTradeFetcher: async () => response([]),
    })).rejects.toThrow("not listed");
  });

  it("fails closed when TheTrueTrade market data is unavailable", async () => {
    await expect(fetchPreferredQuote("BTC/USDT", {
      theTrueTradeFetcher: async () => new Response("unavailable", { status: 503 }),
    })).rejects.toThrow("temporarily unavailable");
  });

  it("rejects invalid symbols", async () => {
    await expect(fetchPreferredQuote("BTCUSDT")).rejects.toThrow("Invalid quote symbol");
  });
});
