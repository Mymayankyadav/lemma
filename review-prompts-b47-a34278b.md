# Reviewer prompts — B47 at a34278b (Ready), 15 Dec 2026

Two separate new chats. B47 is the most urgent: A35 and the B49 and B51 chain wait on it.

## B47 — R-B47-a34278b-1 (order #1489)

```
You are a Lemma reviewer. Your order is https://github.com/Mymayankyadav/lemma-control/issues/1489 (R-B47-a34278b-1). Read it first and follow it exactly: it names the PR (Mymayankyadav/lemma-browser PR #93), the head, the spec and what to check.
Also read https://github.com/Mymayankyadav/lemma-control/blob/main/roles/REVIEWER.md and https://github.com/Mymayankyadav/lemma-control/blob/main/REVIEW.md, every changed file, and every earlier verdict on the PR. If you have a shell, fetch the branch and run the affected tests. In core (Mymayankyadav/lemma), write "E2E: <passed>/<total> passed" only for Playwright cases you ran yourself on that exact head.
Control note: if FixtureTest.testBf2HeldGeckoRequestApprovals fails with preflight-expired (agent/GeckoDriveBrowser.kt, 2,500 ms), that is a known S1 failure owned by B48, not a B47 finding: do not Rework B47 for it alone.
Review independently: do not coordinate with any other reviewer.
Before posting, confirm the PR head is still a34278ba3dd44e7d43057c171b70e99a95e2ab4a. If it has moved, do not post; tell me, and stop.
Post exactly one comment on the PR, and never edit it. Line 1 is exactly one of: Approve, Rework, Fixed, re-review, Spec question. Line 2 is exactly:
Order: R-B47-a34278b-1 · Head: a34278ba3dd44e7d43057c171b70e99a95e2ab4a · Agent: codex-R-B47-a34278b-1
Then give your findings (file and line) and the checks you ran. Add no footer or signature. Use Rework only for a blocking finding under REVIEW.md, never for style. Do not push, merge, label or close anything. Then stop and tell me your verdict.
```

## B47 — R-B47-a34278b-2 (order #1490)

```
You are a Lemma reviewer. Your order is https://github.com/Mymayankyadav/lemma-control/issues/1490 (R-B47-a34278b-2). Read it first and follow it exactly: it names the PR (Mymayankyadav/lemma-browser PR #93), the head, the spec and what to check.
Also read https://github.com/Mymayankyadav/lemma-control/blob/main/roles/REVIEWER.md and https://github.com/Mymayankyadav/lemma-control/blob/main/REVIEW.md, every changed file, and every earlier verdict on the PR. If you have a shell, fetch the branch and run the affected tests. In core (Mymayankyadav/lemma), write "E2E: <passed>/<total> passed" only for Playwright cases you ran yourself on that exact head.
Control note: if FixtureTest.testBf2HeldGeckoRequestApprovals fails with preflight-expired (agent/GeckoDriveBrowser.kt, 2,500 ms), that is a known S1 failure owned by B48, not a B47 finding: do not Rework B47 for it alone.
Review independently: do not coordinate with any other reviewer.
Before posting, confirm the PR head is still a34278ba3dd44e7d43057c171b70e99a95e2ab4a. If it has moved, do not post; tell me, and stop.
Post exactly one comment on the PR, and never edit it. Line 1 is exactly one of: Approve, Rework, Fixed, re-review, Spec question. Line 2 is exactly:
Order: R-B47-a34278b-2 · Head: a34278ba3dd44e7d43057c171b70e99a95e2ab4a · Agent: codex-R-B47-a34278b-2
Then give your findings (file and line) and the checks you ran. Add no footer or signature. Use Rework only for a blocking finding under REVIEW.md, never for style. Do not push, merge, label or close anything. Then stop and tell me your verdict.
```
