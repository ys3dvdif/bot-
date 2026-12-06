import { describe, expect, it } from "vitest";
import { evaluateConfluence } from "./confluence";
import type { Signal } from "./types";
import type { MarketStructure } from "./market-structure";
import type { PriceActionAnalysis } from "./price-action";
import type { LiquidityPoolsAnalysis } from "./liquidity-pools";
import type { FibonacciAnalysis } from "./fibonacci";
import type { IchimokuAnalysis } from "./ichimoku";
const signal=(side:Signal["side"],htfTrend:Signal["htfTrend"]="up"):Signal=>({side,score:80,reasons:[],price:100,stop:95,takeProfit:110,htfTrend});
const structure:MarketStructure={bias:"up",event:"BOS_UP",swingHigh:102,swingLow:95,swingHighAt:1,swingLowAt:2,explanation:"Bullish structure"};
const priceAction:PriceActionAnalysis={orderBlock:{side:"bullish",low:99,high:101,formedAt:1,ageCandles:2,definition:"test"},fairValueGap:null,explanation:"test"};
const pools:LiquidityPoolsAnalysis={buySide:[],sellSide:[],tolerancePct:0.001,explanation:"test"};
const fib:FibonacciAnalysis={direction:"up",swingLow:90,swingHigh:110,levels:[],explanation:"test"};
const ichi:IchimokuAnalysis={tenkan:102,kijun:101,senkouA:100,senkouB:99,chikouReference:98,price:100,trend:"bullish",explanation:"test"};
describe("confluence gate",()=>{
 it("keeps a base long only when multiple contexts agree and HTF confirms",()=>{
  const r=evaluateConfluence({signal:signal("long"),marketStructure:structure,priceAction,liquidityPools:pools,fibonacci:fib,ichimoku:ichi});
  expect(r.side).toBe("long");expect(r.agreementCount).toBeGreaterThanOrEqual(3);
 });
 it("never creates a trade from base NO_TRADE",()=>{
  const r=evaluateConfluence({signal:signal("none"),marketStructure:structure,priceAction,liquidityPools:pools,fibonacci:fib,ichimoku:ichi});
  expect(r.side).toBe("none");expect(r.reasons.join(" ")).toMatch(/base strategy/);
 });
 it("blocks when higher timeframe opposes base direction",()=>{
  const r=evaluateConfluence({signal:signal("long","down"),marketStructure:structure,priceAction,liquidityPools:pools,fibonacci:fib,ichimoku:ichi});
  expect(r.side).toBe("none");expect(r.reasons.join(" ")).toMatch(/higher timeframe/);
 });
 it("blocks when multiple directional contexts oppose base direction",()=>{
  const r=evaluateConfluence({signal:signal("long"),marketStructure:{...structure,bias:"down"},priceAction:{...priceAction,orderBlock:{...priceAction.orderBlock!,side:"bearish"}},liquidityPools:pools,fibonacci:{...fib,direction:"down"},ichimoku:{...ichi,trend:"bearish"}});
  expect(r.side).toBe("none");
 });
});
