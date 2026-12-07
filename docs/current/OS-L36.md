## OS-L36 Ask the book and Read with Claude

### Behavior

The existing default-off reader flag gates Ask in Original, Explained and Crash. Selecting a passage offers Explain, Example, Visualise, Highlight, Note, Card and Quiz me. Ask requests retain the selected layer, section, quote context, Unicode offsets and physical PDF page. Highlight and Note use the merged Reader mark store; Card uses the existing account-bound card writer.

Ask opens as a phone sheet or a complementary panel on wide screens. It reloads the selected passage's saved conversation and polls it every three seconds while open. Replies use KaTeX, OS-L31 figures, the merged OS-L37 quick-check component and citation links to Original. Answers can be saved as notes or made into cards. Follow-up questions keep the selected anchor. Without an attached chat, Ask opens Claude with the full selection and the question prefilled.

Virtual-page citations in imported Markdown and LaTeX resolve through the shared Original document matcher, including text pages without stored section page ranges. Books saved only as transcriptions open the cited Original text block without opening a missing PDF. Selection Ask actions show a waiting state while a request is sending and keep its pin until it can accept the next question. Draft follow-ups stay with their passage when the pin changes. Highlight shows the existing 500-character limit before saving; longer passages remain available for Ask, Note and Card. The card editor preserves an oversized prefilled answer and shows the front/back limit before dispatch; it saves after the learner shortens the field.

Selections within one transcribed page use that page's number and offsets, including selections longer than the stored quote excerpt. Selections spanning multiple transcribed pages use section-relative offsets.

Read with Claude starts an OS-L35 reader handoff and opens "Read along with me in Lemma · <code>". Its panel shows Waiting for Claude, the connected state, the section being followed, session writes and Stop sharing. Readers whose account has connector access disabled can explicitly enable it in the sharing dialog. Handoff status and command responses remain bound to the account that opened the book. The session journal supports Undo for attributable writes, including after sharing stops.

The connector determines when a handoff expires. Reader keeps the handoff ID and start receipt scoped to the account and book in the browser. After a reload or reopening the book in a new tab in the same browser, Reader checks the active handoff and restores Stop sharing. The Claude code stays in memory.

The journal attributes layer writes by handoff and includes figures/checks/plans in the same action as an attributable write. Standalone writes and layer clears remain visible under Recent book updates with a clear notice that they may come from this chat or another Claude chat. They are excluded from Written in this session and its Undo controls because the merged connector does not persist their calling handoff provenance; a clear retains the layer author's earlier handoff ID.

The Library link opens the existing book in the merged Library. Session writes and Undo invalidate that Library's saved Explained and Crash coverage; the Library also polls while open. There is no separate preparation screen or competing coverage calculation.

### Continuation on 7 December 2026

Continued PR #2019 and task/OS-L36-ask-the-book as chat-731804#q9mx. Read the description, current note and complete discussion first. The discussion contained the scope and merge-conflict CI reports and no reviewer verdicts or separate hand-off comment. The newest OS-L36 spec revision was Control's 5 December specification, older than the starting head a88e7fb22930cb442e495980a5b4e66e376bea2f.

After confirming #2005 and #2006 were merged, ran git fetch origin main and git merge origin/main with no rebase or force-push. The merged main is 4786de60308177cfa45e282560ae340432d526a5. Conflict resolution keeps main's shared models, connector, migrations, routes and inherited MCP tests unchanged. The Reader host preserves the landed search, marks, reference previews, PDF behavior, account-bound reading session and Crash Plan navigation while hosting the Ask actions and panels.

Three GPT-6.2 Sol Max builder subagents handled the Ask implementation, Reader host integration, and Library/test integration. A separate fresh subagent reviews the full diff against main under REVIEW.md before Ready. Current-round review results are recorded in the PR body.

### Done-line evidence

The tests below remain in the task. Local execution results and environment limits are separated in the next section.

