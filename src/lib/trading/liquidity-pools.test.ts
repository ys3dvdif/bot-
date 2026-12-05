import { describe, expect, it } from "vitest";
import { analyzeLiquidityPools } from "./liquidity-pools";
import type { Candle } from "./types";

function make(rows:number[][]):Candle[]{return rows.map(([o,h,l,c],i)=>({t:i*60_000,o:o!,h:h!,l:l!,c:c!,v:10}));}

describe("confirmed equal-high/low liquidity pools",()=>{
  it("clusters repeated confirmed highs and identifies a later sweep",()=>{
    const data=make([
      [9,10,8,9],[9,11,8,10],[9,12,8,11],[9,10,8,9],[9,10,8,9],
      [9,12.005,8,11],[9,10,8,9],[9,10,8,9],[9,13,8,12],[12,12.5,11,12],
    ]);
    const result=analyzeLiquidityPools(data,0.001);
    expect(result.buySide[0]?.touches).toBe(2);
    expect(result.buySide[0]?.swept).toBe(true);
  });
  it("fails closed on malformed OHLCV",()=>{
    const data=make([[9,10,8,9],[9,11,8,10],[9,10,8,9],[9,11,8,10],[9,10,8,9],[9,10,8,9]]);
    data[2]!.v=-1;
    expect(analyzeLiquidityPools(data).buySide).toEqual([]);
    expect(analyzeLiquidityPools(data).explanation).toMatch(/Invalid OHLCV/);
  });
});
