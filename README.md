# Yaqoobi Trade Compass

Repository-first home for the Yaqoobi Trade Compass application.

The application source is versioned here so development can continue in any compatible environment (local machine, another coding agent, or a different cloud IDE) without depending on one editor's workspace or free-credit balance.

## Source of truth

- GitHub repository: https://github.com/ys3dvdif/bot-
- Primary branch: `main`
- Framework: TanStack Start, React, TypeScript, Vite
- Test runner: Vitest
- Linting: ESLint
- Formatting: Prettier

**GitHub is the durable source of truth.** Before changing code in another environment, clone or pull this repository. After each coherent, tested change, commit and push it to `main` (or use a feature branch and pull request for larger changes). Never leave the only copy of work inside a temporary IDE.

## Start in a new environment

```bash
git clone https://github.com/ys3dvdif/bot-.git
cd bot-
```

Install dependencies with Bun (the repository includes `bun.lock`):

```bash
bun install
bun run dev
```

Or use npm if Bun is unavailable:

```bash
npm install
npm run dev
```

## Quality checks

Run these before pushing changes:

```bash
npm run test
npm run build
```

If using Bun, the equivalent commands are `bun run test` and `bun run build`.

ESLint is configured as `npm run lint` / `bun run lint`, but the imported UI scaffold currently has substantial Prettier-only formatting debt. The first full-repository lint run reported 3,967 formatting errors and no non-Prettier lint errors, so lint is temporarily not a required CI gate. Clean formatting incrementally and restore the full lint gate when that baseline is resolved.

Record the actual results in the commit or pull request. Do not report a check as passing unless it was run successfully.

## Project safety status

- The current exchange implementation is **paper/simulation only**. Live exchange execution is not implemented.
- Do not enable live trading or connect real funds as part of routine development.
- Keep API keys, secrets, tokens, and private configuration out of Git. Use server-side environment variables or a secure secret manager.
- Never paste credentials into source files, issues, commits, or chat.
- Keep risk checks fail-closed; AI-generated analysis must never override deterministic risk controls.
- Test locally and in paper mode before considering any future demo or live integration. Any live-trading activation requires a separate explicit review and approval.

## Handoff rule for every coding environment

1. Start with `git pull --ff-only origin main`.
2. Read this README and the relevant source/tests before editing.
3. Make a focused change and add/update tests.
4. Run tests, lint, and build; document any check that could not run.
5. Commit and push the work. Verify the remote commit SHA.
6. Leave a short handoff note: what changed, files touched, checks run, known blockers, and the next task.

No coding environment owns the only copy of the project. If one service runs out of credits or becomes unavailable, continue from this repository in another environment.

## Exchange integration priority: TheTrueTrade first

TheTrueTrade is the sole exchange target for new integration work and the intended execution venue. New market-data, quote, contract, account, risk, and future execution development must use TheTrueTrade only. Its documented CoinGecko-compatible public market-data endpoints are preferred, with the separately documented CoinMarketCap-compatible TheTrueTrade endpoints used only as a same-exchange fallback if the primary public feed is unavailable. Both paths remain read-only. Do not add new Binance integration work or use another exchange as a live-quote fallback.

The currently published TheTrueTrade API guide repository contains only the CoinGecko- and CoinMarketCap-compatible public market-data guides for contract summaries and order-book depth. TheTrueTrade's product documentation separately describes per-contract Contract Specifications and Risk Limit tables (position-value bands, maximum leverage, and maintenance-margin rates), along with isolated/cross margin, positions, and Mark-Price-based liquidation. Those UI guides establish that the information exists in the trading product, but do not establish API routes or authentication/signature contracts for retrieving it. The Markets page therefore labels leverage and maintenance-margin tiers as unavailable from the documented public API and links to the official contract guide. Do not invent endpoints, scrape undocumented private routes, reuse Binance margin tiers for TheTrueTrade, or claim account connectivity until TheTrueTrade publishes or supplies the relevant API specification.

All next exchange integration work must stay exclusively on TheTrueTrade and prioritize obtaining and validating its official authenticated API contract for: account balances, contract specifications and per-contract maximum leverage, maintenance-margin tiers/cumulative deductions, mark price and historical candles, positions, order placement/amend/cancel, and TP/SL. Each capability must have documented request/response schemas, authentication rules, rate limits, and test fixtures before implementation. Keep order and account actions disabled until the API contract and separate user approval are in place.

Legacy Binance historical-research and backtest modules remain in the repository for existing offline research only; they are not part of new exchange-integration work, are not a quote fallback, and must never be used to authorize a TheTrueTrade order. All new exchange work remains TheTrueTrade-only.

## Market-data source boundaries

