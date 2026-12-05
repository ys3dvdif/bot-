import { createFileRoute } from "@tanstack/react-router";
import { Panel, RiskNotice } from "@/components/app/Panel";

export const Route = createFileRoute("/settings")({
  head: () => ({
    meta: [
      { title: "API & Live Mode — Yaqoobi AI Trading Bot" },
      { name: "description", content: "API & Live Mode for Yaqoobi AI Trading Bot." },
      { property: "og:title", content: "API & Live Mode — Yaqoobi AI Trading Bot" },
      { property: "og:description", content: "API & Live Mode for Yaqoobi AI Trading Bot." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Page,
});

function Page() {
  return (
    <div className="space-y-4">
      <Panel title="API & Live Mode">
        <p className="text-sm text-muted-foreground">This section is coming next.</p>
      </Panel>
      <RiskNotice />
    </div>
  );
}