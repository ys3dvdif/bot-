import {describe,expect,it} from "vitest";
import {analyzeFibonacci} from "./fibonacci";
import type {Candle} from "./types";
function make(rows:number[][]):Candle[]{return rows.map(([o,h,l,c],i)=>({t:i*60_000,o:o!,h:h!,l:l!,c:c!,v:1}));}
describe("confirmed-swing Fibonacci",()=>{
 it("calculates retracements for the latest confirmed upswing",()=>{
  const data=make([[9,10,8,9],[10,12,9,11],[10,11,9,10],[9,10,7,8],[8,10,8,9],[10,14,9,13],[12,13,10,11],[11,12,10,11],[11,12,10,11]]);
  const result=analyzeFibonacci(data);
  expect(result.direction).toBe("up");
  expect(result.swingLow).toBe(7);
  expect(result.swingHigh).toBe(14);
  expect(result.levels.find(x=>x.ratio===0.5)?.price).toBe(10.5);
 });
 it("returns neutral for malformed data",()=>{
  const data=make([[9,10,8,9],[9,11,8,10],[9,10,8,9],[9,11,8,10],[9,10,8,9]]);
  data[1]!.h=Number.NaN;
  expect(analyzeFibonacci(data).direction).toBe("neutral");
 });
});