- TheTrueTrade public integration currently supplies contract summaries and order-book snapshots.
- Historical OHLCV research candles are provided separately by Binance USD-M Futures via its public `/fapi/v1/klines` endpoint. They are explicitly labeled as Binance data and must not be represented as TheTrueTrade candles.
- Binance candle retrieval is read-only, validates OHLCV structure and timestamp order, and caps each request window at 3,000 candles. It does not place orders or require exchange credentials.
- Synthetic paper candles remain a separate simulation source. A backtest must always disclose which source produced its candles.


### Preferred perpetual quote source

The read-only quote resolver uses TheTrueTrade only. It selects the lowest ask for buy references and highest bid for sell references, verifies the contract is listed, and rejects exchange snapshots older than 30 seconds. The TheTrueTrade adapter may use its separately documented CoinMarketCap-compatible feed only as a same-exchange fallback for its CoinGecko-compatible public feed. No other exchange is queried or substituted. The existing paper dashboard remains explicitly simulated; public market data does not enable live execution.

Backtests use historical Binance USD-M Futures OHLCV candles, not synthetic paper candles. TheTrueTrade public endpoints currently provide contract summaries and order-book snapshots; they are not treated as a historical candle source.

### Backtest validation methodology

The backtest page reports three separate views: the full historical simulation, a chronological 70/30 holdout, and rolling walk-forward folds. In the holdout, the first 70% of candles are indicator warmup/history only and entries are blocked until the final 30% begins. Walk-forward uses fixed strategy parameters with a rolling 50%-history / 20%-test window; it does not optimize parameters or train a machine-learning model. Each fold starts from the configured initial capital, so fold returns are reported independently and are not compounded. Insufficient history fails closed rather than presenting misleading validation metrics. These are historical simulations, not evidence of future profitability.

### Futures funding and liquidation assumptions in backtests


### Historical futures funding and liquidation inputs


The liquidation threshold remains an explicit approximation based on the configured maintenance-margin percentage and leverage. It does not reproduce Binance's symbol/position notional brackets, exact maintenance tiers, margin mode, insurance-fund execution, or account-specific liquidation fee. Mark-price OHLC also cannot reconstruct the exact order of intrabar events. The UI discloses these limitations; do not treat this as an exchange-exact liquidation simulator.


### Trade-level P&L reporting

Backtest results separate reconstructed gross P&L from net closed-trade P&L and report recorded fees, net funding, average winning and losing trade, expectancy per trade, best/worst trade, and average holding time. Gross P&L is reconstructed by adding recorded fees and funding back to each trade's net P&L; execution slippage remains reflected in simulated fill prices. These metrics describe the simulated closed trades and do not imply future performance.


### Account-specific maintenance-margin brackets



### Top-of-book quote selection

The quote resolver is restricted to TheTrueTrade: buys select its lowest ask and sells select its highest bid. It does not compare venues, switch exchanges, or place orders. This is a read-only top-of-book reference, not a depth-, fee-, or slippage-adjusted execution guarantee.


### Conservative self-adaptation in the paper bot

The automatic paper bot includes an explainable performance-feedback filter. It reviews up to the 20 most recent closed paper trades and requires at least eight observations before changing its signal threshold. Four consecutive realized losses raise the minimum signal score by 10 points; negative rolling expectancy or a win rate below 40% raises it by 5 points. The protective threshold is capped at 85 and never falls below the user's configured baseline. With insufficient history, the configured strategy is used unchanged. The decision and sample statistics are recorded in the bot log.

This is deliberately bounded adaptation, not a claim of autonomous intelligence or guaranteed improvement. It does not rewrite code, tune dozens of parameters against the same historical sample, increase leverage, relax risk limits, or authorize live orders. Positive results do not automatically loosen the user's configured threshold. Any future model training must use time-separated validation, out-of-sample tests, versioned models, and a paper-only promotion gate before it can affect decisions.

### Paper risk controls

Manual and automatic paper orders pass through the same deterministic risk engine. The engine enforces both a maximum position notional and a configurable maximum planned loss at the protective stop, expressed as a percentage of account equity. Automatic paper sizing uses that same per-trade risk budget and rounds quantity down when a contract quantity step is known. The daily-loss baseline rolls at UTC midnight on the first observed tick of the new day. The Risk Controls page exposes these limits and an emergency stop that halts the paper bot, clears pending proposals, closes simulated positions, and blocks new orders until reset. These controls govern the local paper simulator only; they do not establish TheTrueTrade account or order connectivity.

### TheTrueTrade-only quote policy

The Markets page resolves buy references from the lowest ask and sell references from the highest bid in TheTrueTrade's own documented public order book. It first verifies that the perpetual contract is listed, then reads its TheTrueTrade order book; unavailable or stale TheTrueTrade data fails closed. No other exchange is queried or substituted for this quote. The value is a top-of-book reference only, not a guarantee of execution after depth, fees, and slippage.


