import { createFileRoute } from "@tanstack/react-router";
import { Panel, RiskNotice } from "@/components/app/Panel";

export const Route = createFileRoute("/backtest")({
  head: () => ({
    meta: [
      { title: "Backtesting — Yaqoobi AI Trading Bot" },
      { name: "description", content: "Backtesting for Yaqoobi AI Trading Bot." },
      { property: "og:title", content: "Backtesting — Yaqoobi AI Trading Bot" },
      { property: "og:description", content: "Backtesting for Yaqoobi AI Trading Bot." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Page,
});

function Page() {
  return (
    <div className="space-y-4">
      <Panel title="Backtesting">
        <p className="text-sm text-muted-foreground">This section is coming next.</p>
      </Panel>
      <RiskNotice />
    </div>
  );
}