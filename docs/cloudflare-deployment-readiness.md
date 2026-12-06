# Cloudflare deployment readiness

## Current state

The application is a TanStack Start app built through `@lovable.dev/vite-tanstack-config`. The repository's Vite config documents Nitro with Cloudflare as its default build target. The current CI runs tests and a build, but there is no Cloudflare deployment workflow, no Wrangler configuration checked into the repository, and no server-side autonomous TheTrueTrade demo worker.

The current TheTrueTrade demo panel is browser-driven: it polls the public order book while the dashboard is open and stores its demo state in browser local storage. Closing the browser stops polling. Deploying the dashboard does **not** turn this into a continuously running server-side bot.

## Why the free Worker plan is not a 24/7 trading worker

Cloudflare Workers Free currently has a 10 ms CPU-time limit per invocation, 100,000 requests per day, and up to five Cron Triggers per account. Cron Triggers are scheduled invocations, not a permanently running process. These limits are suitable for a lightweight status/maintenance task or a small prototype, but they are not an appropriate basis for claiming a continuously running trading engine.

Official references:

- https://developers.cloudflare.com/workers/platform/limits/
- https://developers.cloudflare.com/workers/configuration/cron-triggers/
- https://developers.cloudflare.com/d1/platform/limits/

Cloudflare D1 has a free prototype tier, but daily row read/write limits are enforced. Exceeding them causes queries to fail until the daily reset. D1 has not yet been wired into the trading engine in this repository.

## Safe deployment sequence

1. In the Cloudflare dashboard, create/authorize the account and connect this GitHub repository through Workers & Pages.
2. Run the repository CI first. Keep the generated build output and generated Wrangler config from the build as the source of truth; do not guess a Worker entry path or hand-write a conflicting config.
3. Verify the generated output includes the expected Worker entry and static assets. Test the preview with Wrangler before publishing.
4. Deploy the dashboard only after the preview works. Keep live exchange execution disabled.
5. Before adding D1, implement and test a server-side repository adapter, schema migrations, ownership checks, and idempotent writes. Do not move browser-local trade state into a shared database without that work.
6. Treat a future Cron handler as a short, bounded task only. A real autonomous paper worker needs an execution model whose limits support its workload, plus durable state, worker leasing/heartbeat, idempotency, stop controls, and restart recovery.

## Required account authorization

A deployment cannot be completed by repository changes alone. The Cloudflare account owner must authorize GitHub/Cloudflare access or provide deployment secrets directly in the Cloudflare/GitHub secret manager. Never commit API tokens, account credentials, or private keys, and never paste them into chat.

## Trading safety

- TheTrueTrade public market data remains read-only.
- Do not submit, amend, or cancel exchange orders.
- Do not enable live trading, leverage, margin, withdrawals, or private API access.
- Do not describe the bot as deployed or continuously running until a successful deployment and runtime smoke test have been observed.
- Do not claim profitability or autonomous learning from browser-local demo records.
