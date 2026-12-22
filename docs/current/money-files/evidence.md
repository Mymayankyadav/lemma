## Money and files · Release evidence

`release-matrix.csv` has one row per wave 13 task, with the results that exist today. They come from local runs on 22 December 2026, on base `0ad1f405` with the OS-L105 working tree. All data was synthetic. The matrix is not a release approval. Every wave 13 flag stays off by default; Beta testing turns a flag on for one device only.

- Browser: Chromium at 390 × 844 and 1180 × 820, light and dark, 200% text where the spec file sets it.
- Server: browser cases use recorded replies. The database suites run the real migrations in a local database. No live project was used.
- No phone, Canary build, TalkBack session or connected agent took part.

### Combined journeys

| Journey | Result | Test |
| --- | --- | --- |
| A payment image from the bar, the same image again, then a balance image | One expense of ₹186. The second image is matched to it. The balance shows ₹64 lower, goes to To check and adds no income. | `integration.spec.ts`, both widths |
| Two study sources, the second one interrupted | One path. Only the failed source is sent again. | `integration.spec.ts`, both widths |
| A task file is allowed, revoked, chosen again and launched from the bar | One start with version 2. A lost reply never shows “Access removed”. After Revoke the paused run cannot resume. A new version allows one Resume. Stop waits for a connection and is confirmed once. | `integration.spec.ts`, both widths |
| An input expires while its run waits | The run stays paused, an earlier review cannot resume it, and a fresh review resumes it once. | `revocation.test.ts` |
| A serving is logged, corrected and undone | 2 in stock and 1 toward the goal, then 1 and 2, and back to 2 and 1 after Undo. Spending does not change. | `integration.spec.ts`, both widths |
| A shared chart is removed while visible | Chart, table, text and accessible names lose the value together. The other placement and the built-in figure of ₹4,300 stay. A second owner sees nothing. | `integration.spec.ts`, `revocation.test.ts` |
| All seven wave 13 flags off | Search, Money overview, stock, receipt and New path show their original screens. | `integration.spec.ts`, both widths |

### Activations

| Task | Original route | Bar |
| --- | --- | --- |
| Save a short note | 3, one of them after the text | 2, one of them after the text |

Times and wrong turns were not measured. They need a person and a phone.

### Not verified, stays off

- Every flag combination on the final integration heads.
- Both Android returns, the share sheet, a locked phone and a closed app (A48, A49).
- TalkBack and a real keyboard on a phone.
- A connected agent of either provider, and scheduled or manual pickup (OS-L89, OS-L92).
- The bar journey of OS-L93 on a phone. Its unit and browser cases passed (`docs/current/OS-L93.md`).
- A signed-in session against the live database, and two real owners.
- The remaining UI walk of the wave 13 screens against their designs.
- `tests/mcp/money-measures.test.ts`. Its runtime was not installed for this run.
