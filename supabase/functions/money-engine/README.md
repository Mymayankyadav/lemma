# Money worker operations

The deployed MCP Edge Function mounts the worker at `/functions/v1/mcp/money-worker`. The scheduler migration uses the project's existing Cron, Vault and pg_net pattern. In a configured deployment, set a random secret of at least 32 characters in the Edge secret `MONEY_ENGINE_WORKER_SECRET` and in Vault as `money_engine_worker_secret`. The same value goes in both environments. Store these only in Supabase's secret managers.

The scheduled jobs process forecast slices each minute, process the insights queue every five minutes, queue current daily origins, and close elapsed origins. The insights lease also refreshes coarse supply estimates for the owner's current civil date, including for owners who only track supplies. Each cached estimate follows the supply version and latest observation. Forecast and insights inputs come from bounded owner snapshots. Account and evidence changes queue work. The app can serve its deterministic reserve calculation while a forecast is pending.

The service route accepts an authenticated POST for the next forecast slice. It also supports `?action=insights`, `?action=preferences`, `?action=handoffs`, `?enqueue=daily`, `?action=close`, `?action=attest-harness`, and `?action=attest-components`. Use `x-money-worker` for the service secret.

- Harness reports contain the stage, seeds, actual metrics and source fingerprint. Run the validation and held-out release stages with the repository harness before supplying a release receipt.
- Live component receipts contain an owner UUID, date through which evidence has been observed, the deployed source fingerprint and policy version, match and reversal counts, confirmed and suggested series counts, transport sample size and reliability, plus in-request latency sample count and p95. They come from owner data.
- The worker prelogs simulations before the outcome and scores completed periods only when the captured scope has attested, balanced statement coverage. It checks both the 12-week forecasting and 26-week reserve gates. A selected Advanced forecast still uses the Simple amount as a ceiling.
- Saved routes use up to 40 recent reports from the same route version. At least ten direct measurements update a leg. Whole-trip departure and arrival can score a prelogged arrival probability when the actual departure matches the evaluated schedule. A ride model fits a separate delay only when enough reports attribute those minutes explicitly.
- The preference worker starts from the owner’s stated ordering before replaying consented choices. Changing that order makes previous fitted weights ineligible until replay catches up.

| Service RPC | Scope and data |
|---|---|
| `money_supply_level_enqueue_due(integer)` | Queues bounded owner-day insights work for tracked level supplies. |
| `money_supply_level_inputs(uuid,uuid)` | Returns recent typed observations for the owner and current insights lease. |
| `money_supply_level_store(uuid,uuid,date,jsonb)` | Saves derived quantities and ranges while the same owner, lease, day and observations still apply. |
| `money_engine_source_context(uuid,numeric,text)` | Returns closed-origin calibration for a single owner, risk level and exact engine fingerprint. |

These RPCs grant execution to `service_role`. The app receives stock estimates through its owner-scoped snapshot. The scoped Money connector can receive the graded quantity through its supply projection.
