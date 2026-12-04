# NEXT — legacy items only (rules v4, 2026-12-04)

Tasks for this repository live in one place: the board at https://github.com/Mymayankyadav/lemma-control (`board/tasks.yaml`, specs in `specs/`, live view in issue #1). Builders get a task through a prompt or an order. Do not pick work from this file.

The items below are older NEXT.md items that are not on the board. Control keeps them here for reference until it moves each to the board as a task or closes it. v4 removed the 35 items with `Status: done` and the N311–N332 roadmap block (the roadmap is now the `OS-L` tasks in `lemma-control/specs`); git history keeps them, and the 44-entry queue before 2026-11-20 is in [NEXT-before-reconciliation.md](docs/implementation/2026-11-20/NEXT-before-reconciliation.md).

**Owner release decision (supersedes earlier opt-in/default-off shipping language):** the **new scheduler and learning algorithm ship New by default** with an accessible persistent **Settings > Planning: New / Legacy** selector. **Lemma Pad ships as a full page with its custom math keyboard, enabled by default.** Build flags may remain off until integrated acceptance; N198 must turn them on for the coordinated public release. Prospective randomized practice remains independently safety-qualified, with native fallback when ineligible. Never skip migration, owner isolation, Android or release validation to turn on a flag.

## N256 Skip expired neural typing requests

