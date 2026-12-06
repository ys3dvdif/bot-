import type { Candle } from "./types";

export type FeedFreshness = {
  fresh: boolean;
  latestOpenAt: number | null;
  latestCloseAt: number | null;
  ageMs: number | null;
  maxAgeMs: number;
  explanation: string;
};

/** Checks the age of the last fully closed candle against a timeframe-based limit. */
export function assessCandleFreshness(candles:Candle[],timeframeMs:number,now=Date.now(),maxIntervals=2):FeedFreshness {
  const maxAgeMs=Number.isFinite(timeframeMs)&&timeframeMs>0&&Number.isFinite(maxIntervals)&&maxIntervals>0
    ? timeframeMs*maxIntervals : 0;
  const unavailable=(explanation:string):FeedFreshness=>({fresh:false,latestOpenAt:null,latestCloseAt:null,ageMs:null,maxAgeMs,explanation});
  if(!Array.isArray(candles)||!Number.isFinite(timeframeMs)||timeframeMs<=0||!Number.isFinite(now)||now<0||
    !Number.isFinite(maxIntervals)||maxIntervals<=0||maxIntervals>10)
    return unavailable("Invalid freshness-check input");
  const last=candles.at(-1);
  if(!last||!Number.isFinite(last.t)||last.t<0)return unavailable("No valid closed candle is available");
  const latestCloseAt=last.t+timeframeMs;
  if(!Number.isFinite(latestCloseAt)||latestCloseAt>now)return unavailable("Latest candle has not closed yet");
  const ageMs=now-latestCloseAt;
  const fresh=ageMs<=maxAgeMs;
  return {fresh,latestOpenAt:last.t,latestCloseAt,ageMs,maxAgeMs,
    explanation:fresh?"Latest closed candle is within the configured freshness window":"Market feed is stale; new signal generation is blocked"};
}