The quote resolver also enforces a stricter 30-second maximum age for a quote used as an execution reference (the general order-book display has its own broader stale-data guard). It returns the exchange-provided timestamp and quantity available at the selected best price. The UI labels this as a reference only; it does not imply a guaranteed fill or place orders.


### Closed-candle market-regime intelligence

The signal engine now classifies the supplied closed-candle history as an uptrend, downtrend, range, high-volatility regime, or insufficient data. It uses normalized ATR, fast/slow EMA separation, and the slow EMA's recent slope; it does not inspect future candles or mutate market history. The current trend-following signal path blocks entries when normalized ATR reaches 2.5%, requires 10 additional score points in a range, and fails closed when the regime cannot be measured. The thresholds are conservative initial heuristics, not learned constants or proof of profitability; they must be assessed on time-separated out-of-sample data before tuning.

**Important data boundary:** the current paper simulator still generates synthetic candles. TheTrueTrade's documented public market endpoints provide contract listings and order books, not the historical OHLCV stream needed to run this strategy as a genuine live-data learning system. Therefore regime detection and adaptive feedback are currently tested on supplied/simulated candle and paper-trade histories; do not label those results as TheTrueTrade live-market learning. Live execution remains disabled.


### Walk-forward strategy candidate evaluation

The research engine now compares a proposed parameter profile against the current baseline across multiple chronological out-of-sample windows. Each fold uses only candles available up to that fold's end, prevents new entries before its test-window start, and reports baseline-versus-candidate return, drawdown, expectancy and trade count. A candidate is not promoted unless every fold meets the minimum trade count, its worst out-of-sample drawdown stays under the configured ceiling, and median return improvement plus average expectancy both beat the baseline. This is a deterministic evaluation/promotion gate, not an automatic parameter optimizer; passing it only makes a candidate eligible for a separate paper-only trial. It does not change the active strategy or enable live trading.


### Versioned strategy registry and paper-trial rollback

Strategy parameter candidates are now stored as versioned, immutable snapshots with a parent version and monotonically increasing version number. A passing walk-forward evaluation changes a candidate to `eligible` only; it does not activate the profile. Starting a paper trial is a separate explicit action. During a trial, rolling paper observations can trigger automatic rollback to the previous known-good profile when the minimum trade sample is met and either expectancy is non-positive or the configured drawdown ceiling is breached. A trial can also be explicitly completed after review.

The registry serializes with a schema version and rejects corrupt, unsupported, or internally inconsistent persisted state. It manages strategy parameters only: risk settings, leverage limits, order permissions and live-execution state are outside its control and are never relaxed by candidate promotion. The registry is now connected to the paper trading provider: strategy profiles are restored from browser local storage, manual parameter edits create a new immutable version, and paper-trial lifecycle actions are exposed through the trading context. Trial observations are accepted through an explicit provider action; automatic derivation of rolling expectancy and drawdown from every closed paper trade, plus the dashboard controls, remain follow-up integration work. Browser-local persistence is not cloud synchronization. Current simulated paper results must not be described as live TheTrueTrade learning.

### TheTrueTrade order-book microstructure context

The Markets page derives a read-only snapshot analysis from TheTrueTrade's documented public order book. It measures best bid/ask spread in basis points, quote-notional depth imbalance across up to ten levels, top-level microprice displacement, and top-three depth concentration. A snapshot older than 30 seconds, future-dated beyond tolerance, crossed, unsorted, malformed, or too shallow is rejected and produces no pressure classification.

The labels "bid-side pressure", "ask-side pressure", and "balanced depth" are descriptive microstructure context only. They are not calibrated probabilities, standalone trade signals, or proof of hidden institutional activity. They do not alter candle-based strategy decisions, candidate evaluation, paper orders, or deterministic risk gates. The feature retains a bounded browser-local time series of snapshots for retrospective research; it does not establish whether displayed depth predicts subsequent price changes.

### Local order-book observation research

While a contract is selected and the Markets page remains open, fresh TheTrueTrade order-book snapshots are retained in browser local storage (maximum 5,000 observations across contracts). Duplicate contract/timestamp observations are ignored. The research view compares each buy-pressure, sell-pressure, or balanced snapshot with later same-contract mid-prices at 1-, 3-, and 6-snapshot horizons; outcomes crossing long collection gaps are skipped. Duplicate timestamps within a contract are collapsed before horizon calculations (the first chronologically sorted record is retained), so duplicate records cannot masquerade as separate snapshots. This history is local to that browser and is not cloud-synchronized or uploaded to an exchange.

Forward outcomes are retrospective and horizons overlap, so observations are correlated. Each pressure/horizon result is labeled early (<20 outcomes), developing (20–49), or larger descriptive sample (50+); these are sample-count labels only, not statistical-significance ratings. Sample averages and directional hit rates are descriptive only; they are not confidence intervals, a validated predictive edge, or a trade signal. The feature does not alter strategy parameters, candidate promotion, risk controls, or paper/live execution.


