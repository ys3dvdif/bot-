import type { Candle } from "./types";

export type IchimokuAnalysis={
 tenkan:number|null;kijun:number|null;senkouA:number|null;senkouB:number|null;
 chikouReference:number|null;price:number|null;trend:"bullish"|"bearish"|"mixed"|"unavailable";
 explanation:string;
};
function midpoint(candles:Candle[],end:number,period:number):number|null{
 const start=end-period+1;if(start<0)return null;
 let high=-Infinity,low=Infinity;
 for(let i=start;i<=end;i++){high=Math.max(high,candles[i]!.h);low=Math.min(low,candles[i]!.l);}
 return Number.isFinite(high)&&Number.isFinite(low)?(high+low)/2:null;
}
/**
 * Cloud values are aligned to the current candle: the displayed current cloud
 * was calculated 26 periods earlier (the forward displacement is not future data).
 */
export function analyzeIchimoku(candles:Candle[]):IchimokuAnalysis{
 const unavailable=(explanation:string):IchimokuAnalysis=>({tenkan:null,kijun:null,senkouA:null,senkouB:null,chikouReference:null,price:null,trend:"unavailable",explanation});
 if(!Array.isArray(candles))return unavailable("Invalid candle collection");
 let prev=-1;
 for(const c of candles){
  if(!c||![c.t,c.o,c.h,c.l,c.c,c.v].every(Number.isFinite)||c.t<=prev||c.t<0||c.o<=0||c.l<=0||c.h<Math.max(c.o,c.c,c.l)||c.l>Math.min(c.o,c.c,c.h)||c.v<0)
   return unavailable("Invalid OHLCV candle data; Ichimoku analysis blocked");
  prev=c.t;
 }
 const i=candles.length-1,price=candles[i]?.c??null;
 if(i<77)return unavailable("At least 78 closed candles are required for a non-lookahead current-cloud reading");
 const tenkan=midpoint(candles,i,9),kijun=midpoint(candles,i,26);
 const priorTenkan=midpoint(candles,i-26,9),priorKijun=midpoint(candles,i-26,26);
 const senkouA=priorTenkan!==null&&priorKijun!==null?(priorTenkan+priorKijun)/2:null;
 const senkouB=midpoint(candles,i-26,52);
 const chikouReference=candles[i-26]!.c;
 if(tenkan===null||kijun===null||senkouA===null||senkouB===null)return unavailable("Ichimoku components are incomplete");
 const cloudTop=Math.max(senkouA,senkouB),cloudBottom=Math.min(senkouA,senkouB);
 const bullish=price!>cloudTop&&tenkan>kijun&&price!>chikouReference;
 const bearish=price!<cloudBottom&&tenkan<kijun&&price!<chikouReference;
 return {tenkan,kijun,senkouA,senkouB,chikouReference,price,trend:bullish?"bullish":bearish?"bearish":"mixed",
  explanation:"Tenkan 9, Kijun 26, Senkou B 52. Current cloud is aligned from values calculated 26 candles earlier; Chikou confirmation compares current close with the close 26 candles earlier."};
}
