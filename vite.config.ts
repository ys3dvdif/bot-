// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// Never set ssr.external or resolve.external: the Worker has no runtime module resolution, so
// the build fails. Never add compression (compressPublicAssets, vite-plugin-compression): hosting
// already compresses at the edge.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";

export default defineConfig({
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    server: { entry: "server" },
  },
  nitro: {
    // Register explicitly: Nitro v3 does not scan server/ plugins unless serverDir is enabled.
    plugins: ["./server/plugins/thetruetrade-demo-scheduler.ts"],
    cloudflare: {
      wrangler: {
        d1_databases: [
          {
            binding: "BOT_DB",
            database_name: "bot-demo-state",
            database_id: "1312b1c1-1e82-47e0-b81a-4c70f51ee58f",
          },
        ],
        triggers: {
          // Bounded paper-only worker cadence; engine remains paused until explicitly started.
          crons: ["* * * * *"],
        },
      },
    },
  },
});
