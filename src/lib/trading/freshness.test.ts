import {describe,expect,it} from "vitest";
import {assessCandleFreshness} from "./freshness";
import type {Candle} from "./types";
const candle=(t:number):Candle=>({t,o:100,h:101,l:99,c:100,v:1});
describe("closed candle freshness",()=>{
 it("accepts a recently closed candle",()=>{
  const r=assessCandleFreshness([candle(1_000)],60_000,121_000);
  expect(r.fresh).toBe(true);expect(r.ageMs).toBe(60_000);
 });
 it("blocks stale feeds",()=>{
  const r=assessCandleFreshness([candle(1_000)],60_000,200_001);
  expect(r.fresh).toBe(false);
 });
 it("blocks a candle that has not closed",()=>{
  expect(assessCandleFreshness([candle(1_000)],60_000,60_999).fresh).toBe(false);
 });
 it("fails closed for empty or invalid inputs",()=>{
  expect(assessCandleFreshness([],60_000).fresh).toBe(false);
  expect(assessCandleFreshness([candle(0)],0).fresh).toBe(false);
 });
});
