import { describe, expect, it } from "vitest";
import { rankCandidateResearchPriorities } from "./candidate-prioritizer";
import { createStrategyRegistry, addStrategyCandidate } from "./strategy-registry";
import { generateStrategyCandidates } from "./candidate-generator";
import { DEFAULT_STRATEGY } from "./types";
import { summarizeEvaluationRun } from "./evaluation-history";
import type { CandidateEvaluation } from "./walk-forward";
function evaluation(candidateId: string, improvement: number, promoted = improvement > 0): CandidateEvaluation {
 return { candidateId, eligible: promoted, promoted, reason: promoted ? "passed" : "rejected", totalTrades: 12,
 medianReturnImprovementPct: improvement, worstDrawdownPct: 4, positiveReturnFolds: 2, worstFoldReturnImprovementPct: -1,
 minimumPositiveReturnFolds: 2, maximumFoldUnderperformancePct: 5, regimesCovered: 3, minimumDistinctRegimes: 2,
 folds: [1,2,3].map(index => ({ index, startAt:index*1000, endAt:index*2000, regime:(["trend_up","range","trend_down"] as const)[index-1]!,
 baseline:{totalReturnPct:1,maxDrawdownPct:3,performance:{expectancy:0.2},trades:[{} as never]},
 candidate:{totalReturnPct:1+improvement*index,maxDrawdownPct:4,performance:{expectancy:0.4+improvement*index},trades:[{} as never]} })) };
}
function run(id:string,at:number,label:string,result:CandidateEvaluation) {
 return summarizeEvaluationRun({ id,createdAt:at,dataLabel:label,
 candles:Array.from({length:100},(_,index)=>{const offset=label.charCodeAt(0)%7;const open=100+offset;return {t:index*60000,o:open,h:open+2,l:open-1,c:open+1,v:10+offset};}),
 baselineProfileId:"baseline-v1",evaluations:[result],
 policy:{initialCapital:10000,positionPct:10,leverage:1,feePct:0.04,slippagePct:0.02,maintenanceMarginPct:0.5,liquidationFeePct:0.5,
 folds:3,testFraction:0.3,minimumTradesPerFold:3,minimumReturnImprovementPct:0.1,maximumDrawdownPct:15,
 minimumPositiveReturnFolds:2,maximumFoldUnderperformancePct:5,minimumDistinctRegimes:2} });
}
describe("candidate research prioritization",()=>{
 it("uses only same-parent, same-parameter, same-direction evidence from independent contexts",()=>{
  const base=createStrategyRegistry(DEFAULT_STRATEGY,1);
  const siblings=generateStrategyCandidates(base).candidates.filter(item=>item.changedField==="minScore");
  const low=siblings.find(item=>item.params.minScore<DEFAULT_STRATEGY.minScore)!;
  const high=siblings.find(item=>item.params.minScore>DEFAULT_STRATEGY.minScore)!;
  let registry=addStrategyCandidate(base,low.id,low.params,2);
  registry=addStrategyCandidate(registry,high.id,high.params,3);
  const pending=[
   {id:"pending-low",version:registry.nextVersion,parentId:registry.activeProfileId,createdAt:4,status:"candidate" as const,params:{...DEFAULT_STRATEGY,minScore:DEFAULT_STRATEGY.minScore-10},evaluation:null},
   {id:"pending-high",version:registry.nextVersion+1,parentId:registry.activeProfileId,createdAt:4,status:"candidate" as const,params:{...DEFAULT_STRATEGY,minScore:DEFAULT_STRATEGY.minScore+10},evaluation:null}
  ];
  const runs=[run("r1",10,"btc.csv",evaluation(low.id,0.8)),run("r2",20,"eth.csv",evaluation(low.id,0.6)),
   run("r3",30,"sol.csv",evaluation(high.id,-0.4,false)),run("r4",40,"xrp.csv",evaluation(high.id,-0.2,false))];
  const ranked=rankCandidateResearchPriorities(pending,runs,[...registry.profiles,...pending]);
  const lowRank=ranked.find(item=>item.changedField==="minScore"&&item.direction==="lower");
  const highRank=ranked.find(item=>item.changedField==="minScore"&&item.direction==="higher");
  expect(lowRank).toMatchObject({evidence:"supported",supportingProfiles:1,distinctContexts:2});
  expect(lowRank?.regimeBreakdown.trend_up).toMatchObject({evidence:"supported",distinctContexts:2});
  expect(lowRank?.regimeBreakdown.trend_up.averageReturnImprovementPct).toBeCloseTo(0.7,10);
  expect(lowRank?.regimeBreakdown.range.averageReturnImprovementPct).toBeCloseTo(1.4,10);
  expect(lowRank?.regimeBreakdown.trend_down.averageReturnImprovementPct).toBeCloseTo(2.1,10);
  expect(lowRank?.regimeBreakdown.high_volatility).toMatchObject({evidence:"insufficient",distinctContexts:0,averageReturnImprovementPct:null});
  expect(highRank?.evidence).toBe("supported");
  expect(highRank?.averageReturnImprovementPct).toBeCloseTo(-0.3,10);
  expect(ranked[0]?.direction).toBe("lower");
 });
 it("does not score a family with insufficient independent profiles",()=>{
  const registry=createStrategyRegistry(DEFAULT_STRATEGY,1);
  const generated=generateStrategyCandidates(registry).candidates.map((item,index)=>({id:item.id,version:index+2,parentId:registry.activeProfileId,
   createdAt:2,status:"candidate" as const,params:item.params,evaluation:null}));
  const ranked=rankCandidateResearchPriorities(generated,[],[...registry.profiles,...generated]);
  expect(ranked.every(item=>item.evidence==="insufficient"&&item.priorityScore===null)).toBe(true);
 });
 it("rejects unsafe evidence thresholds",()=>{expect(()=>rankCandidateResearchPriorities([],[],[],0)).toThrow(/supporting profiles/);});
});
