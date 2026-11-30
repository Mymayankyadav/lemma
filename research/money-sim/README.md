# Money simulation

The harness imports the same pure TypeScript calculations used by the Money runtime. It uses synthetic households throughout and keeps development, validation and release seeds separate.

- `node research/money-sim/golden.ts` checks the planning examples. `--write-fan` regenerates the checked-in fan data.
- `node research/money-sim/run.ts development` runs the development origins.
- `node research/money-sim/run.ts validation research/money-sim/results-money-gates.json` writes the validation evidence and pass or fail results.
- `node research/money-sim/run.ts release research/money-sim/results-money-release.json` runs the held-out year for each release seed and household and writes a separate artifact.

The salary fixture stratifies the documented lateness distribution because the 99% lower bound falls on the discontinuity between the regular and severe-lateness paths. It orders salary before daytime bills when both land on the same day, and spells out the assumed daily compound Poisson–gamma parameters. The transport, pack and TER examples also specify the simulation parameters omitted from the planning examples.

Each household forecast uses the history available at its origin, then scores against a separately drawn outcome. The report includes matching precision and recall, forecast coverage and reserve breaches, stock and arrival calibration, and the running-time sample. The runtime figure measures this environment's wall time. A harness result leaves the owner's live release gate unmeasured.

The checked-in validation and release reports record earlier runs and their failed series-date and reserve gates. Their fingerprints identify the code used for each run. They remain historical evidence after an engine change. Advanced requires current source-matched validation and release reports as well as eligible, independently closed owner origins.

After editing a listed engine module, regenerate the bundle fingerprint with `node research/money-sim/source.ts --write`. Report generation checks that this fingerprint matches the source files before using either validation or release seeds. The worker accepts attestations only when the configured `MONEY_ENGINE_SOURCE_SHA256`, the compiled fingerprint and the report fingerprint agree. Keep release seeds held out while refining a model.
