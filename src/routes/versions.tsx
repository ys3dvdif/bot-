import { useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { CheckCircle2, Clock3, GitBranch, RotateCcw, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/app/Panel";
import { useTrading } from "@/lib/trading/store";
import { parseHistoricalCandlesCsv } from "@/lib/trading/historical-csv";
import { evaluateStrategyCandidate, type CandidateEvaluation } from "@/lib/trading/walk-forward";
import { runBacktest } from "@/lib/trading/backtest";
import { analyzeTradeOutcomes, buildDiagnosticInsights, type TradeDiagnostics, type TradeGroupStats, type DiagnosticInsight } from "@/lib/trading/trade-diagnostics";
import type { Candle } from "@/lib/trading/types";
import { analyzeHistoricalDataQuality, type HistoricalDataQuality } from "@/lib/trading/data-quality";
import {
  appendEvaluationRun, EVALUATION_HISTORY_KEY, parseEvaluationHistory,
  serializeEvaluationHistory, summarizeEvaluationRun, type HistoricalEvaluationRun,
} from "@/lib/trading/evaluation-history";
import { findRepeatedlyRejectedCandidates, summarizeCandidateResearchMemory } from "@/lib/trading/research-memory";
import { rankCandidateResearchPriorities } from "@/lib/trading/candidate-prioritizer";

export const Route = createFileRoute("/versions")({
  head: () => ({ meta: [
    { title: "Strategy Versions — Yaqoobi AI Trading Bot" },
    { name: "description", content: "Review immutable strategy versions and paper-only validation status." },
  ] }),
  component: Page,
});

function Page() {
  const { state, startStrategyTrial, completeStrategyTrial, generateStrategyCandidates, recordStrategyEvaluation } = useTrading();
  const [historicalCandles, setHistoricalCandles] = useState<Candle[]>([]);
  const [dataLabel, setDataLabel] = useState("");
  const [dataError, setDataError] = useState("");
  const [dataQuality, setDataQuality] = useState<HistoricalDataQuality | null>(null);
  const [evaluating, setEvaluating] = useState(false);
  const [evaluationMessage, setEvaluationMessage] = useState("");
  const [tradeDiagnostics, setTradeDiagnostics] = useState<TradeDiagnostics | null>(null);
  const [diagnosticInsights, setDiagnosticInsights] = useState<DiagnosticInsight[]>([]);
  const [diagnosticMessage, setDiagnosticMessage] = useState("");
  const [evaluationHistory, setEvaluationHistory] = useState<HistoricalEvaluationRun[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      return parseEvaluationHistory(window.localStorage.getItem(EVALUATION_HISTORY_KEY));
    } catch {
      return [];
    }
  });
  const registry = state.strategyRegistry;
  useEffect(() => {
    try {
      window.localStorage.setItem(EVALUATION_HISTORY_KEY, serializeEvaluationHistory(evaluationHistory));
    } catch {
      setDataError("Could not save evaluation history in this browser. Free browser storage space and try again.");
    }
  }, [evaluationHistory]);
  const active = registry.profiles.find((profile) => profile.id === registry.activeProfileId);
  const trial = registry.trialProfileId
    ? registry.profiles.find((profile) => profile.id === registry.trialProfileId)
    : undefined;
  const previous = registry.previousProfileId
    ? registry.profiles.find((profile) => profile.id === registry.previousProfileId)
    : undefined;
  const researchMemory = summarizeCandidateResearchMemory(evaluationHistory);
  const repeatedlyRejected = findRepeatedlyRejectedCandidates(evaluationHistory, registry.profiles);
  const rejectedSignatures = repeatedlyRejected.map((item) => item.signature);
  const pendingResearchPriorities = rankCandidateResearchPriorities(
    registry.profiles.filter((profile) => profile.status === "candidate"),
    evaluationHistory,
    registry.profiles,
  );
  async function importHistoricalCsv(file?: File) {
    setDataError("");
    setEvaluationMessage("");
    setTradeDiagnostics(null);
    setDiagnosticInsights([]);
    setDiagnosticMessage("");
    if (!file) return;
    try {
      if (file.size > 15 * 1024 * 1024) throw new Error("CSV file must be 15 MB or smaller.");
      const parsed = parseHistoricalCandlesCsv(await file.text());
      const quality = analyzeHistoricalDataQuality(parsed);
      setHistoricalCandles(parsed);
      setDataQuality(quality);
      setDataLabel(file.name);
    } catch (error) {
      setHistoricalCandles([]);
      setDataQuality(null);
      setDataLabel("");
      setDataError(error instanceof Error ? error.message : "Could not read historical candle file.");
    }
  }

  function analyzeActiveStrategyTrades() {
    if (!active || !historicalCandles.length || !dataQuality?.usable) return;
    setTradeDiagnostics(null);
    setDiagnosticMessage("");
    try {
      const result = runBacktest(historicalCandles, active.params, {
        initialCapital: 10_000, positionPct: 10, leverage: 1, feePct: 0.04,
        slippagePct: 0.02, maintenanceMarginPct: 0.5, liquidationFeePct: 0.5,
      });
      const diagnostics = analyzeTradeOutcomes(result.trades, historicalCandles);
      setTradeDiagnostics(diagnostics);
      setDiagnosticInsights(buildDiagnosticInsights(diagnostics.byRegimeAndSide));
      setDiagnosticMessage("Historical analysis completed for " + result.trades.length + " closed trades. This is retrospective attribution, not a prediction or guarantee.");
    } catch (error) {
      setDiagnosticMessage(error instanceof Error ? error.message : "Could not analyze historical trade outcomes.");
    }
  }

  function evaluatePendingCandidates() {
    const baseline = registry.profiles.find((profile) => profile.id === registry.activeProfileId);
    const pending = registry.profiles.filter((profile) => profile.status === "candidate");
    if (!baseline || !historicalCandles.length || !pending.length || trial || !dataQuality?.usable) return;
    setEvaluating(true);
    setDataError("");
    let passed = 0;
    let rejected = 0;
    const completedEvaluations: CandidateEvaluation[] = [];
    const failures: string[] = [];
    try {
      const config = { initialCapital: 10_000, positionPct: 10, leverage: 1, feePct: 0.04, slippagePct: 0.02, maintenanceMarginPct: 0.5, liquidationFeePct: 0.5 };
      const validation = { folds: 3, testFraction: 0.3, minimumTradesPerFold: 3, minimumReturnImprovementPct: 0.1, maximumDrawdownPct: 15, minimumPositiveReturnFolds: 2, maximumFoldUnderperformancePct: 5, minimumDistinctRegimes: 2 };
      for (const profile of pending) {
        try {
          const evaluation = evaluateStrategyCandidate(historicalCandles, baseline.params, { id: profile.id, params: profile.params }, config, validation);
          recordStrategyEvaluation(profile.id, evaluation);
          completedEvaluations.push(evaluation);
          if (evaluation.promoted && evaluation.eligible) passed++; else rejected++;
        } catch (error) {
          failures.push(profile.id + ": " + (error instanceof Error ? error.message : "evaluation failed"));
        }
      }
      if (completedEvaluations.length) {
        const createdAt = Date.now();
        const run = summarizeEvaluationRun({
          id: "evaluation-" + createdAt,
          createdAt,
          dataLabel,
          candles: historicalCandles,
          baselineProfileId: baseline.id,
          evaluations: completedEvaluations,
          policy: { ...config, ...validation },
        });
        setEvaluationHistory((current) => appendEvaluationRun(current, run));
      }
      const completed = completedEvaluations.length;
      setEvaluationMessage("Evaluation finished: " + completed + " of " + pending.length + " candidates completed; " + passed + " passed, " + rejected + " rejected, " + failures.length + " failed. " + (failures.length ? failures.join(" | ") : "Review each result before approving a paper trial."));
    } catch (error) {
      setDataError(error instanceof Error ? error.message : "Historical evaluation failed.");
    } finally {
      setEvaluating(false);
    }
  }
  const tradesInTrial = Math.max(0, state.trades.length - state.trialStartTradeCount);
  const trialPnl = state.trades.slice(0, tradesInTrial).reduce((sum, trade) => sum + trade.pnl, 0);
  const expectancy = tradesInTrial ? trialPnl / tradesInTrial : null;

  return (
    <div className="space-y-4">
      <Panel title="Strategy version control">
        <div className="mb-4 flex items-start gap-2 rounded-lg border border-border bg-muted/20 p-3 text-xs text-muted-foreground">
          <GitBranch className="mt-0.5 h-4 w-4 shrink-0" />
          <p>Every manual strategy edit creates a new immutable version. Candidate profiles must pass chronological walk-forward validation before a paper-only trial can start. No version here can enable live execution.</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Metric label="Active version" value={active?.id ?? "Unavailable"} />
          <Metric label="Total versions" value={String(registry.profiles.length)} />
          <Metric label="Next version number" value={String(registry.nextVersion)} />
        </div>
        <p className="mt-3 text-sm text-muted-foreground">{registry.lastDecision}</p>
      </Panel>

      <Panel title="Candidate generation">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="max-w-2xl">
            <p className="text-sm">Generate up to 12 deterministic, one-parameter strategy variations around the active profile. Existing parameter sets are skipped; generation does not evaluate or activate candidates.</p>
            <p className="mt-1 text-xs text-muted-foreground">Candidates remain pending until validated against chronological historical candles. Synthetic paper-feed results are not used as proof of strategy quality.</p>
          </div>
          <Button onClick={() => generateStrategyCandidates(rejectedSignatures)} disabled={!!trial}>
            <GitBranch className="mr-2 h-4 w-4" /> Generate candidates
          </Button>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">Candidate generation excludes exact parameter profiles rejected in at least two distinct historical data/policy contexts without a recorded pass. A single rejection is not enough to suppress a profile.</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <Metric label="Awaiting evaluation" value={String(registry.profiles.filter((profile) => profile.status === "candidate").length)} />
          <Metric label="Passed evaluation" value={String(registry.profiles.filter((profile) => profile.status === "eligible").length)} />
          <Metric label="Rejected / retired" value={String(registry.profiles.filter((profile) => profile.status === "retired" && profile.evaluation).length)} />
        </div>
      </Panel>

      <Panel title="Research-based candidate priority">
        {pendingResearchPriorities.length ? (
          <div className="space-y-2">
            {pendingResearchPriorities.map((item, index) => (
              <div key={item.candidateId} className="rounded-lg border border-border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold">#{index + 1} · {item.candidateId}</p>
                  <span className="text-xs text-muted-foreground">{item.evidence === "supported" ? "Historical evidence available" : "Insufficient evidence"}</span>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {item.changedField ?? "Unclassified parameter"} · {item.direction} · {item.supportingProfiles} related profiles · {item.distinctContexts} distinct data/policy contexts
                </p>
                {item.evidence === "supported" ? (
                  <p className="mt-1 text-xs text-muted-foreground">
                    Average historical median return change: {item.averageReturnImprovementPct!.toFixed(2)}% · Historical pass rate: {item.passRatePct!.toFixed(1)}%
                  </p>
                ) : (
                  <p className="mt-1 text-xs text-muted-foreground">Neutral ordering only; no reliable sibling evidence is available yet.</p>
                )}
                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  {Object.values(item.regimeBreakdown).map((regime) => (
                    <div key={regime.regime} className="rounded-md bg-muted/30 p-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium">{regime.regime.replaceAll("_", " ")}</span>
                        <span className="text-muted-foreground">{regime.evidence === "supported" ? "Evidence available" : "Insufficient sample"}</span>
                      </div>
                      <p className="mt-1 text-muted-foreground">
                        {regime.supportingProfiles} profiles · {regime.distinctContexts} independent contexts · {regime.candidateTrades} candidate trades
                      </p>
                      {regime.evidence === "supported" ? (
                        <p className="mt-1 text-muted-foreground">
                          Average return Δ {regime.averageReturnImprovementPct!.toFixed(2)}% · Expectancy Δ {regime.averageExpectancyChange!.toFixed(4)} · Worst DD {regime.worstCandidateDrawdownPct!.toFixed(2)}%
                        </p>
                      ) : (
                        <p className="mt-1 text-muted-foreground">No regime-specific conclusion until at least two independent data/policy contexts are available.</p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : <p className="text-sm text-muted-foreground">Generate candidates to see their research priority.</p>}
        <p className="mt-2 text-xs text-muted-foreground">Ranking is descriptive, based on previously evaluated one-parameter siblings with the same parent and direction. It is not a predicted win rate, does not alter evaluation gates, and never activates a strategy.</p>
      </Panel>

      <Panel title="Historical candidate evaluation">
        <div className="space-y-3">
          <p className="text-sm">Import an OHLCV CSV file containing timestamp, open, high, low, close and volume. The evaluator uses chronological walk-forward folds, transaction costs and the active profile as its baseline.</p>
          <p className="text-xs text-muted-foreground">Use a trusted historical export. The file source is not inferred or verified by the bot. This import runs locally in your browser; it does not send the file to an exchange. At least 100 candles are required.</p>
          <input type="file" accept=".csv,text/csv" disabled={evaluating} onChange={(event) => void importHistoricalCsv(event.currentTarget.files?.[0])} className="block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-2 file:text-sm file:font-medium" />
          {dataLabel && <p className="text-xs text-muted-foreground">Loaded: {dataLabel} · {historicalCandles.length.toLocaleString()} candles · {new Date(historicalCandles[0]!.t).toLocaleString()} to {new Date(historicalCandles[historicalCandles.length - 1]!.t).toLocaleString()}</p>}
          {dataQuality && (
            <div className="rounded-lg border border-border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-semibold">Historical data quality</p>
                <span className={`rounded-md px-2 py-1 text-xs font-semibold ${dataQuality.usable ? "bg-profit/15 text-profit" : "bg-loss/15 text-loss"}`}>{dataQuality.usable ? "QUALITY GATE PASSED" : "REVIEW REQUIRED"}</span>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2 text-xs text-muted-foreground sm:grid-cols-3">
                <span>Inferred interval: {(dataQuality.inferredIntervalMs / 60_000).toFixed(2)} min</span>
                <span>Interval consistency: {dataQuality.intervalConsistencyPct.toFixed(1)}%</span>
                <span>Timestamp gaps: {dataQuality.gapCount}</span>
                <span>Flat candles: {dataQuality.flatCandleCount}</span>
                <span>Zero-volume candles: {dataQuality.zeroVolumeCount}</span>
                <span>Extreme returns: {dataQuality.extremeReturnCount}</span>
              </div>
              {dataQuality.warnings.length > 0 && <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-muted-foreground">{dataQuality.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>}
              <p className="mt-2 text-xs text-muted-foreground">Diagnostics do not repair or remove data. Review warnings against the original trusted source before proceeding.</p>
            </div>
          )}
          {dataError && <p role="alert" className="text-sm text-destructive">{dataError}</p>}
          {evaluationMessage && <p role="status" className="text-sm text-muted-foreground">{evaluationMessage}</p>}
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={evaluatePendingCandidates} disabled={!historicalCandles.length || !dataQuality?.usable || !registry.profiles.some((profile) => profile.status === "candidate") || !!trial || evaluating}>
              {evaluating ? "Evaluating candidates…" : "Evaluate pending candidates"}
            </Button>
            <span className="text-xs text-muted-foreground">3 chronological folds · at least 2 distinct market regimes · at least 2 positive folds · max 5% weak-fold underperformance · 15% max drawdown</span>
          </div>
        </div>
      </Panel>
      <Panel title="Learning diagnostics — active strategy">
        <div className="space-y-3">
          <p className="text-sm">Run the active strategy over the imported historical candles, then inspect where its closed trades performed well or poorly. Every trade is attributed using only candles available at its entry time.</p>
          <Button onClick={analyzeActiveStrategyTrades} disabled={!active || !historicalCandles.length || !dataQuality?.usable || evaluating}>
            Analyze active strategy outcomes
          </Button>
          {diagnosticMessage && <p role="status" className="text-xs text-muted-foreground">{diagnosticMessage}</p>}
          {tradeDiagnostics && (
            <>
              <div className="grid gap-3 sm:grid-cols-3">
                <Metric label="Closed trades" value={String(tradeDiagnostics.totalTrades)} />
                <Metric label="Regime classified" value={String(tradeDiagnostics.classifiedTrades)} />
                <Metric label="Insufficient entry history" value={String(tradeDiagnostics.unclassifiedTrades)} />
              </div>
              <DiagnosticInsights insights={diagnosticInsights} />
              <DiagnosticTable title="Results by regime and direction" rows={tradeDiagnostics.byRegimeAndSide} />
              <DiagnosticTable title="Results by market regime" rows={tradeDiagnostics.byRegime} />
              <DiagnosticTable title="Results by direction" rows={tradeDiagnostics.bySide} />
              <DiagnosticTable title="Results by exit reason" rows={tradeDiagnostics.byExitReason} />
              <p className="text-xs text-muted-foreground">Diagnostics are descriptive, not learned probabilities. Small samples can be misleading; no strategy settings are changed automatically. Imported CSV provenance is not independently verified.</p>
            </>
          )}
        </div>
      </Panel>
      <Panel title="Repeatedly rejected profiles — generation guard">
        {repeatedlyRejected.length ? (
          <div className="space-y-2">
            {repeatedlyRejected.map((item) => (
              <div key={item.signature} className="rounded-lg border border-border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold">{item.candidateId}</p>
                  <span className="text-xs text-muted-foreground">{item.rejectedContexts} independent rejection contexts</span>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">{item.latestReason}</p>
              </div>
            ))}
          </div>
        ) : <p className="text-sm text-muted-foreground">No profile has met the repeated-rejection threshold. Candidate generation is not suppressing any profile based on research memory.</p>}
        <p className="mt-2 text-xs text-muted-foreground">This guard is deterministic and auditable, not a predictive model. A later pass on the same parameter profile removes it from the suppression list.</p>
      </Panel>
      <Panel title="Research memory — repeated candidate evidence">
        <p className="mb-3 text-xs text-muted-foreground">This view aggregates archived walk-forward outcomes by immutable candidate ID. It remembers prior passes and rejections across the last 30 saved runs in this browser; it counts distinct data windows and policy variants separately; repeating the same dataset and policy does not create independent evidence.</p>
        {researchMemory.length ? (
          <div className="space-y-2">
            {researchMemory.slice(0, 12).map((item) => (
              <div key={item.candidateId} className="rounded-lg border border-border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold">{item.candidateId}</p>
                  <span className="text-xs text-muted-foreground">{item.evaluations} evaluations · {item.distinctContexts} distinct data/policy contexts · {item.rejectedContexts} rejected contexts</span>
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2 text-xs text-muted-foreground sm:grid-cols-4">
                  <span>Passed: {item.passed}</span>
                  <span>Rejected: {item.rejected}</span>
                  <span>Distinct rejection contexts: {item.rejectedContexts}</span>
                  <span>Average median return Δ: {item.averageReturnImprovementPct.toFixed(2)}%</span>
                  <span>Worst drawdown: {item.worstDrawdownPct.toFixed(2)}%</span>
                </div>
                <p className="mt-2 text-xs text-muted-foreground">Latest: {new Date(item.latestAt).toLocaleString()} · {item.latestReason}</p>
              </div>
            ))}
          </div>
        ) : <p className="text-sm text-muted-foreground">No archived candidate evidence yet. Run a historical walk-forward evaluation to begin building research memory.</p>}
      </Panel>
      <Panel title="Saved evaluation history">
        <p className="mb-3 text-xs text-muted-foreground">Up to 30 recent runs are saved in this browser. Only dataset metadata and fold-level metrics are retained; raw candles and individual trades are not stored. File names do not verify data provenance.</p>
        {evaluationHistory.length ? (
          <div className="space-y-3">
            {evaluationHistory.map((run) => (
              <div key={run.id} className="rounded-lg border border-border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold">{run.dataLabel}</p>
                  <span className="text-xs text-muted-foreground">{new Date(run.createdAt).toLocaleString()}</span>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">{run.candleCount.toLocaleString()} candles · {new Date(run.firstCandleAt).toLocaleDateString()} – {new Date(run.lastCandleAt).toLocaleDateString()} · Baseline {run.baselineProfileId}</p>
                <p className="mt-1 text-xs text-muted-foreground">Policy: {run.policy.folds} folds · {run.policy.minimumPositiveReturnFolds} positive folds · {run.policy.minimumDistinctRegimes} distinct regimes · {run.policy.maximumFoldUnderperformancePct}% max weak-fold loss · {run.policy.testFraction * 100}% test window · {run.policy.feePct}% fee · {run.policy.slippagePct}% slippage · {run.policy.leverage}x leverage · {run.policy.maximumDrawdownPct}% max drawdown</p>
                <div className="mt-2 space-y-1">
                  {run.outcomes.map((outcome) => (
                    <div key={outcome.candidateId} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span>{outcome.candidateId} · {outcome.promoted ? "Passed" : "Rejected"}</span>
                      <span className="text-muted-foreground">Median return Δ {outcome.medianReturnImprovementPct.toFixed(2)}% · Regimes {outcome.regimesCovered}/{outcome.minimumDistinctRegimes} · {outcome.folds.map((fold) => "#" + fold.index + " " + fold.regime.replaceAll("_", " ")).join(", ")} · Positive folds {outcome.positiveReturnFolds} · Weakest fold Δ {outcome.worstFoldReturnImprovementPct.toFixed(2)}% · Max DD {outcome.worstDrawdownPct.toFixed(2)}%</span>
                    </div>
                  ))}
                </div>
                <p className="mt-2 text-xs text-muted-foreground">{run.sourceNote}</p>
              </div>
            ))}
          </div>
        ) : <p className="text-sm text-muted-foreground">No historical evaluation runs saved yet.</p>}
      </Panel>
      <Panel title="Paper trial monitor">
        {trial ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-md bg-primary/15 px-2.5 py-1 text-xs font-semibold text-primary">PAPER TRIAL ACTIVE</span>
              <span className="text-sm font-semibold">{trial.id}</span>
            </div>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <Metric label="Closed trades in this session" value={String(tradesInTrial)} />
              <Metric label="Average net P&L / trade" value={expectancy == null ? "Collecting sample" : expectancy.toFixed(4)} />
              <Metric label="Rollback guard" value="8 trades / 12% drawdown" />
            </div>
            <p className="mt-3 text-xs text-muted-foreground">Automatic monitoring checks each closed paper trade. A trial is rolled back if expectancy is non-positive or drawdown exceeds 12% after at least 8 closed trades. The sample counter restarts with a fresh browser paper session.</p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => completeStrategyTrial(trial.id)}>
                <CheckCircle2 className="mr-2 h-4 w-4" /> Mark trial complete
              </Button>
            </div>
            {previous && <p className="mt-2 text-xs text-muted-foreground">Rollback target: {previous.id}</p>}
          </>
        ) : (
          <>
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Clock3 className="h-4 w-4" /> No paper trial is currently running.
            </div>
            <p className="mt-2 text-xs text-muted-foreground">Only candidates that pass walk-forward validation are eligible to start a paper trial.</p>
          </>
        )}
      </Panel>

      <Panel title="Version history">
        <div className="space-y-3">
          {[...registry.profiles].sort((a, b) => b.version - a.version).map((profile) => (
            <div key={profile.id} className="rounded-lg border border-border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold">{profile.id} <span className="font-normal text-muted-foreground">· v{profile.version}</span></p>
                  <p className="text-xs text-muted-foreground">Created {new Date(profile.createdAt).toLocaleString()} · Parent {profile.parentId ?? "—"}</p>
                </div>
                <span className={`rounded-md px-2 py-1 text-xs font-semibold ${profile.status === "active" ? "bg-profit/15 text-profit" : profile.status === "rolled_back" ? "bg-loss/15 text-loss" : "bg-muted text-muted-foreground"}`}>{profile.status.replaceAll("_", " ").toUpperCase()}</span>
              </div>
              {profile.status === "candidate" && (
                <p className="mt-2 text-xs text-muted-foreground">Awaiting historical walk-forward evaluation. Not eligible for a paper trial yet.</p>
              )}
              {profile.evaluation && (
                <>
                  <div className="mt-2 grid grid-cols-2 gap-2 text-xs text-muted-foreground sm:grid-cols-4">
                    <span>Folds: {profile.evaluation.folds.length}</span>
                    <span>Return improvement: {profile.evaluation.medianReturnImprovementPct.toFixed(2)}%</span>
                    <span>Worst drawdown: {profile.evaluation.worstDrawdownPct.toFixed(2)}%</span>
                    <span>Trades: {profile.evaluation.folds.reduce((n, fold) => n + fold.candidate.trades.length, 0)}</span>
                    <span>Regimes covered: {profile.evaluation.regimesCovered}/{profile.evaluation.minimumDistinctRegimes}</span>
                    <span>Fold regimes: {profile.evaluation.folds.map((fold) => fold.regime.replaceAll("_", " ")).join(", ")}</span>
                    <span>Positive folds: {profile.evaluation.positiveReturnFolds}</span>
                    <span>Weakest fold Δ: {profile.evaluation.worstFoldReturnImprovementPct.toFixed(2)}%</span>
                  </div>
                  <p className="mt-2 text-xs text-muted-foreground">{profile.evaluation.reason}</p>
                </>
              )}
              {profile.status === "eligible" && !trial && (
                <div className="mt-3">
                  <Button size="sm" onClick={() => startStrategyTrial(profile.id)}>
                    <ShieldAlert className="mr-2 h-4 w-4" /> Start paper trial
                  </Button>
                </div>
              )}
              {profile.status === "rolled_back" && <p className="mt-2 flex items-center gap-1 text-xs text-muted-foreground"><RotateCcw className="h-3 w-3" /> Automatically rolled back after trial guard breach.</p>}
            </div>
          ))}
        </div>
      </Panel>
    </div>
  );
}

function DiagnosticInsights({ insights }: { insights: DiagnosticInsight[] }) {
  return (
    <div className="rounded-lg border border-border p-3">
      <p className="mb-2 text-sm font-semibold">Evidence-based review prompts</p>
      {insights.length ? <div className="space-y-2">{insights.map((item) => (
        <div key={item.key} className="rounded-md bg-muted/30 p-2 text-xs">
          <p className="font-semibold">{item.kind === "caution" ? "Caution — review weak segment" : "Potential strength — verify out of sample"}</p>
          <p className="mt-1 text-muted-foreground">{item.message}</p>
          <p className="mt-1 text-muted-foreground">{item.sampleSize} trades · expectancy {item.expectancy.toFixed(3)} · net P&L {item.netPnl.toFixed(2)}</p>
        </div>
      ))}</div> : <p className="text-xs text-muted-foreground">No regime/direction segment has at least 8 trades with a consistently positive or negative net result. More observations are needed.</p>}
      <p className="mt-2 text-xs text-muted-foreground">Eight trades is only a screening floor, not statistical significance. These prompts never alter settings; test any idea with fresh walk-forward folds.</p>
    </div>
  );
}

function DiagnosticTable({ title, rows }: { title: string; rows: TradeGroupStats[] }) {
  return (
    <div className="rounded-lg border border-border p-3">
      <p className="mb-2 text-sm font-semibold">{title}</p>
      {rows.length ? (
        <div className="space-y-2">
          {rows.map((row) => (
            <div key={row.key} className="grid grid-cols-2 gap-2 border-b border-border/60 pb-2 text-xs last:border-0 last:pb-0 sm:grid-cols-6">
              <span className="font-medium">{row.key.replaceAll("_", " ")}</span>
              <span className="text-muted-foreground">{row.trades} trades · {row.winRatePct.toFixed(1)}% wins</span>
              <span className="text-muted-foreground">Net P&L {row.netPnl.toFixed(2)}</span>
              <span className="text-muted-foreground">Expectancy {row.expectancy.toFixed(3)}</span>
              <span className="text-muted-foreground">Wins {row.wins} / losses {row.losses}</span>
              <span className="text-muted-foreground">Avg hold {(row.averageHoldingMs / 3_600_000).toFixed(1)}h</span>
            </div>
          ))}
        </div>
      ) : <p className="text-xs text-muted-foreground">No closed trades in this category.</p>}
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return <div className="rounded-lg border border-border bg-muted/20 p-3">
    <p className="text-xs text-muted-foreground">{label}</p>
    <p className="mt-1 break-all text-lg font-semibold tabular-nums">{value}</p>
  </div>;
}
