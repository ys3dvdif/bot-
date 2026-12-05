import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Panel, RiskNotice } from "@/components/app/Panel";
import { usd } from "@/components/app/format";
import { useTrading } from "@/lib/trading/store";
import type { RiskSettings } from "@/lib/trading/types";

export const Route = createFileRoute("/risk")({
  head: () => ({
    meta: [
      { title: "Risk Controls — Yaqoobi AI Trading Bot" },
      { name: "description", content: "Configure position limits, daily loss protection, confirmations and emergency controls." },
      { property: "og:title", content: "Risk Controls — Yaqoobi AI Trading Bot" },
      { property: "og:description", content: "Configure position limits, daily loss protection, confirmations and emergency controls." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Page,
});

const numericFields: { key: keyof Pick<RiskSettings, "stopLossPct" | "takeProfitPct" | "maxPositionPct" | "maxRiskPerTradePct" | "maxDailyLossPct" | "maxLeverage" | "cooldownMinutes" | "maxOpenPositions">; label: string; step: string; min: number; max?: number }[] = [
  { key: "stopLossPct", label: "Stop-loss (%)", step: "0.1", min: 0.1, max: 99.9 },
  { key: "takeProfitPct", label: "Take-profit (%)", step: "0.1", min: 0.1, max: 99.9 },
  { key: "maxPositionPct", label: "Maximum position value (% equity)", step: "0.5", min: 0.1, max: 100 },
  { key: "maxRiskPerTradePct", label: "Maximum planned loss per trade (% equity)", step: "0.1", min: 0.1, max: 100 },
  { key: "maxDailyLossPct", label: "Maximum daily loss (%)", step: "0.1", min: 0.1, max: 100 },
  { key: "maxLeverage", label: "Maximum leverage (x)", step: "1", min: 1 },
  { key: "cooldownMinutes", label: "Cooldown (minutes)", step: "1", min: 0 },
  { key: "maxOpenPositions", label: "Maximum open positions", step: "1", min: 1 },
];

function Page() {
  const { state, equity, setRisk, killSwitch, resetKill } = useTrading();
  const [draft, setDraft] = useState<RiskSettings>(state.risk);
  const [confirmKill, setConfirmKill] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => setDraft(state.risk), [state.risk]);

  const save = () => {
    for (const field of numericFields) {
      const value = draft[field.key];
      if (!Number.isFinite(value) || value < field.min || (field.max !== undefined && value > field.max) || (field.key === "maxOpenPositions" && !Number.isInteger(value))) {
        setError(`${field.label} is outside the permitted range.`);
        return;
      }
    }
    setError("");
    setRisk(draft);
  };

  const dailyLossLimit = equity * (draft.maxDailyLossPct / 100);
  const maxPosition = equity * (draft.maxPositionPct / 100);

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <Panel title="Current equity"><div className="num text-xl font-semibold">{usd(equity)}</div><p className="text-xs text-muted-foreground">Paper account only</p></Panel>
        <Panel title="Maximum position value"><div className="num text-xl font-semibold">{usd(maxPosition)}</div><p className="text-xs text-muted-foreground">Per position, based on equity</p></Panel>
        <Panel title="Daily loss threshold"><div className="num text-xl font-semibold">{usd(dailyLossLimit)}</div><p className="text-xs text-muted-foreground">{draft.maxDailyLossPct}% of UTC day-start equity</p></Panel>
      </div>

      <Panel title="Position and account protection" action={<Badge variant="outline">Risk engine enforced</Badge>}>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {numericFields.map((field) => (
            <div key={field.key} className="space-y-1.5">
              <Label htmlFor={field.key}>{field.label}</Label>
              <Input
                id={field.key}
                type="number"
                min={field.min}
                max={field.max}
                step={field.step}
                value={String(draft[field.key])}
                onChange={(event) => setDraft((current) => ({ ...current, [field.key]: event.target.value === "" ? Number.NaN : Number(event.target.value) }))}
              />
            </div>
          ))}
        </div>
        <div className="mt-4 space-y-3 rounded-md border border-border p-3">
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={draft.requireConfirmation} onCheckedChange={(checked) => setDraft((current) => ({ ...current, requireConfirmation: checked === true }))} />
            Require manual confirmation before every bot signal is placed
          </label>
          <p className="text-xs text-muted-foreground">If disabled, the bot may automatically place simulated paper orders after the risk engine approves them. Every manual and automatic order is also checked against the maximum planned loss at its stop.</p>
        </div>
        {error && <p role="alert" className="mt-3 text-sm text-loss">{error}</p>}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button onClick={save} disabled={state.botRunning}>Save risk settings</Button>
          {state.botRunning && <span className="text-xs text-muted-foreground">Stop the bot before changing risk settings.</span>}
        </div>
      </Panel>

      <Panel title="Emergency stop" action={<Badge variant={state.risk.killSwitch ? "destructive" : "secondary"}>{state.risk.killSwitch ? "ACTIVE" : "Standby"}</Badge>}>
        <p className="text-sm text-muted-foreground">The emergency stop halts the paper bot, clears pending proposals, closes all simulated open positions and blocks new orders until manually reset.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {!state.risk.killSwitch ? (
            <>
              <Button variant="destructive" onClick={() => setConfirmKill(true)}>Activate emergency stop</Button>
              {confirmKill && (
                <div className="flex items-center gap-2 rounded-md border border-destructive/40 p-2">
                  <span className="text-xs">Close all paper positions now?</span>
                  <Button size="sm" variant="destructive" onClick={() => { killSwitch(); setConfirmKill(false); }}>Confirm stop</Button>
                  <Button size="sm" variant="outline" onClick={() => setConfirmKill(false)}>Cancel</Button>
                </div>
              )}
            </>
          ) : (
            <Button variant="outline" onClick={resetKill}>Reset emergency stop</Button>
          )}
        </div>
      </Panel>
      <RiskNotice />
    </div>
  );
}
