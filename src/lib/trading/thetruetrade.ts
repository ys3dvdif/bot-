/**
 * Server-side, read-only TheTrueTrade public market-data client.
 * This adapter deliberately exposes no account, order, transfer, or withdrawal methods.
 */
const BASE_URL = "https://apiv2.thetruetrade.io";
const REQUEST_TIMEOUT_MS = 8_000;
const MAX_RESPONSE_AGE_MS = 5 * 60_000;

export type TheTrueTradeContract = {
  tickerId: string;
  baseCurrency: string;
  quoteCurrency: string;
  lastPrice: number;
  bid: number | null;
  ask: number | null;
  high: number | null;
  low: number | null;
  baseVolume: number | null;
  quoteVolume: number | null;
  openInterest: number | null;
  openInterestUsd: number | null;
  indexPrice: number | null;
  indexName: string | null;
  indexCurrency: string | null;
  nextFundingRate: number | null;
  nextFundingAt: number | null;
  contractType: string | null;
  contractPriceCurrency: string | null;
  fundingRate: number | null;
  productType: string | null;
};

export type TheTrueTradeOrderBook = {
  tickerId: string;
  timestamp: number;
  bids: { price: number; amount: number }[];
  asks: { price: number; amount: number }[];
  spread: number;
  spreadPct: number;
};

type FetchLike = typeof fetch;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function decimal(value: unknown, field: string, optional = false): number | null {
  if (optional && (value === null || value === undefined || value === "")) return null;
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  if (!Number.isFinite(parsed) || parsed < 0 || (!optional && parsed <= 0)) {
    throw new Error(`TheTrueTrade returned an invalid ${field}`);
  }
  return parsed;
}