### Order-book pressure persistence research

The Markets page also summarizes the continuity of recent TheTrueTrade order-book pressure labels over the latest 100 locally saved observations for the selected contract. It reports pressure-label changes, change rate across connected snapshots, average and longest same-label runs, pressure counts, and snapshot-gap timing. Gaps longer than 30 seconds break a persistence run and are excluded from the change-rate denominator. The summary is descriptive only: it does not infer market direction, train a model, change strategy parameters, or authorize paper/live orders. Collection remains browser-local and depends on keeping the selected contract page open.


### TheTrueTrade order-book sampling coverage

The local order-book research view reports the observed collection span, median and maximum snapshot gaps, the number of intervals within the 30-second continuity threshold, and the number of longer gaps. Coverage is calculated from saved, deduplicated observations for the selected contract; it does not estimate missed market events, exchange uptime, or the probability of a future price move. Long gaps remain visible rather than being silently treated as continuous sampling. These diagnostics are read-only research metadata and do not alter strategy, candidate promotion, risk controls, or paper/live execution.


### Non-overlapping order-book outcome sensitivity check

Alongside the descriptive overlapping 1-, 3-, and 6-snapshot forward outcomes, the Markets page reports a greedy non-overlapping sensitivity view. Within each pressure/horizon group, a selected forward window prevents the next selected window from reusing its snapshots; windows crossing long collection gaps are skipped and duplicate timestamps are deduplicated. This reduces one source of sample dependence but does not make different pressure groups independent, remove market-regime dependence, or establish predictive edge. Treat it as a robustness comparison only, not a trading signal or promotion criterion.


### Local order-book history normalization

When browser-local order-book history is loaded or saved, observations are sorted chronologically and duplicate contract/timestamp keys are collapsed deterministically (the first stored observation is retained). Identical timestamps belonging to different contracts remain separate. This prevents legacy or manually duplicated local records from inflating forward-outcome sample counts or creating artificial zero-time transitions. Normalization does not repair malformed observations; invalid histories remain rejected.


### TheTrueTrade snapshot-quality session diagnostics

The Markets page now counts each unique contract/timestamp snapshot received during the current page session as usable, stale, invalid, or insufficient-depth. Duplicate React/query updates for the same contract timestamp are counted once. These diagnostics are session-only and reset when the page session ends; they do not include failed network requests, estimate exchange uptime, or alter research observations, strategy decisions, paper trading, or risk controls.


### Chronological TheTrueTrade order-book holdout

The local order-book research view now separates the earliest 70% of unique selected-contract observations from the latest 30% in timestamp order. Forward-return metrics are calculated only from starting observations inside the later holdout, and future windows are restricted to that holdout slice so no outcome crosses the temporal boundary. The split deduplicates contract timestamps and excludes other contracts. This is a descriptive temporal sanity check on saved order-book snapshots; small sample sizes, overlapping horizons, market dependence, and browser-local collection remain important limitations. It is not a candle-based strategy backtest, statistical significance test, predictive-edge claim, or trade signal.


### TheTrueTrade order-book request health

The Markets page separately counts client-side order-book fetch attempts for the selected contract during the current page session, including failed attempts and query retries. It reports successful and failed requests, the observed failure rate, and the latest request outcome/time. These are browser-session diagnostics for requests initiated by this page only; they reset when the page session ends and do not measure TheTrueTrade-wide uptime, distinguish every underlying network cause, or include requests made elsewhere. Snapshot-quality counters remain a separate measure of the quality of returned snapshots. Neither diagnostic changes strategy, research outcomes, risk controls, or trading permissions.


### TheTrueTrade order-book request latency

The current-page-session request diagnostics also measure client-observed elapsed time for each order-book fetch attempt, including failed attempts and query retries. The Markets page reports median, nearest-rank p95, maximum latency, and requests taking at least two seconds. These timings include browser-to-server and application overhead as observed by this client; they are not exchange-internal latency or a network SLA. The bounded session sample is limited to the latest 5,000 attempts and resets with the page session. Latency diagnostics are informational only and do not change data acceptance, strategy, risk, or trading permissions.


### TheTrueTrade-only strategy research page

The Strategy page no longer requests Binance USD-M Futures candles. The currently documented TheTrueTrade public API provides contract summaries and order-book snapshots, but no documented historical OHLCV/candlestick endpoint. The page now directs users to the TheTrueTrade Markets research view and clearly lists what is available versus what is required before candle-based multi-timeframe strategy validation. Offline CSV backtests remain possible, but file provenance is not independently verified. This UI change does not alter the legacy offline research modules or enable live trading.
