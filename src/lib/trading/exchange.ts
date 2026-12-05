import type { Candle, Side, Timeframe } from "./types";

/**
 * Exchange adapter contract, shaped after CCXT's unified API (fetchOHLCV, fetchBalance,
 * createOrder, fetchPositions, cancelOrder) so a CCXT-backed or dedicated adapter
 * (e.g. Binance USDⓈ-M Futures) can drop in later. Implementations run server-side only.
 */
export interface ExchangeAdapter {
  readonly id: string;
  readonly isPaper: boolean;
  fetchOHLCV(symbol: string, timeframe: Timeframe, since?: number, limit?: number): Promise<Candle[]>;
  fetchBalance(): Promise<{ total: number; free: number; currency: string }>;
  createOrder(req: {
    symbol: string;
    type: "market" | "limit";
    side: Side;
    amount: number;
    price?: number;
    params?: { leverage?: number; stopLoss?: number; takeProfit?: number; reduceOnly?: boolean };
  }): Promise<{ id: string; status: "open" | "closed" | "rejected"; filled: number; average: number | null; raw?: unknown }>;
  cancelOrder(id: string, symbol: string): Promise<void>;
  setLeverage(leverage: number, symbol: string): Promise<void>;
}