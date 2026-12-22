## OS-L93 · The bar across entry points and failure states

This member adds tests and evidence. It registers no flag. The comparison is between Search with the wave 13 flags off, which is today's Search, and the same Search with them on. The unit cases switch all seven flags. The browser cases switch `actionBar`, `fileIntake` and `moneyWorkspace`. The checks run on the synthetic demo account and on synthetic fixtures. The full list is in [action-bar/evidence.csv](action-bar/evidence.csv), in the layout of the release matrix.

### Three requests on both routes

Measured on 22 December 2026 in Chromium with the production build, at 390 × 844 and 1180 × 820, in day and night, at 200% text. A tap is a press on a control, or Enter. Opening Search counts as one. The count was the same in all four runs of a route.

| Request | Today's route | Taps | With the bar | Taps |
| --- | --- | --- | --- | --- |
| Open the current checkpoint of one path | Path card on Today, then the checkpoint | 2 | Search, the path's name, Open checkpoint | 2 |
| Start 25 minutes on that checkpoint | Search, `/timer 25 topology`, then back, close, path and checkpoint. The timer is not linked. | 6 | Search, `focus for 25 minutes on topology`, Start & open. The timer is linked. | 2 |
| Keep one line | Search, `/note`, Enter | 2 | Search, `note`, Save note | 2 |

The time is from the input event to the first drawn result. Each run takes the middle of five samples, and the table gives the lowest and highest of the four runs. The demo account reads from the device, so a live account adds its network time to the path and timer cards. That was not measured.

| First result | Today's Search | With the bar |
| --- | --- | --- |
| Path card | No path row in the demo account | 25 to 27 ms |
| 25-minute timer | 20 to 25 ms | 25 to 28 ms |
| Note | 16 to 19 ms | 14 to 20 ms |

The same test during heavy load on the machine gave 149 to 196 ms for the path card, 66 to 117 ms and 139 to 193 ms for the timer, and 21 to 48 ms and 74 to 115 ms for the note.

### What the comparison shows

- The linked timer is the clear gain. The other two requests take the same number of taps. Opening a path from Today needs no typing, so the bar is no shortcut there.
- On a quiet machine both routes show their first result within 30 ms. Under heavy load the bar was slower than today's Search. Its card also needs one read of the path, or the draft editor, before it can show. No test asserts these times.
- By keyboard, Start & open is eight Tab presses away from the field, because the scope chips come before the card.
- A reload keeps a running timer and drops an unsaved note. Drafts are in memory only.
- With the action bar off, an Enter event from an input method that is still composing runs a selected command. This was seen in a unit run with a synthetic event. With the bar on, composing text is never searched or run. The off case is today's behavior and is unchanged here.

### Copy

The left column of UI.md section 3 and the demo wording of section 1.9 were searched for in `src`. No string on the bar's screens differs from section 3, and no demo wording was found. `To review` remains in the older Money look and as the accessible name of the Money review queue. The browser journeys check the visible text of each step for the same wording.

### Verification

- `tests/unit/search/action-journey.test.tsx`: 16 cases. They cover typing without effects, private phrases, one linked timer, one capture, the edited request, the fallback destination, one run, no purchase, a stale path and an ended session. The timer and capture case runs with both providers connected, with none and with failing calls, and expects the same answers. Two product lines were changed on purpose to check the test. Letting Enter run every row fails the first group. Removing the private hint fails the second.
- `tests/e2e/action-bar/journey.spec.ts`: 12 cases, passed locally with one worker and no retry. The run with all affected browser specs passed 153 cases.
- `tests/unit/v7/search-privacy.test.tsx` passes unchanged.

### Not covered

TalkBack, a physical phone, a live phone handoff, a live provider pickup and a live account were not available. The demo account has no account index, so a path row in today's Search is covered by a unit case only. Killing the native app is covered by a page reload only.
