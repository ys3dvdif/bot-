import { describe, expect, it, vi } from "vitest";
import { fetchBinanceUsdMFuturesCandles } from "./binance-futures";

function response(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

const row = (t: number, o = "100", h = "105", l = "98", c = "103", v = "12") =>
  [t, o, h, l, c, v, t + 299_999, "0", 10, "0", "0", "0"];

describe("Binance USD-M futures candles", () => {
  it("maps public kline tuples to normalized candles and labels the USD-M endpoint", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response([row(300_000)]));
    const candles = await fetchBinanceUsdMFuturesCandles("BTC/USDT", "5m", 300_000, 600_000, fetcher);
    expect(candles).toEqual([{ t: 300_000, o: 100, h: 105, l: 98, c: 103, v: 12 }]);
    const url = new URL(String(fetcher.mock.calls[0][0]));
    expect(url.origin).toBe("https://fapi.binance.com");
    expect(url.pathname).toBe("/fapi/v1/klines");
    expect(url.searchParams.get("symbol")).toBe("BTCUSDT");
    expect(url.searchParams.get("interval")).toBe("5m");
  });

  it("paginates full pages without duplicating candle timestamps", async () => {
    const firstPage = Array.from({ length: 1_500 }, (_, i) => row(i * 300_000));
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response(firstPage))
      .mockResolvedValueOnce(response([row(1_500 * 300_000)]));
    const candles = await fetchBinanceUsdMFuturesCandles("ETH/USDT", "5m", 0, 1_500 * 300_000, fetcher);
    expect(candles).toHaveLength(1_501);
    expect(candles[0].t).toBe(0);
    expect(candles.at(-1)?.t).toBe(1_500 * 300_000);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("rejects malformed, inconsistent, unordered and out-of-range data", async () => {
    const malformed = vi.fn<typeof fetch>().mockResolvedValue(response([[1, "bad"]]));
    await expect(fetchBinanceUsdMFuturesCandles("BTC/USDT", "5m", 0, 600_000, malformed)).rejects.toThrow("malformed");

    const inconsistent = vi.fn<typeof fetch>().mockResolvedValue(response([row(0, "100", "99", "98", "103")]));
    await expect(fetchBinanceUsdMFuturesCandles("BTC/USDT", "5m", 0, 600_000, inconsistent)).rejects.toThrow("inconsistent");

    const unordered = vi.fn<typeof fetch>().mockResolvedValue(response([row(300_000), row(0)]));
    await expect(fetchBinanceUsdMFuturesCandles("BTC/USDT", "5m", 0, 600_000, unordered)).rejects.toThrow("unordered");
  });

  it("validates symbols and time ranges and never substitutes data on upstream errors", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response({}, 429));
    await expect(fetchBinanceUsdMFuturesCandles("BTCUSDT", "5m", 0, 600_000, fetcher)).rejects.toThrow("Invalid candle symbol");
    await expect(fetchBinanceUsdMFuturesCandles("BTC/USDT", "5m", 600_000, 0, fetcher)).rejects.toThrow("Invalid candle time range");
    await expect(fetchBinanceUsdMFuturesCandles("BTC/USDT", "5m", 0, 600_000, fetcher)).rejects.toThrow("HTTP 429");
  });
});
