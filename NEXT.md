# NEXT — legacy items only (rules v4, 2026-12-04)

Tasks for this repository live in one place: the board at https://github.com/Mymayankyadav/lemma-control (`board/tasks.yaml`, specs in `specs/`, live view in issue #1). Builders get a task through a prompt or an order. Do not pick work from this file.

The items below are older NEXT.md items that are not on the board. Control keeps them here for reference until it moves each to the board as a task or closes it. v4 removed the 35 items with `Status: done` and the N311–N332 roadmap block (the roadmap is now the `OS-L` tasks in `lemma-control/specs`); git history keeps them, and the 44-entry queue before 2026-11-20 is in [NEXT-before-reconciliation.md](docs/implementation/2026-11-20/NEXT-before-reconciliation.md).

**Owner release decision (supersedes earlier opt-in/default-off shipping language):** the **new scheduler and learning algorithm ship New by default** with an accessible persistent **Settings > Planning: New / Legacy** selector. **Lemma Pad ships as a full page with its custom math keyboard, enabled by default.** Build flags may remain off until integrated acceptance; N198 must turn them on for the coordinated public release. Prospective randomized practice remains independently safety-qualified, with native fallback when ineligible. Never skip migration, owner isolation, Android or release validation to turn on a flag.

## N261 Dark-mode UI audit across mobile-up devices: tooling, report and image archive

Owner task: "You're ui design expert. Conduct extension ui audit capture keyframes and other stats for motion. See how interactions and hover states look and other things. For example I see this pink boundary everywhere. Mismatching rails, etc. many ui defects and also I feel that dark mode could profit from more contract, it seems white washed. Capture every single screen path ( like adding task drawers and other paths, span all the routes and every component explored), do this for just dark mode for mobile devices and ipad in both orientation. Don't miss to capture any of the important."
Owner follow-up: "Upload the scripts and zip file of images to the new pr."
Owner follow-up: "Make sure the uploaded script traverses every single path, every single screen should be able no matter how small, make sure I script contains like keyboard and it's states, make sure that screens coverage is a mobile up. Don't mark ready"
Owner follow-up: "Ok look at pr of audit in lemma repo. Just make sure the code it uses covers all the motion and transitions. And also make it cover all the paths like every single screen than can be open in the app. This for the code update their code if you find missing paths and other. Keep the code so that it covers all the specificed layout but keep images produced to min so that it doesn't eat up the tokens but the screenshots are clearly visible."
Stage: Harden · Status: in progress · Needs: — · Assigned: chat-272044#air3
Done = `scripts/ui-audit-2026-11-27/` reproduces the audit: a static gate that fails when a route or mode has no scene, a catalogue of every screen, drawer, picker, menu, empty and error state, a control sweep and route crawl that find screens nobody listed, keyboard states (tutor, Pad, hardware) and a 15-size mobile-up device matrix. `docs/v7/ui-audit-2026-11-27.md` reports the defects with measurements, and the image archive sits beside it. Fixing the defects is separate work. The PR is not marked Ready until the Owner says so.
Tests: The route gate covers 245 scenes and 30 route patterns. The browser traversal, 15-layout schedule and eight-image packaging regressions run with `node --test scripts/ui-audit-2026-11-27/audit.test.mjs`. Production-build checks and device limits are recorded in `docs/current/N261.md`.
Scope: scripts/ui-audit-2026-11-27/, docs/v7/ui-audit-2026-11-27.md and its folder, docs/current/N261.md and this item.
Not: Any change to src/, tests, flags, tokens, data or dependencies; light mode; filing the defects as issues; the fixes.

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
