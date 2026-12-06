import { definePlugin } from "nitro";
import {
  runTheTrueTradeDemoWorkerTick,
  type DemoD1Database,
} from "../../src/lib/trading/thetruetrade-demo-worker";

type ScheduledEvent = {
  controller: { cron: string; scheduledTime: number };
  env: { BOT_DB?: DemoD1Database };
};

export default definePlugin((nitroApp) => {
  const hooks = nitroApp.hooks as unknown as {
    hook: (name: string, handler: (event: ScheduledEvent) => Promise<void>) => unknown;
  };

  hooks.hook("cloudflare:scheduled", async ({ controller, env }) => {
    if (controller.cron !== "* * * * *") return;
    if (!env.BOT_DB) {
      throw new Error("Cloudflare D1 binding BOT_DB is missing; demo worker did not run.");
    }
    const result = await runTheTrueTradeDemoWorkerTick(env.BOT_DB, Date.now());
    if (result.status === "processed") {
      console.info("[TheTrueTrade demo worker]", result.message ?? "tick completed");
    }
  });
});
