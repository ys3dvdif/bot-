import { createFileRoute } from "@tanstack/react-router";
import { Panel, RiskNotice } from "@/components/app/Panel";

export const Route = createFileRoute("/strategy")({
  head: () => ({
    meta: [
      { title: "Strategy & AI — Yaqoobi AI Trading Bot" },
      { name: "description", content: "Strategy & AI for Yaqoobi AI Trading Bot." },
      { property: "og:title", content: "Strategy & AI — Yaqoobi AI Trading Bot" },
      { property: "og:description", content: "Strategy & AI for Yaqoobi AI Trading Bot." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Page,
});

function Page() {
  return (
    <div className="space-y-4">
      <Panel title="Strategy & AI">
        <p className="text-sm text-muted-foreground">This section is coming next.</p>
      </Panel>
      <RiskNotice />
    </div>
  );
}