import { fetchTheTrueTradeContracts } from "./thetruetrade";

const BINANCE_BASE_URL = "https://fapi.binance.com";
const TIMEOUT_MS = 5_000;

export type PreferredQuote = {
  symbol: string;
  price: number;
  source: "TheTrueTrade" | "Binance USD-M Futures";
  fetchedAt: number;
  fallbackReason?: string;
};

type FetchLike = typeof fetch;

function validPrice(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/**
 * Resolve one perpetual quote with TheTrueTrade priority and Binance fallback.
 * The selected quote is never blended with another exchange's order book or candles.
 */
export async function fetchPreferredQuote(
  symbol: string,
  options: { theTrueTradeFetcher?: FetchLike; binanceFetcher?: FetchLike; now?: () => number } = {},
): Promise<PreferredQuote> {
  if (!/^[A-Z0-9]{2,20}\/[A-Z0-9]{2,10}$/.test(symbol)) throw new Error("Invalid quote symbol");
  const tickerId = `${symbol.replace("/", "")}-PERP`;
  const now = options.now ?? Date.now;

  let fallbackReason = "TheTrueTrade quote unavailable";
  try {
    const contracts = await fetchTheTrueTradeContracts(options.theTrueTradeFetcher ?? fetch);
    const contract = contracts.find((item) => item.tickerId === tickerId);
    if (contract && validPrice(contract.lastPrice)) {
      return { symbol, price: contract.lastPrice, source: "TheTrueTrade", fetchedAt: now() };
    }
    fallbackReason = "TheTrueTrade contract not listed or price invalid";
  } catch (error) {
    fallbackReason = error instanceof Error ? error.message : fallbackReason;
  }

  const url = new URL("/fapi/v1/ticker/price", BINANCE_BASE_URL);
  url.searchParams.set("symbol", symbol.replace("/", ""));
  const response = await (options.binanceFetcher ?? fetch)(url.toString(), {
    method: "GET",
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Binance quote request failed (HTTP ${response.status}); ${fallbackReason}`);
  const payload: unknown = await response.json();
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw new Error("Binance returned an invalid quote response");
  }
  const data = payload as Record<string, unknown>;
  const price = typeof data.price === "number" ? data.price : typeof data.price === "string" ? Number(data.price) : Number.NaN;
  if (data.symbol !== symbol.replace("/", "") || !validPrice(price)) {
    throw new Error("Binance returned a mismatched or invalid quote");
  }
  return { symbol, price, source: "Binance USD-M Futures", fetchedAt: now(), fallbackReason };
}