| Requirement | Implementation and regression evidence |
| --- | --- |
| Seven passage actions in every layer; Explain, Example, Visualise and Quiz me create anchored turns | PassageActions, anchors, model and usePassageAsk; ask-anchors.test.ts, ask-model.test.ts, ask-sending.test.tsx and tests/node/reader-ask-model.test.mjs cover layers, Unicode, repeated quotes, full selections, the highlight limit, math, pending requests and stable request identities. |
| Phone sheet and wide panel with live pinned answers | ReadingView hosts AskPanel; its open conversation polls every three seconds. reader-ask.spec.ts checks both layouts, the waiting turn, passage-specific drafts and the reply written through tests/fixtures/reader/ask-reply.sql. |
| KaTeX, figures, quick checks, original citations, notes and cards | AskPanel, the shared OS-L37 QuickCheck wrapper and PassageEditor; reader-ask.spec.ts asserts the rendered answer, figure, saved check answer, Original citation and focus, Reader note and atomic card receipt. ask-citations.test.ts and tests/node/reader-ask-citations.test.mjs share real Markdown/LaTeX import, virtual-page and no-attachment transcription regressions. ask-editor.test.tsx checks both card-field limits before dispatch and saving after correction. Native model checks also verify preserved full fallback prompts. |
| Handoff, exact Claude prompt, waiting/connected status, followed section and session writes | useReadAlong and ReadAlongPanel; phone/wide reader-ask.spec.ts cases cover the exact prompt, connection, journal and section navigation. |
| Stop sharing and no-chat fallback | The same E2E suite covers stopping, including from a new tab after the original closes, a superseded handoff, Undo after Stop, full passage/question fallback and selection in the phone PDF sheet. reader-beta-opt-in.mjs checks the default refusal and the owner's explicit opt-in using real migrations. |
| Explained and Crash Library progress from the session | The canonical Library query key is invalidated by session writes and Undo. The E2E starts from the real Library and checks progress after the fake connector writes both layers and after Undo. The native model test checks main's actual libraryBooks calculation, including stale layers. |
| Accessibility and existing reader behavior | reader-ask.spec.ts includes axe on phone and wide. All current-main reader-read.spec.ts cases are retained, with the wide Ask region identified as complementary. |
| Account and retry boundaries | ask-card-account.test.ts, ask-reader-api.test.ts and ask-quick-check.test.tsx cover account changes, exact answer retries and authoritative refreshes. The inherited Reader plan native suites cover account changes, lost responses, saved answers, paragraph navigation, Undo and plan progress. |

### Current local verification

- node --experimental-transform-types --test tests/node/reader-ask-model.test.mjs: 11 passed against production modules and the SQL fake connector, without model mocks. The journal boundary cases verify optional handoff codes, standalone writes and layer clears with and without a code, keeping each visible without attributing it to a chat or offering session Undo without evidence.
- NODE_PATH=<preinstalled runtime modules> node --experimental-transform-types --test tests/node/reader-ask-citations.test.mjs: 5 passed against the real import parser and Original page matcher. The same cases are registered with Vitest in ask-citations.test.ts.
- NODE_PATH=<preinstalled runtime modules> node --experimental-transform-types --test tests/node/reader-plan.test.mjs tests/node/reader-plan-data.test.mjs: 98 passed. The supplemental citation/plan runs use the available Marked 17.0.5; the project locks Marked 18.1.2. They do not replace the locked-dependency Vitest or browser suites. The native suites' fallback does not render KaTeX.
- The direct Node/SQLite fake-connector smoke passed: waiting-to-connected handoff, anchored waiting turn, SQL-written reply and citations/check, Explained and Crash writes, Stop, Crash Undo with Explained retained, and the atomic card receipt.
- node contracts/generate.mjs --check, node scripts/ci/lint.mjs, JavaScript/TypeScript syntax checks for the fixture files, task-scope checks and diff whitespace checks passed. The standalone fixed-position predicate from the existing design-lint test passed across 56 feature stylesheets; the full browser design suite was not run.

### Suites unavailable in this environment

The single npm ci --no-audit --no-fund --fetch-retries=0 --fetch-timeout=20000 attempt failed with HTTP 503 fetching yallist-3.1.1.tgz. It left no project node_modules. No install retry or project dependency change was made.

- npm run typecheck and the production build cannot run: tsc is absent, as are the Vite dependencies.
- The listed and affected Vitest suites cannot run: vitest is absent.
- Full Ask/Reader/Library Playwright, axe and smoke E2E cannot run: the project test runner is absent, and the system Chromium launcher has no underlying browser binary.
- Real-migration Reader SQL suites cannot run: @electric-sql/pglite and native PostgreSQL are absent. The attempted beta opt-in script stops at the missing PGlite import.
- node tests/mcp/reader-figure-bundle.mjs cannot run without esbuild; node scripts/v7/check-kit.mjs cannot run without typescript.

Per the Builder protocol and this continuation's instruction, these environment limits do not hold Ready. CI's fast-gate validates the unavailable suites on the pushed head. Historical tests in the preceding PR body apply only to that preceding head.

Nothing left in the OS-L36 implementation. The owner check remains: after merge, start Read with Claude on a real book and ask about a passage.

Notes for Control: OS-L35 does not retain the calling handoff for standalone figure/check/plan writes or layer clears. This PR displays them as recent book updates with explicit attribution uncertainty; exact chat provenance would require a connector change outside OS-L36's scope.
