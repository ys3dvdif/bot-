import { generateCandles } from "./trading/market";
import type { ExchangeAdapter } from "./trading/exchange";
import { TIMEFRAME_MS } from "./trading/types";

/** Paper adapter: synthetic data, simulated fills. Default and only enabled adapter. */
export function createPaperAdapter(): ExchangeAdapter {
  let n = 0;
  return {
    id: "paper",
    isPaper: true,
    async fetchOHLCV(symbol, tf, since, limit = 500) {
      const to = Date.now();
      const from = since ?? to - TIMEFRAME_MS[tf] * limit;
      return generateCandles(symbol, tf, from, to).slice(-limit);
    },
    async fetchBalance() {
      return { total: 10_000, free: 10_000, currency: "USDT" };
    },
    async createOrder(req) {
      n += 1;
      return { id: `paper-${Date.now()}-${n}`, status: "closed", filled: req.amount, average: req.price ?? null };
    },
    async cancelOrder() {},
    async setLeverage() {},
  };
}

/**
 * Live adapter placeholder. To connect Binance Futures later:
 *   1. bun add ccxt (verify it runs on the Cloudflare Workers runtime, or use a dedicated REST adapter)
 *   2. Set EXCHANGE_ID, EXCHANGE_API_KEY, EXCHANGE_API_SECRET (and optionally EXCHANGE_TESTNET=true) in Secrets
 *   3. Implement the methods below with `new ccxt[process.env.EXCHANGE_ID]({ apiKey, secret, options: { defaultType: "future" } })`
 * Secrets are read inside server handlers only and never returned to the browser.
 */
export function createLiveAdapter(): ExchangeAdapter {
  const notReady = async (): Promise<never> => {
    throw new Error("Live exchange adapter is not implemented. Paper trading only.");
  };
  return {
    id: process.env["EXCHANGE_ID"] ?? "unconfigured",
    isPaper: false,
    fetchOHLCV: notReady,
    fetchBalance: notReady,
    createOrder: notReady,
    cancelOrder: notReady,
    setLeverage: notReady,
  };
}

/** Flip to true only once createLiveAdapter is implemented and tested on testnet. */
const LIVE_ADAPTER_IMPLEMENTED: boolean = false;

export function credentialStatus() {
  const has = (k: string) => Boolean(process.env[k] && process.env[k]!.length > 0);
  const exchange = has("EXCHANGE_API_KEY") && has("EXCHANGE_API_SECRET");
  return {
    exchangeId: process.env["EXCHANGE_ID"] ?? null,
    exchangeKeySet: has("EXCHANGE_API_KEY"),
    exchangeSecretSet: has("EXCHANGE_API_SECRET"),
    testnet: process.env["EXCHANGE_TESTNET"] === "true",
    aiKeySet: has("LOVABLE_API_KEY"),
    // Live trading also requires the live adapter to be implemented and an explicit opt-in flag.
    liveTradingEnabled: LIVE_ADAPTER_IMPLEMENTED && exchange && process.env["LIVE_TRADING_ENABLED"] === "true",
  };
}