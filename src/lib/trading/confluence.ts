import type { Signal } from "./types";
import type { MarketStructure } from "./market-structure";
import type { PriceActionAnalysis } from "./price-action";
import type { LiquidityPoolsAnalysis } from "./liquidity-pools";
import type { FibonacciAnalysis } from "./fibonacci";
import type { IchimokuAnalysis } from "./ichimoku";

export type ConfluenceComponent = {
  name: string;
  direction: "bullish" | "bearish" | "neutral" | "unavailable";
  weight: number;
  contribution: number;
  note: string;
};
export type ConfluenceAnalysis = {
  side: Signal["side"];
  score: number;
  agreementCount: number;
  conflictCount: number;
  components: ConfluenceComponent[];
  reasons: string[];
  explanation: string;
};
type Inputs = {
  signal: Signal; marketStructure: MarketStructure; priceAction: PriceActionAnalysis;
  liquidityPools: LiquidityPoolsAnalysis; fibonacci: FibonacciAnalysis; ichimoku: IchimokuAnalysis;
};

/** Conservative gate: may block the base signal, never create a trade from NO_TRADE. */
export function evaluateConfluence(input: Inputs): ConfluenceAnalysis {
  const { signal, marketStructure, priceAction, liquidityPools, fibonacci, ichimoku } = input;
  const components: ConfluenceComponent[] = [];
  const add = (name: string, direction: ConfluenceComponent["direction"], weight: number, note: string) => {
    components.push({ name, direction, weight, contribution: direction === "bullish" ? weight : direction === "bearish" ? -weight : 0, note });
  };
  add("Base strategy", signal.side === "long" ? "bullish" : signal.side === "short" ? "bearish" : "neutral", 3, signal.side === "none" ? "Base strategy did not approve a direction" : "Deterministic indicator strategy");
  add("Higher timeframe", signal.htfTrend === "up" ? "bullish" : signal.htfTrend === "down" ? "bearish" : "neutral", 2, `Higher timeframe trend: ${signal.htfTrend}`);
  add("Market structure", marketStructure.bias === "up" ? "bullish" : marketStructure.bias === "down" ? "bearish" : "neutral", 2, marketStructure.explanation);
  const price = signal.price;
  const nearZone = (zone: { low: number; high: number } | null) => zone !== null && Number.isFinite(price) && price > 0 && price >= zone.low * 0.995 && price <= zone.high * 1.005;
  const obDirection = nearZone(priceAction.orderBlock) ? (priceAction.orderBlock!.side === "bullish" ? "bullish" : "bearish") : "neutral";
  add("Order block", obDirection, 1.25, obDirection === "neutral" ? "No order-block zone near latest close" : "Latest close is inside/near the heuristic order-block zone");
  const fvgDirection = nearZone(priceAction.fairValueGap) ? (priceAction.fairValueGap!.side === "bullish" ? "bullish" : "bearish") : "neutral";
  add("Fair value gap", fvgDirection, 1.25, fvgDirection === "neutral" ? "No unfilled FVG near latest close" : "Latest close is inside/near an unfilled heuristic FVG");
  add("Ichimoku", ichimoku.trend === "bullish" ? "bullish" : ichimoku.trend === "bearish" ? "bearish" : "neutral", 2, `Ichimoku trend: ${ichimoku.trend}`);
  add("Fibonacci impulse", fibonacci.direction === "up" ? "bullish" : fibonacci.direction === "down" ? "bearish" : "neutral", 0.75, `Last confirmed impulse: ${fibonacci.direction}`);
  // Liquidity pools are deliberately contextual only: a cluster/sweep alone has no reliable directional meaning.
  void liquidityPools;
  const totalWeight = components.reduce((sum, c) => sum + c.weight, 0);
  const raw = components.reduce((sum, c) => sum + c.contribution, 0) / totalWeight;
  const score = Math.round(Math.abs(raw) * 100);
  const direction = raw > 0 ? "long" : raw < 0 ? "short" : "none";
  const votes = components.filter(c => c.direction !== "neutral" && c.direction !== "unavailable");
  const agreementCount = votes.filter(c => (signal.side === "long" && c.direction === "bullish") || (signal.side === "short" && c.direction === "bearish")).length;
  const conflictCount = votes.filter(c => (signal.side === "long" && c.direction === "bearish") || (signal.side === "short" && c.direction === "bullish")).length;
  const reasons: string[] = [];
  if (signal.side === "none") reasons.push("NO_TRADE: the base strategy has not approved a direction");
  if (signal.side !== "none" && direction !== signal.side) reasons.push("NO_TRADE: combined directional evidence conflicts with the base strategy");
  if (signal.side !== "none" && score < 35) reasons.push("NO_TRADE: confluence strength is below the minimum research threshold");
  if (signal.side !== "none" && agreementCount < 3) reasons.push("NO_TRADE: fewer than three components support the base direction");
  if (signal.side !== "none" && conflictCount >= 2) reasons.push("NO_TRADE: two or more components directly oppose the base direction");
  if (signal.side !== "none" && signal.htfTrend !== (signal.side === "long" ? "up" : "down")) reasons.push("NO_TRADE: higher timeframe is not aligned");
  const blocked = reasons.length > 0;
  const side: Signal["side"] = blocked ? "none" : signal.side;
  if (!blocked) reasons.push(`Confluence gate passed: ${agreementCount} supporting components, ${conflictCount} opposing components`);
  return { side, score, agreementCount, conflictCount, components, reasons, explanation: "Confluence is a conservative rule gate, not a calibrated probability or proof of edge. Liquidity pools are contextual and do not vote directionally." };
}
