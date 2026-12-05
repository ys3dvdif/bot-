import { createFileRoute } from "@tanstack/react-router";
import { Panel, RiskNotice } from "@/components/app/Panel";

export const Route = createFileRoute("/risk")({
  head: () => ({
    meta: [
      { title: "Risk Controls — Yaqoobi AI Trading Bot" },
      { name: "description", content: "Risk Controls for Yaqoobi AI Trading Bot." },
      { property: "og:title", content: "Risk Controls — Yaqoobi AI Trading Bot" },
      { property: "og:description", content: "Risk Controls for Yaqoobi AI Trading Bot." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Page,
});

function Page() {
  return (
    <div className="space-y-4">
      <Panel title="Risk Controls">
        <p className="text-sm text-muted-foreground">This section is coming next.</p>
      </Panel>
      <RiskNotice />
    </div>
  );
}