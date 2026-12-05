import { createFileRoute } from "@tanstack/react-router";
import { CheckCircle2, Clock3, GitBranch, RotateCcw, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/app/Panel";
import { useTrading } from "@/lib/trading/store";

export const Route = createFileRoute("/versions")({
  head: () => ({ meta: [
    { title: "Strategy Versions — Yaqoobi AI Trading Bot" },
    { name: "description", content: "Review immutable strategy versions and paper-only validation status." },
  ] }),
  component: Page,
});

function Page() {
  const { state, startStrategyTrial, completeStrategyTrial, generateStrategyCandidates } = useTrading();
  const registry = state.strategyRegistry;
  const active = registry.profiles.find((profile) => profile.id === registry.activeProfileId);
  const trial = registry.trialProfileId
    ? registry.profiles.find((profile) => profile.id === registry.trialProfileId)
    : undefined;
  const previous = registry.previousProfileId
    ? registry.profiles.find((profile) => profile.id === registry.previousProfileId)
    : undefined;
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
          <Button onClick={generateStrategyCandidates} disabled={!!trial}>
            <GitBranch className="mr-2 h-4 w-4" /> Generate candidates
          </Button>
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <Metric label="Awaiting evaluation" value={String(registry.profiles.filter((profile) => profile.status === "candidate").length)} />
          <Metric label="Passed evaluation" value={String(registry.profiles.filter((profile) => profile.status === "eligible").length)} />
          <Metric label="Rejected / retired" value={String(registry.profiles.filter((profile) => profile.status === "retired" && profile.evaluation).length)} />
        </div>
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
                <div className="mt-2 grid grid-cols-2 gap-2 text-xs text-muted-foreground sm:grid-cols-4">
                  <span>Folds: {profile.evaluation.folds.length}</span>
                  <span>Return improvement: {profile.evaluation.medianReturnImprovementPct.toFixed(2)}%</span>
                  <span>Worst drawdown: {profile.evaluation.worstDrawdownPct.toFixed(2)}%</span>
                  <span>Trades: {profile.evaluation.folds.reduce((n, fold) => n + fold.candidate.trades.length, 0)}</span>
                </div>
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

function Metric({ label, value }: { label: string; value: string }) {
  return <div className="rounded-lg border border-border bg-muted/20 p-3">
    <p className="text-xs text-muted-foreground">{label}</p>
    <p className="mt-1 break-all text-lg font-semibold tabular-nums">{value}</p>
  </div>;
}
