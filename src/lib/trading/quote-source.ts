import { fetchTheTrueTradeContracts, fetchTheTrueTradeOrderBook } from "./thetruetrade";

const TIMEOUT_MS = 5_000;

export type QuoteSide = "buy" | "sell";
export type PreferredQuote = {
  symbol: string;
  side: QuoteSide;
  price: number;
  source: "TheTrueTrade";
  tickerId: string;
  fetchedAt: number;
  selectionRule: "thetruetrade_orderbook_best_level";
};

type FetchLike = typeof fetch;

function validPrice(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/**
 * Resolve a read-only quote exclusively from TheTrueTrade's documented public
 * contracts and order-book endpoints. Never substitute another exchange.
 */
export async function fetchPreferredQuote(
  symbol: string,
  options: { side?: QuoteSide; theTrueTradeFetcher?: FetchLike; now?: () => number } = {},
): Promise<PreferredQuote> {
  if (!/^[A-Z0-9]{2,20}\/[A-Z0-9]{2,10}$/.test(symbol)) throw new Error("Invalid quote symbol");
  const side = options.side ?? "buy";
  const tickerId = `${symbol.replace("/", "")}-PERP`;
  const fetcher = options.theTrueTradeFetcher ?? fetch;
  const contracts = await fetchTheTrueTradeContracts(fetcher);
  if (!contracts.some((contract) => contract.tickerId === tickerId)) {
    throw new Error(`TheTrueTrade contract ${tickerId} is not listed`);
  }
  const book = await fetchTheTrueTradeOrderBook(tickerId, fetcher);
  const levels = side === "buy" ? book.asks : book.bids;
  const prices = levels.map((level) => level.price).filter(validPrice);
  if (prices.length === 0) throw new Error("TheTrueTrade order book has no valid quote for the requested side");
  return {
    symbol,
    side,
    price: side === "buy" ? Math.min(...prices) : Math.max(...prices),
    source: "TheTrueTrade",
    tickerId,
    fetchedAt: (options.now ?? Date.now)(),
    selectionRule: "thetruetrade_orderbook_best_level",
  };
}
