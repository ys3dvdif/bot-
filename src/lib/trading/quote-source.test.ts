import { describe, expect, it } from "bun:test";
import { fetchPreferredQuote } from "./quote-source";

const response = (payload: unknown, status = 200) => new Response(JSON.stringify(payload), { status });

describe("preferred market quote", () => {
  it("prefers a valid TheTrueTrade perpetual quote", async () => {
    const quote = await fetchPreferredQuote("BTC/USDT", {
      theTrueTradeFetcher: async () => response([{ ticker_id: "BTCUSDT-PERP", base_currency: "BTC", target_currency: "USDT", last_price: "9.98" }]),
      binanceFetcher: async () => { throw new Error("Binance should not be called"); },
      now: () => 123,
    });
    expect(quote).toMatchObject({ price: 9.98, source: "TheTrueTrade", fetchedAt: 123 });
  });

  it("falls back to Binance when TheTrueTrade does not list the contract", async () => {
    const quote = await fetchPreferredQuote("BTC/USDT", {
      theTrueTradeFetcher: async () => response([]),
      binanceFetcher: async (url) => {
        expect(url).toContain("symbol=BTCUSDT");
        return response({ symbol: "BTCUSDT", price: "10" });
      },
      now: () => 456,
    });
    expect(quote).toMatchObject({ price: 10, source: "Binance USD-M Futures", fetchedAt: 456 });
    expect(quote.fallbackReason).toContain("not listed");
  });

  it("falls back to Binance when TheTrueTrade is unavailable", async () => {
    const quote = await fetchPreferredQuote("ETH/USDT", {
      theTrueTradeFetcher: async () => new Response("unavailable", { status: 503 }),
      binanceFetcher: async () => response({ symbol: "ETHUSDT", price: "2500" }),
    });
    expect(quote).toMatchObject({ price: 2500, source: "Binance USD-M Futures" });
  });

  it("rejects invalid symbols and mismatched Binance responses", async () => {
    await expect(fetchPreferredQuote("BTCUSDT")).rejects.toThrow("Invalid quote symbol");
    await expect(fetchPreferredQuote("BTC/USDT", {
      theTrueTradeFetcher: async () => response([]),
      binanceFetcher: async () => response({ symbol: "ETHUSDT", price: "10" }),
    })).rejects.toThrow("mismatched or invalid");
  });
});
