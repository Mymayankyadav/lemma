# Money worker operations

The deployed MCP Edge Function mounts the worker at `/functions/v1/mcp/money-worker`. The scheduler migration uses the project's existing Cron, Vault and pg_net pattern. In a configured deployment, set a random secret of at least 32 characters in the Edge secret `MONEY_ENGINE_WORKER_SECRET` and in Vault as `money_engine_worker_secret`. The same value goes in both environments. Store these only in Supabase's secret managers.

The scheduled jobs process forecast slices each minute, process the insights queue every five minutes, queue current daily origins, and close elapsed origins. Forecast and insights inputs come from bounded owner snapshots. Account and evidence changes queue work. The app can serve its deterministic reserve calculation while a forecast is pending.

The service route accepts an authenticated POST for the next forecast slice. It also supports `?action=insights`, `?action=preferences`, `?action=handoffs`, `?enqueue=daily`, `?action=close`, `?action=attest-harness`, and `?action=attest-components`. Use `x-money-worker` for the service secret.

- Harness reports contain the stage, seeds, actual metrics and source fingerprint. Run the validation and held-out release stages with the repository harness before supplying a release receipt.
- Live component receipts contain an owner UUID, date through which evidence has been observed, a source fingerprint, match and reversal counts, confirmed and suggested series counts, transport sample size and reliability, plus in-request latency sample count and p95. They come from owner data rather than the synthetic harness.
- The worker prelogs simulations before the outcome and scores completed periods only when the captured scope has attested, balanced statement coverage. It checks both the 12-week forecasting and 26-week reserve gates. A selected Advanced forecast still uses the Simple amount as a ceiling.
