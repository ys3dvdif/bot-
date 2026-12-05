import { fetchTheTrueTradeContracts } from "./thetruetrade";

const BINANCE_BASE_URL = "https://fapi.binance.com";
const TIMEOUT_MS = 5_000;

export type QuoteSide = "buy" | "sell";
export type PreferredQuote = {
  symbol: string;
  side: QuoteSide;
  price: number;
  source: "TheTrueTrade" | "Binance USD-M Futures";
  fetchedAt: number;
  selectionRule: "best_top_of_book";
  fallbackReason?: string;
};

type FetchLike = typeof fetch;

function validPrice(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function parsePrice(value: unknown): number {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  return validPrice(parsed) ? parsed : Number.NaN;
}

/**
 * Compare both venues' published top-of-book prices. Buys select the lower ask;
 * sells select the higher bid. Exact ties prefer Binance as requested.
 * This is a read-only quote comparison, not an execution or depth guarantee.
 */
export async function fetchPreferredQuote(
  symbol: string,
  options: { side?: QuoteSide; theTrueTradeFetcher?: FetchLike; binanceFetcher?: FetchLike; now?: () => number } = {},
): Promise<PreferredQuote> {
  if (!/^[A-Z0-9]{2,20}\/[A-Z0-9]{2,10}$/.test(symbol)) throw new Error("Invalid quote symbol");
  const side = options.side ?? "buy";
  const ticker = symbol.replace("/", "");
  const tickerId = `${ticker}-PERP`;
  const now = options.now ?? Date.now;
  const tttRequest = fetchTheTrueTradeContracts(options.theTrueTradeFetcher ?? fetch)
    .then((contracts) => contracts.find((item) => item.tickerId === tickerId))
    .then((contract) => contract ? (side === "buy" ? contract.ask : contract.bid) : null)
    .catch(() => null);
  const binanceRequest = (async () => {
    const url = new URL("/fapi/v1/ticker/bookTicker", BINANCE_BASE_URL);
    url.searchParams.set("symbol", ticker);
    const response = await (options.binanceFetcher ?? fetch)(url.toString(), {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`Binance top-of-book request failed (HTTP ${response.status})`);
    const payload: unknown = await response.json();
    if (typeof payload !== "object" || payload === null || Array.isArray(payload)) throw new Error("Binance returned an invalid order-book quote");
    const data = payload as Record<string, unknown>;
    if (data.symbol !== ticker) throw new Error("Binance returned a mismatched quote symbol");
    return parsePrice(side === "buy" ? data.askPrice : data.bidPrice);
  })().catch(() => Number.NaN);

  const [tttPrice, binancePrice] = await Promise.all([tttRequest, binanceRequest]);
  const validTtt = validPrice(tttPrice) ? tttPrice : Number.NaN;
  if (!validPrice(validTtt) && !validPrice(binancePrice)) {
    throw new Error("Neither TheTrueTrade nor Binance returned a valid top-of-book price");
  }
  // Exact ties intentionally choose Binance; otherwise choose the better executable side.
  const chooseBinance = validPrice(binancePrice) &&
    (!validPrice(validTtt) || (side === "buy" ? binancePrice <= validTtt : binancePrice >= validTtt));
  return {
    symbol,
    side,
    price: chooseBinance ? binancePrice : validTtt,
    source: chooseBinance ? "Binance USD-M Futures" : "TheTrueTrade",
    fetchedAt: now(),
    selectionRule: "best_top_of_book",
    ...(!validPrice(validTtt) ? { fallbackReason: "TheTrueTrade top-of-book quote unavailable" } : {}),
    ...(!validPrice(binancePrice) ? { fallbackReason: "Binance top-of-book quote unavailable" } : {}),
  };
}
