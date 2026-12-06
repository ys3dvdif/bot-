import { fetchTheTrueTradeContracts, fetchTheTrueTradeOrderBook } from "./thetruetrade";

const MAX_QUOTE_AGE_MS = 30_000;

export type QuoteSide = "buy" | "sell";
export type PreferredQuote = {
  symbol: string;
  side: QuoteSide;
  price: number;
  availableAmountAtBestPrice: number;
  source: "TheTrueTrade";
  tickerId: string;
  fetchedAt: number;
  ageMs: number;
  selectionRule: "thetruetrade_orderbook_best_level";
};

type FetchLike = typeof fetch;

function validPrice(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/** Resolve a fresh, read-only quote exclusively from TheTrueTrade's documented public feeds. */
export async function fetchPreferredQuote(
  symbol: string,
  options: { side?: QuoteSide; theTrueTradeFetcher?: FetchLike; now?: () => number } = {},
): Promise<PreferredQuote> {
  if (!/^[A-Z0-9]{2,20}\/[A-Z0-9]{2,10}$/.test(symbol)) throw new Error("Invalid quote symbol");
  const side = options.side ?? "buy";
  if (side !== "buy" && side !== "sell") throw new Error("Invalid quote side");
  const tickerId = `${symbol.replace("/", "")}-PERP`;
  const fetcher = options.theTrueTradeFetcher ?? fetch;
  const contracts = await fetchTheTrueTradeContracts(fetcher);
  if (!contracts.some((contract) => contract.tickerId === tickerId)) {
    throw new Error(`TheTrueTrade contract ${tickerId} is not listed`);
  }
  const now = (options.now ?? Date.now)();
  const book = await fetchTheTrueTradeOrderBook(tickerId, fetcher, now);
  const ageMs = now - book.timestamp;
  if (ageMs < 0 || ageMs > MAX_QUOTE_AGE_MS) {
    throw new Error("TheTrueTrade quote is older than the 30-second execution-reference limit");
  }
  const levels = side === "buy" ? book.asks : book.bids;
  const validLevels = levels.filter((level) => validPrice(level.price) &&
    Number.isFinite(level.amount) && level.amount > 0);
  if (validLevels.length === 0) throw new Error("TheTrueTrade order book has no valid quote for the requested side");
  const best = validLevels.reduce((chosen, level) =>
    side === "buy"
      ? (level.price < chosen.price ? level : chosen)
      : (level.price > chosen.price ? level : chosen),
  );
  return {
    symbol, side, price: best.price, availableAmountAtBestPrice: best.amount,
    source: "TheTrueTrade", tickerId, fetchedAt: book.timestamp, ageMs,
    selectionRule: "thetruetrade_orderbook_best_level",
  };
}
