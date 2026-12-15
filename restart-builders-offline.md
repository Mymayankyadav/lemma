# Restart messages for the builder chats (offline flow, 15 Dec 2026)

Paste one message into each builder chat.

## Wave 1 (chat-414486#ixrs: browser kit and OS-F11)

```
Control update, 15 Dec 2026 (replaces every earlier instruction about GitHub):

The crew GitHub account mayankyadav1999 is suspended for high-volume automated activity. From now on you never use any GitHub account, never push, never comment, and never open or edit pull requests. Your local clones and branches are still valid. Keep working on them.

New flow, using Google Drive (use your Google Drive connector):
- Folder "Lemma exchange": https://drive.google.com/drive/folders/1O__At41Eqta3QvzEoIpSSdsIMqg9weFU
- Read "README - how this folder works" first.
- Questions go at the end of the Google Doc "QUESTIONS" in that folder ("QUESTION: <task> · chat-414486#ixrs"). Control answers there. Do not use lemma-control #1433.
- When a task is done offline (every non-emulator test you can run is green), upload one patch series to patches/<TASK>/ (git format-patch <the base the PR is on>..HEAD --stdout > <TASK>-<base sha7>-<n>.patch). Put a short <TASK>-<n>.md beside it with the base, the head sha, the Done table and the tests with their counts. Then add "READY TO PUSH: <TASK> <file>" to QUESTIONS.
- Control pushes it once to the existing PR branch, starts CI and the device run, and writes the results in QUESTIONS. If something fails, fix it offline and upload <n+1>. Batch your fixes: one upload per round.

Your current work, from the last device runs:
- B48 3f088e9: testInfiniteList fails (point scroll, page map never shows the expected page).
- B49 8b17e38: 5 failures, including B49SwitchFixture.testNarrowTargetsFilledFormStayAndBlankReplacement and B40SurfaceScreenshotTest.testFullscreenRotationWithThePersonalBrowser.
- OS-F11: the main merge with OS-L66, plus the Private nested-schema isolation fix.
- B50 4041b74 and B52 05f5d52 are in review. Keep them unchanged unless a review in reviews/ asks for a fix.
Keep working until the Owner posts STOP APPROVED in QUESTIONS.
```

## Wave 2 (chat-449707#js9r: core and Android)

```
Control update, 15 Dec 2026 (replaces every earlier instruction about GitHub):

The crew GitHub account mayankyadav1999 is suspended for high-volume automated activity. From now on you never use any GitHub account, never push, never comment, and never open or edit pull requests. Your local clones and branches are still valid. Keep working on them.

New flow, using Google Drive (use your Google Drive connector):
- Folder "Lemma exchange": https://drive.google.com/drive/folders/1O__At41Eqta3QvzEoIpSSdsIMqg9weFU
- Read "README - how this folder works" first.
- Questions go at the end of the Google Doc "QUESTIONS" in that folder ("QUESTION: <task> · chat-449707#js9r"). Control answers there. Do not use lemma-control #1433.
- When a task is done offline (every non-emulator test you can run is green), upload one patch series to patches/<TASK>/ (git format-patch <the base the PR is on>..HEAD --stdout > <TASK>-<base sha7>-<n>.patch). Put a short <TASK>-<n>.md beside it with the base, the head sha, the Done table and the tests with their counts. Then add "READY TO PUSH: <TASK> <file>" to QUESTIONS.
- Control pushes it once to the existing PR branch, starts CI and the device runs (browser-device and the registered runners), and writes the results in QUESTIONS. If something fails, fix it offline and upload <n+1>. Batch your fixes: one upload per round.

Your current work, from the last device runs:
- AB74 b799b46: the BrowserEntry runner died before any test started (logcat.txt in artifact browser-device-phone-day-none-b799b46…, run 49609109709), and the siteaccess journey failed with "The fixture could not take browser focus" (SiteAccessApprovalInstrumentation.java:421, run 49609479961). Fix both offline. They block A36, A37 and A38.
- A36, A37 and A38: merge the Control pins you already have (rules/kit-pin-b48-a36 0144dc0, rules/kit-pin-b49-a37 b5eb80b, rules/kit-pin-b52-a38 a4ee3a8) and AB74's fix.
- OS-L64: the Elevated routing fix and need_fact revision 2. OS-L65 ec65cd9 is waiting for its reviews.
Keep working until the Owner posts STOP APPROVED in QUESTIONS.
```
