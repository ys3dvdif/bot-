import type { Candle } from "./types";

export type FibonacciAnalysis = {
  direction: "up" | "down" | "neutral";
  swingLow: number | null;
  swingHigh: number | null;
  levels: Array<{ ratio: number; price: number }>;
  explanation: string;
};

/** Retracement levels from the latest two chronologically alternating confirmed pivots. */
export function analyzeFibonacci(candles:Candle[],leftBars=2,rightBars=2):FibonacciAnalysis {
  const neutral=(explanation:string):FibonacciAnalysis=>({direction:"neutral",swingLow:null,swingHigh:null,levels:[],explanation});
  if(!Array.isArray(candles)||!Number.isInteger(leftBars)||!Number.isInteger(rightBars)||leftBars<1||rightBars<1||leftBars>20||rightBars>20)
    return neutral("Invalid candle input or pivot settings; Fibonacci analysis blocked");
  let previous=-1;
  for(const c of candles){
    if(!c||![c.t,c.o,c.h,c.l,c.c,c.v].every(Number.isFinite)||c.t<=previous||c.t<0||c.o<=0||c.l<=0||c.h<Math.max(c.o,c.c,c.l)||c.l>Math.min(c.o,c.c,c.h)||c.v<0)
      return neutral("Invalid OHLCV candle data; Fibonacci analysis blocked");
    previous=c.t;
  }
  type Pivot={index:number;kind:"high"|"low";price:number};
  const pivots:Pivot[]=[];
  for(let i=leftBars;i<candles.length-rightBars;i++){
    let hi=true,lo=true;
    for(let j=i-leftBars;j<=i+rightBars;j++){if(j===i)continue;if(candles[j]!.h>=candles[i]!.h)hi=false;if(candles[j]!.l<=candles[i]!.l)lo=false;}
    if(hi)pivots.push({index:i,kind:"high",price:candles[i]!.h});
    if(lo)pivots.push({index:i,kind:"low",price:candles[i]!.l});
  }
  const confirmed=pivots.filter(p=>p.index+rightBars<candles.length).sort((a,b)=>a.index-b.index);
  const alternating:Pivot[]=[];
  for(const p of confirmed){const last=alternating.at(-1);if(!last||last.kind!==p.kind)alternating.push(p);else if((p.kind==="high"&&p.price>last.price)||(p.kind==="low"&&p.price<last.price))alternating[alternating.length-1]=p;}
  if(alternating.length<2)return neutral("Not enough alternating confirmed swing pivots for Fibonacci levels");
  const a=alternating.at(-2)!,b=alternating.at(-1)!;
  if(a.kind===b.kind)return neutral("Latest confirmed pivots do not define an impulse leg");
  const low=a.kind==="low"?a.price:b.price,high=a.kind==="high"?a.price:b.price;
  if(!(high>low))return neutral("Invalid swing range; Fibonacci levels blocked");
  const direction=a.kind==="low"&&b.kind==="high"?"up":"down";
  const ratios=[0.236,0.382,0.5,0.618,0.786];
  const levels=ratios.map(ratio=>({ratio,price:direction==="up"?high-(high-low)*ratio:low+(high-low)*ratio}));
  return {direction,swingLow:low,swingHigh:high,levels,explanation:"Retracements use the latest alternating confirmed swing leg. Levels are reference zones, not standalone entries or targets."};
}
