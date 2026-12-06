export type PaperMarketDataSource = "synthetic" | "thetruetrade";

/** Prevent automated strategy decisions from being presented as exchange-backed when candles are synthetic. */
export function getPaperBotStartBlockReason(source: PaperMarketDataSource): string | null {
  if (source === "synthetic") {
    return "Automatic paper signals are disabled: dashboard candles are synthetic, not TheTrueTrade market data. The bot can be enabled after a verified TheTrueTrade candle feed is connected.";
  }
  return null;
}
