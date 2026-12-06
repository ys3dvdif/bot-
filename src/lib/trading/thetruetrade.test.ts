import { describe, expect, it, vi } from "vitest";
import { fetchTheTrueTradeContracts, fetchTheTrueTradeOrderBook } from "./thetruetrade";

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("TheTrueTrade public market data", () => {
  it("parses active perpetual contract summaries", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse([{
      ticker_id: "BTCUSDT-PERP",
      base_currency: "BTC",
      target_currency: "USDT",
      last_price: "65000",
      bid: "64999",
      ask: "65001",
      high: "66000",
      low: "64000",
      base_volume: "1200",
      target_volume: "78000000",
      open_interest: "500",
      open_interest_usd: "32500000",
      index_price: "65002",
      index_name: "BTC Index",
      index_currency: "USD",
      next_funding_rate: "0.0002",
      next_funding_rate_timestamp: 1_800_000_360,
      contract_type: "perpetual",
      contract_price_currency: "USDT",
      funding_rate: "0.0001",
      product_type: "Perpetual",
    }]));
    const markets = await fetchTheTrueTradeContracts(fetcher);
    expect(markets).toHaveLength(1);
    expect(markets[0]).toMatchObject({
      tickerId: "BTCUSDT-PERP",
      lastPrice: 65000,
      fundingRate: 0.0001,
      quoteVolume: 78_000_000,
      openInterestUsd: 32_500_000,
      indexPrice: 65_002,
      nextFundingRate: 0.0002,
      nextFundingAt: 1_800_000_360_000,
    });
    expect(fetcher).toHaveBeenCalledWith(
      "https://apiv2.thetruetrade.io/futures/coingecko/contracts",
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("rejects malformed contract identifiers and numeric fields", async () => {
    const badTicker = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse([{
      ticker_id: "../BTC-PERP",
      base_currency: "BTC",
      target_currency: "USDT",
      last_price: "10",
    }]));
    await expect(fetchTheTrueTradeContracts(badTicker)).rejects.toThrow("invalid contract identifier");

    const badPrice = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse([{
      ticker_id: "BTCUSDT-PERP",
      base_currency: "BTC",
      target_currency: "USDT",
      last_price: "NaN",
    }]));
    await expect(fetchTheTrueTradeContracts(badPrice)).rejects.toThrow("invalid last price");
  });

  it("parses an order book and calculates spread", async () => {
    const now = 1_800_000_000_000;
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      ticker_id: "BTCUSDT-PERP",
      timestamp: now,
      bids: [["64999", "0.8"], ["65000", "1.2"]],
      asks: [["65011", "1.1"], ["65010", "0.7"]],
    }));
    const book = await fetchTheTrueTradeOrderBook("BTCUSDT-PERP", fetcher, now);
    expect(book.spread).toBe(10);
    expect(book.spreadPct).toBeCloseTo((10 / 65010) * 100);
    expect(book.bids[0]).toEqual({ price: 65000, amount: 1.2 });
    expect(book.asks[0]).toEqual({ price: 65010, amount: 0.7 });
  });

  it("rejects stale, crossed, and untrusted ticker responses", async () => {
    const now = 1_800_000_000_000;
    const stale = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      ticker_id: "BTCUSDT-PERP",
      timestamp: now - 6 * 60_000,
      bids: [["65000", "1"]],
      asks: [["65010", "1"]],
    }));
    await expect(fetchTheTrueTradeOrderBook("BTCUSDT-PERP", stale, now)).rejects.toThrow("stale");

    const crossed = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      ticker_id: "BTCUSDT-PERP",
      timestamp: now,
      bids: [["65010", "1"]],
      asks: [["65000", "1"]],
    }));
    await expect(fetchTheTrueTradeOrderBook("BTCUSDT-PERP", crossed, now)).rejects.toThrow("crossed");

    await expect(fetchTheTrueTradeOrderBook("../BTC-PERP", crossed, now)).rejects.toThrow("Invalid TheTrueTrade ticker identifier");
  });

  it("suppresses a crossed contract quote without hiding the rest of the feed", async () => {
    const inverted = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse([
      {
        ticker_id: "BTCUSDT-PERP", base_currency: "BTC", target_currency: "USDT",
        last_price: "65000", bid: "65010", ask: "65000",
      },
      {
        ticker_id: "ETHUSDT-PERP", base_currency: "ETH", target_currency: "USDT",
        last_price: "3200", bid: "3199", ask: "3201",
      },
    ]));
    const markets = await fetchTheTrueTradeContracts(inverted);
    expect(markets).toHaveLength(2);
    expect(markets[0]).toMatchObject({ tickerId: "BTCUSDT-PERP", lastPrice: 65000, bid: null, ask: null });
    expect(markets[1]).toMatchObject({ tickerId: "ETHUSDT-PERP", bid: 3199, ask: 3201 });

    const unavailable = vi.fn<typeof fetch>().mockResolvedValue(new Response("{}", {
      status: 503, headers: { "Retry-After": "15" },
    }));
    await expect(fetchTheTrueTradeContracts(unavailable)).rejects.toThrow("retry after 15");
  });

  it("falls back to the documented CoinMarketCap contracts feed when CoinGecko is unavailable", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("warming", { status: 503 }))
      .mockResolvedValueOnce(jsonResponse([{
        ticker_id: "BTCUSDT-PERP",
        base_currency: "BTC",
        quote_currency: "USDT",
        last_price: 65000,
        bid: 64999,
        ask: 65001,
        quote_volume: 78000000,
        open_interest_usd: 32500000,
        index_price: 65002,
        funding_rate: 0.0001,
        next_funding_rate: 0.0002,
        next_funding_rate_timestamp: 1_800_000_360,
      }]));
    const markets = await fetchTheTrueTradeContracts(fetcher);
    expect(markets[0]).toMatchObject({
      tickerId: "BTCUSDT-PERP",
      quoteCurrency: "USDT",
      quoteVolume: 78_000_000,
      fundingRate: 0.0001,
      nextFundingAt: 1_800_000_360_000,
    });
    expect(fetcher.mock.calls[1]?.[0]).toBe("https://apiv2.thetruetrade.io/futures/coinmarketcap/contracts");
  });

  it("falls back to TheTrueTrade CoinMarketCap order-book feed on primary endpoint failure", async () => {
    const now = 1_800_000_000_000;
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("warming", { status: 503 }))
      .mockResolvedValueOnce(jsonResponse({
        ticker_id: "BTCUSDT-PERP",
        timestamp: now,
        bids: [[65000, 1.2]],
        asks: [[65010, 0.7]],
      }));
    const book = await fetchTheTrueTradeOrderBook("BTCUSDT-PERP", fetcher, now);
    expect(book.spread).toBe(10);
    expect(fetcher.mock.calls[1]?.[0]).toBe("https://apiv2.thetruetrade.io/futures/coinmarketcap/orderbook/BTCUSDT-PERP");
  });
  it("surfaces temporary upstream unavailability without returning fake data", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ message: "warming" }, 503));
    await expect(fetchTheTrueTradeContracts(fetcher)).rejects.toThrow("temporarily unavailable");
  });
});
