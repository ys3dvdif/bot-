import { describe, expect, it, vi } from "vitest";
import { researchTheTrueTradeMarkets, type OrderBookFetcher } from "./orderbook-market-scan";
import type { TheTrueTradeOrderBook } from "./thetruetrade";

const NOW = 1_800_000_000_000;
function book(tickerId: string, timestamp = NOW): TheTrueTradeOrderBook {
  return {
    tickerId, timestamp,
    bids: [{ price: 100, amount: 5 }, { price: 99, amount: 4 }, { price: 98, amount: 3 }, { price: 97, amount: 2 }],
    asks: [{ price: 101, amount: 1 }, { price: 102, amount: 1 }, { price: 103, amount: 1 }, { price: 104, amount: 1 }],
    spread: 1, spreadPct: (1 / 101) * 100,
  };
}

describe("TheTrueTrade multi-market order-book research", () => {
  it("returns independent descriptive observations for several contracts", async () => {
    const fetcher = vi.fn<OrderBookFetcher>(async (tickerId) => book(tickerId));
    const rows = await researchTheTrueTradeMarkets(["BTCUSDT-PERP", "ETHUSDT-PERP"], fetcher, NOW);
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.tickerId)).toEqual(["BTCUSDT-PERP", "ETHUSDT-PERP"]);
    expect(rows.every((row) => row.ok && row.quality === "fresh")).toBe(true);
    expect(rows[0]).toMatchObject({ midPrice: 100.5, depthLevels: 4 });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("blocks stale snapshots and isolates a failed contract", async () => {
    const fetcher = vi.fn<OrderBookFetcher>(async (tickerId) => {
      if (tickerId === "ETHUSDT-PERP") throw new Error("upstream unavailable");
      return book(tickerId, NOW - 60_000);
    });
    const rows = await researchTheTrueTradeMarkets(["BTCUSDT-PERP", "ETHUSDT-PERP"], fetcher, NOW);
    expect(rows[0]).toMatchObject({ ok: false, quality: "stale", pressure: "insufficient_depth" });
    expect(rows[1]).toMatchObject({ ok: false, quality: "unavailable", explanation: "upstream unavailable" });
  });

  it("rejects duplicates, malformed tickers, and batches above eight before fetching", async () => {
    const fetcher = vi.fn<OrderBookFetcher>();
    await expect(researchTheTrueTradeMarkets(["BTCUSDT-PERP", "BTCUSDT-PERP"], fetcher, NOW)).rejects.toThrow("unique");
    await expect(researchTheTrueTradeMarkets(["../BTC-PERP"], fetcher, NOW)).rejects.toThrow("unique");
    await expect(researchTheTrueTradeMarkets(Array.from({ length: 9 }, (_, i) => `T${i}-PERP`), fetcher, NOW)).rejects.toThrow("between 1 and 8");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("does not expose a signal side or trade instruction", async () => {
    const fetcher = vi.fn<OrderBookFetcher>(async (tickerId) => book(tickerId));
    const [row] = await researchTheTrueTradeMarkets(["BTCUSDT-PERP"], fetcher, NOW);
    expect(row).not.toHaveProperty("side");
    expect(row).not.toHaveProperty("signal");
    expect(row?.explanation).toContain("not a buy instruction");
  });
});