Stage: Harden · Status: merged, verify remaining outcomes · Needs: — · Assigned: —
Evidence: [Merged #1894](https://github.com/Mymayankyadav/lemma/pull/1894). Check the recorded tests and outstanding acceptance before opening any follow-up.
Done = A count result reaching the neural client late does not dispatch the draft; a queued edit expiring before its graph starts does not consume a new prefill. A live edit still scores and existing cached-prefix/epoch rules and expiry accounting hold.
Tests: tests/unit/tutor/neural-worker-cache.test.ts and existing tutor writing-assistance entry-point regressions.
Scope: src/features/tutor/writingAid/decoder/{neuralClient,neural.worker}.ts, tests/unit/tutor/neural-worker-cache.test.ts, docs/current/N256.md and this item.
Not: Changing model choice or consent, inference deadline, ranking thresholds, training, N253, formula recognition, or qualifying hardware latency.

## N258 Reduce dictionary cold start for tutor typing

Stage: Harden · Status: merged, verify remaining outcomes · Needs: — · Assigned: —
Evidence: [Merged #1896](https://github.com/Mymayankyadav/lemma/pull/1896). Check the recorded tests and outstanding acceptance before opening any follow-up.
Done = Validate the model without allocating a fresh buffer view for each history or rescanning every edge across several independent passes. Retain strict structural and probability validation, exact ranking and model identity; measure the first usable count reply through the tutor.
Tests: tests/unit/tutor/ngram-load-validation.test.ts, existing expansion, spatial and exhaustive ordering tests, and the ABBA cold-editor probe.
Scope: src/features/tutor/writingAid/decoder/kn.ts, scripts/typeahead/measure-cold-keyboard.mjs, the regression test, docs/current/N258.md, its diagnostic receipt and this item.
Not: Changing weights, model selection, thresholds, ranking, predictions, persistent data or the N253 right-context logic. No physical-device speed claim.

## N254 Warm Lemma palette, tutor keyboard, motion and surface ownership

Stage: Harden · Status: merged, verify remaining outcomes · Needs: N252 · Assigned: —
Evidence: [Merged #1886](https://github.com/Mymayankyadav/lemma/pull/1886). Check the recorded tests and outstanding acceptance before opening any follow-up.
Done = The warm day and night palette covers the app, subject chips and brand assets, with small adjustments for color separation. The UI token HTML shows both themes. The tutor keyboard echoes the typed word, preloads local prediction in a disposable worker, and docks to the iPad window with native key dimensions. A separate pin keeps Lemma open, the keyboard switch selects the device keyboard, and tutor-authored questions and choices render mathematical notation. The motion and surface plan covers shared layer ownership, guarded drafts, route and study transitions, and the recorded audit.
Tests: Palette, subject emblems, tutor suggestions, iPad key geometry, keyboard switching, questionnaires, layer order and focus, date navigation, Capture handoffs, Calendar, Review, Atlas, Focus and recorded motion in both themes.
Scope: Shared theme, brand assets, subject components, tutor interface, local writing decoder, v7 app and study surfaces, local audit tooling, related regression tests and docs/current.
Not: Publishing the app, changing the study algorithm, training models or changing server records.

## N240 Exam preparation and return to study (includes N241–N247)

Owner task: "Implement every thing remaining in this plan in one pr."
Stage: Build and Harden · Status: merged, verify remaining outcomes · Needs: — · Assigned: —
Evidence: [Merged #1864](https://github.com/Mymayankyadav/lemma/pull/1864). Check the recorded tests and outstanding acceptance before opening any follow-up.
Done = Owner-scoped sittings, exam tutor, scored attempts, card ideas, return to study, a shared legal agenda slot, and prospective shadow replay. Numeric decisions and the default-on release remain gated by observed outcomes.
Tests: exam command and tutor SQL, shared planner, app and connector scenarios, browser round trips, deterministic replay and paired evaluation.
Scope: N240–N247 from the supplied exam-mode plan, the R0 transition, and their feature notes.

## N217 Rank-sensitive Scribe replay measurement

Stage: Build · Status: open · Needs: — · Assigned: chat-917642#x8q2
Done = Reproduce actual baseline display order on synthetic math-writing examples and report candidate recall, Top-1, Top-3, MRR@3, exact random expectations and pool-size slices. Mechanically verify safety filtering, suppression, deterministic controls and rank-shuffle detection without claiming human results.
Tests: actual baseline visible parity; finite six-candidate chance and smaller pools; blocked/suppressed cases; deterministic synthetic replay.
Scope: a development-only replay script, tests, protocol and N217 documentation.
Not: product behavior, policy or flags; learner data; logging, collection or upload; training, APKs, performance or release claims.

## N199 Optional direct native tutor transport when provider eligibility is verified

Owner task: "Ok add on new schedular and the algorithm is shipped with default on and optional switch and in settings and the lemma pad should be shipped as page with its custom keyboard. Then publish"
Stage: Build · Status: blocked · Needs: N193 · Assigned: —
Existing PR: —
Done = Only if a real provider, client, device and account offer a supported authorized transport: build and test direct native tutoring with protected credentials, explicit per-turn grants, expiry/revocation, the same one-final-answer contract and manual fallback. No promised direct plan access without evidence.
Tests: `provider-specific authorized test account/device`; `credential scoping, rotation, lease expiry, owner separation and recovery`; `manual fallback under network/host absence`.
Scope: src/data/tutor/**; src/platform/**; supabase/functions/mcp/tutor-profile.ts; docs/current/N199.md.
Not: Secrets in browser/PR; Screen scraping private chats or bypassing host controls; Blocking N198 while eligibility is absent.
Agent packet: [N199.md](docs/implementation/2026-11-20/tasks/N199.md). Do not auto-select: External provider/entitlement/device eligibility NOT YET VERIFIED; stays blocked and outside core release.

## N200 Optional bounded on-device equation recognition after asset and corpus qualification

Owner task: "Ok add on new schedular and the algorithm is shipped with default on and optional switch and in settings and the lemma pad should be shipped as page with its custom keyboard. Then publish"
Stage: Build · Status: blocked · Needs: N192 · Assigned: —
Existing PR: —
Done = If licensed model/assets and a representative test corpus qualify: add bounded on-device image-to-equation recognition to the Pad page, preview editable output, let the learner insert explicitly and preserve all offline/keyboard/undo behavior. Reject the feature when it cannot pass quality and performance gates.
Tests: `representative formula and handwriting corpus`; `slow/offline device cancellation and memory limits`; `malformed image and equation limits, user edit/undo`; `comparison with manual custom keyboard entry`.
Scope: src/features/pad/**; tests/unit/pad/**; tests/e2e/pad-local.spec.ts; docs/current/N200.md.
Not: Replacing the custom math keyboard; Shipping an unlicensed model; Requiring the optional OCR for N198.
Agent packet: [N200.md](docs/implementation/2026-11-20/tasks/N200.md). Do not auto-select: Needs verified model rights, assets, device and representative corpus; remains blocked and optional.