async function getJson(path: string, fetcher: FetchLike): Promise<unknown> {
  const response = await fetcher(`${BASE_URL}${path}`, {
    method: "GET",
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    if (response.status === 503) {
      const retryAfter = response.headers.get("Retry-After");
      throw new Error(retryAfter ? `TheTrueTrade market data is temporarily unavailable (retry after ${retryAfter})` : "TheTrueTrade market data is temporarily unavailable");
    }
    if (response.status === 404) throw new Error("TheTrueTrade market or ticker was not found");
    throw new Error(`TheTrueTrade market-data request failed (HTTP ${response.status})`);
  }
  return response.json() as Promise<unknown>;
}

export async function fetchTheTrueTradeContracts(fetcher: FetchLike = fetch): Promise<TheTrueTradeContract[]> {
  // TheTrueTrade publishes two equivalent public contract feeds. Prefer CoinGecko;
  // use CoinMarketCap only when the preferred endpoint itself is unavailable.
  let payload: unknown;
  let feed: "coingecko" | "coinmarketcap" = "coingecko";
  try {
    payload = await getJson("/futures/coingecko/contracts", fetcher);
  } catch (primaryError) {
    try {
      payload = await getJson("/futures/coinmarketcap/contracts", fetcher);
      feed = "coinmarketcap";
    } catch {
      throw primaryError;
    }
  }
  if (!Array.isArray(payload)) throw new Error("TheTrueTrade returned an invalid contracts response");

  return payload.map((item): TheTrueTradeContract => {
    if (!record(item) || typeof item.ticker_id !== "string" || !/^[A-Z0-9]+-PERP$/.test(item.ticker_id)) {
      throw new Error("TheTrueTrade returned an invalid contract identifier");
    }
    const quoteCurrency = feed === "coingecko" ? item.target_currency : item.quote_currency;
    if (typeof item.base_currency !== "string" || typeof quoteCurrency !== "string") {
      throw new Error("TheTrueTrade returned invalid contract currencies");
    }
    let bid = decimal(item.bid, "bid", true);
    let ask = decimal(item.ask, "ask", true);
    // A single crossed quote should not take down the entire contracts feed.
    // Keep independently valid contract fields, but suppress the unsafe quote pair.
    if (bid !== null && ask !== null && ask < bid) {
      bid = null;
      ask = null;
    }
    const rawNextFundingAt = item.next_funding_rate_timestamp == null ? null : Number(item.next_funding_rate_timestamp);
    if (rawNextFundingAt !== null && (!Number.isSafeInteger(rawNextFundingAt) || rawNextFundingAt < 0)) {
      throw new Error("TheTrueTrade returned an invalid next funding timestamp");
    }
    // The published CoinGecko schema uses Unix seconds for this field; normalize to milliseconds.
    const nextFundingAt = rawNextFundingAt === null ? null : rawNextFundingAt < 1_000_000_000_000 ? rawNextFundingAt * 1000 : rawNextFundingAt;
    return {
      tickerId: item.ticker_id,
      baseCurrency: item.base_currency,
      quoteCurrency,
      lastPrice: decimal(item.last_price, "last price")!,
      bid,
      ask,
      high: decimal(item.high, "high", true),
      low: decimal(item.low, "low", true),
      baseVolume: decimal(item.base_volume, "base volume", true),
      quoteVolume: decimal(feed === "coingecko" ? item.target_volume : item.quote_volume, "quote volume", true),
      openInterest: decimal(item.open_interest, "open interest", true),
      openInterestUsd: decimal(item.open_interest_usd, "open interest USD", true),
      indexPrice: decimal(item.index_price, "index price", true),
      indexName: typeof item.index_name === "string" ? item.index_name : null,
      indexCurrency: typeof item.index_currency === "string" ? item.index_currency : null,
      nextFundingRate: item.next_funding_rate == null || item.next_funding_rate === "" ? null : (() => {
        const n = Number(item.next_funding_rate);
        if (!Number.isFinite(n)) throw new Error("TheTrueTrade returned an invalid next funding rate");
        return n;
      })(),
      nextFundingAt,
      contractType: typeof item.contract_type === "string" ? item.contract_type : null,
      contractPriceCurrency: typeof item.contract_price_currency === "string" ? item.contract_price_currency : null,
      fundingRate: item.funding_rate == null || item.funding_rate === "" ? null : (() => {
        const n = Number(item.funding_rate);
        if (!Number.isFinite(n)) throw new Error("TheTrueTrade returned an invalid funding rate");
        return n;
      })(),
      productType: typeof item.product_type === "string" ? item.product_type : null,
    };
  });
}

export async function fetchTheTrueTradeOrderBook(
  tickerId: string,
  fetcher: FetchLike = fetch,
  now = Date.now(),
): Promise<TheTrueTradeOrderBook> {
  if (!/^[A-Z0-9]+-PERP$/.test(tickerId)) throw new Error("Invalid TheTrueTrade ticker identifier");
  // Both documented public compatibility feeds expose the same depth structure.
  // Keep CoinGecko as primary and fall back to CoinMarketCap only on request failure.
  let payload: unknown;
  try {
    payload = await getJson(`/futures/coingecko/orderbook/${encodeURIComponent(tickerId)}`, fetcher);
  } catch (primaryError) {
    try {
      payload = await getJson(`/futures/coinmarketcap/orderbook/${encodeURIComponent(tickerId)}`, fetcher);
    } catch {
      throw primaryError;
    }
  }
  if (!record(payload) || payload.ticker_id !== tickerId || !Number.isSafeInteger(payload.timestamp)) {
    throw new Error("TheTrueTrade returned an invalid order book");
  }
  const timestamp = payload.timestamp as number;
  if (timestamp > now + 30_000 || now - timestamp > MAX_RESPONSE_AGE_MS) {
    throw new Error("TheTrueTrade order book is stale or has an invalid timestamp");
  }
  const parseLevels = (value: unknown, label: string) => {
    if (!Array.isArray(value) || value.length === 0) throw new Error(`TheTrueTrade returned invalid ${label}`);
    const parsed = value.map((level) => {
      if (!Array.isArray(level) || level.length !== 2) throw new Error(`TheTrueTrade returned invalid ${label} level`);
      const price = decimal(level[0], `${label} price`);
      const amount = decimal(level[1], `${label} amount`);
      if (price === null || amount === null) throw new Error(`TheTrueTrade returned invalid ${label} level`);
      return { price, amount };
    });
    // Normalize provider ordering so every consumer sees the best executable level first.
    return parsed.sort((a, b) => label === "bids" ? b.price - a.price : a.price - b.price);
  };
  const bids = parseLevels(payload.bids, "bids");
  const asks = parseLevels(payload.asks, "asks");
  const bestBid = Math.max(...bids.map((level) => level.price));
  const bestAsk = Math.min(...asks.map((level) => level.price));
  if (bestBid <= 0 || bestAsk <= bestBid) throw new Error("TheTrueTrade order book is crossed or invalid");
  const spread = bestAsk - bestBid;
  return { tickerId, timestamp, bids, asks, spread, spreadPct: (spread / bestAsk) * 100 };
}
