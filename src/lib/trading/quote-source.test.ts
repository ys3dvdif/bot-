import { describe, expect, it } from "vitest";
import { fetchPreferredQuote } from "./quote-source";

const NOW = 1_800_000_000_000;
const response = (payload: unknown, status = 200) =>
  new Response(JSON.stringify(payload), { status });
const contracts = () => response([{
  ticker_id: "BTCUSDT-PERP", base_currency: "BTC", target_currency: "USDT",
  last_price: "10", bid: "9.97", ask: "9.99",
}]);
const book = (bids = [["9.97", "2"], ["9.96", "4"]], asks = [["9.99", "3"], ["10.01", "1"]], timestamp = NOW) =>
  response({ ticker_id: "BTCUSDT-PERP", timestamp, bids, asks });

describe("TheTrueTrade-only top-of-book quote", () => {
  it("uses the lowest ask and exposes available quantity and exchange timestamp for a buy", async () => {
    const fetcher = async (input: RequestInfo | URL) =>
      String(input).endsWith("/contracts") ? contracts() : book();
    const quote = await fetchPreferredQuote("BTC/USDT", {
      side: "buy", theTrueTradeFetcher: fetcher, now: () => NOW + 500,
    });
    expect(quote).toMatchObject({
      side: "buy", price: 9.99, availableAmountAtBestPrice: 3,
      source: "TheTrueTrade", tickerId: "BTCUSDT-PERP",
      fetchedAt: NOW, ageMs: 500,
      selectionRule: "thetruetrade_orderbook_best_level",
    });
  });

  it("uses the highest bid for a sell", async () => {
    const fetcher = async (input: RequestInfo | URL) =>
      String(input).endsWith("/contracts") ? contracts() : book();
    const quote = await fetchPreferredQuote("BTC/USDT", {
      side: "sell", theTrueTradeFetcher: fetcher, now: () => NOW,
    });
    expect(quote).toMatchObject({
      side: "sell", price: 9.97, availableAmountAtBestPrice: 2,
      source: "TheTrueTrade", fetchedAt: NOW,
    });
  });

  it("fails closed when the contract is not listed", async () => {
    await expect(fetchPreferredQuote("BTC/USDT", {
      theTrueTradeFetcher: async () => response([]), now: () => NOW,
    })).rejects.toThrow("not listed");
  });

  it("fails closed when TheTrueTrade market data is unavailable", async () => {
    await expect(fetchPreferredQuote("BTC/USDT", {
      theTrueTradeFetcher: async () => new Response("unavailable", { status: 503 }),
      now: () => NOW,
    })).rejects.toThrow("temporarily unavailable");
  });

  it("rejects a quote older than 30 seconds", async () => {
    const fetcher = async (input: RequestInfo | URL) =>
      String(input).endsWith("/contracts") ? contracts() : book(undefined, undefined, NOW - 30_001);
    await expect(fetchPreferredQuote("BTC/USDT", {
      theTrueTradeFetcher: fetcher, now: () => NOW,
    })).rejects.toThrow("30-second");
  });

  it("rejects unsupported quote sides before making network requests", async () => {
    const fetcher = async () => { throw new Error("fetch must not be called"); };
    await expect(fetchPreferredQuote("BTC/USDT", {
      side: "hold" as "buy", theTrueTradeFetcher: fetcher, now: () => NOW,
    })).rejects.toThrow("Invalid quote side");
  });

  it("rejects invalid symbols", async () => {
    await expect(fetchPreferredQuote("BTCUSDT")).rejects.toThrow("Invalid quote symbol");
  });
});
