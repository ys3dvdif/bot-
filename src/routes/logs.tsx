import { createFileRoute } from "@tanstack/react-router";
import { Panel, RiskNotice } from "@/components/app/Panel";

export const Route = createFileRoute("/logs")({
  head: () => ({
    meta: [
      { title: "Audit Logs — Yaqoobi AI Trading Bot" },
      { name: "description", content: "Audit Logs for Yaqoobi AI Trading Bot." },
      { property: "og:title", content: "Audit Logs — Yaqoobi AI Trading Bot" },
      { property: "og:description", content: "Audit Logs for Yaqoobi AI Trading Bot." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Page,
});

function Page() {
  return (
    <div className="space-y-4">
      <Panel title="Audit Logs">
        <p className="text-sm text-muted-foreground">This section is coming next.</p>
      </Panel>
      <RiskNotice />
    </div>
  );
}