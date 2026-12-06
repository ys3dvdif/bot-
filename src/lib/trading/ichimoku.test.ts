import {describe,expect,it} from "vitest";
import {analyzeIchimoku} from "./ichimoku";
import type {Candle} from "./types";
function trendData(n:number):Candle[]{return Array.from({length:n},(_,i)=>{const c=100+i;return {t:i*60_000,o:c-0.2,h:c+1,l:c-1,c,v:1};});}
describe("Ichimoku current-cloud alignment",()=>{
 it("returns finite current components with sufficient closed history",()=>{
  const result=analyzeIchimoku(trendData(100));
  expect(result.tenkan).not.toBeNull();expect(result.kijun).not.toBeNull();
  expect(result.senkouA).not.toBeNull();expect(result.senkouB).not.toBeNull();
  expect(result.trend).toBe("bullish");
 });
 it("does not fabricate a cloud from insufficient history",()=>{
  expect(analyzeIchimoku(trendData(77)).trend).toBe("unavailable");
 });
 it("fails closed on malformed candles",()=>{
  const data=trendData(90);data[80]!.c=Number.NaN;
  expect(analyzeIchimoku(data).trend).toBe("unavailable");
 });
});
