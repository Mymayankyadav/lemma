# Money simulation

The harness imports the same pure TypeScript calculations used by the Money runtime. It uses synthetic households throughout and keeps development, validation and release seeds separate.

- `node research/money-sim/golden.ts` checks the planning examples. `--write-fan` regenerates the checked-in fan data.
- `node research/money-sim/run.ts development` runs the development origins.
- `node research/money-sim/run.ts validation research/money-sim/results-money-gates.json` writes the validation evidence and pass or fail results.
- `node research/money-sim/run.ts release` runs the held-out year for each seed and household at release time.

The salary fixture stratifies the documented lateness distribution because the 99% lower bound falls on the discontinuity between the regular and severe-lateness paths. It orders salary before daytime bills when both land on the same day, and spells out the assumed daily compound Poisson–gamma parameters. The transport, pack and TER examples also specify the simulation parameters omitted from the planning examples.

Each household forecast uses the history available at its origin, then scores against a separately drawn outcome. The report includes matching precision and recall, forecast coverage and reserve breaches, stock and arrival calibration, and the running-time sample. The runtime figure measures this environment's wall time. A harness result leaves the owner's live release gate unmeasured.

The checked-in `results-money-gates.json` records the validation run and its failed gates. It reports wall-clock latency in the development environment. A held-out release report and owner-scoped closed origins are both required for Advanced.

After editing a listed engine module, regenerate the bundle fingerprint with `node research/money-sim/source.ts --write` and rerun validation. The fingerprint assertion checks that the deployed constant matches the source files. A worker can load release receipts only when the configured `MONEY_ENGINE_SOURCE_SHA256`, the compiled fingerprint and the report's fingerprint agree. Keep release seeds held out while refining a model.
