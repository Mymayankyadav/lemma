## OS-L45 · Phone browser results in the Lemma bar

The `universalSearch` flag enables four independently detected `LemmaLife` methods in the trusted Android workspace. The Browser provider sends Personal local searches with `{q, limit}` through the adapter and gives them 50 ms to return. The Browser scope includes open tabs, bookmarks and history. `@tabs` filters the same Personal response to open tabs. In All, the bar groups phone bookmarks with saved collection rows, captures and web activity and identifies the source of each result.

The suggestions provider has a 300 ms budget. The phone checks its Search suggestions setting, and Core suppresses likely codes and card numbers before calling the bridge. Late rows follow the visible results, with Ask last. The Android-capable bar prefers Web for ordinary text when there's no exact Lemma title match in the initial results. Search settings opens the native Browser settings when that method is available. Result selection uses the A23 tab opener when available and the OS-L39 opener on older hosts.

Phone results stay in memory. The account RPC uses the entered text or address host and does not journal queries (S-14). The Search Lemma launcher route consumes `lemmaBar` with the flag on, including an empty value, and replaces the current address while preserving other parameters. A browser without A23 receives the OS-L44 results.

Built against `Mymayankyadav/lemma-android#28` at `d71e55914474fef6d87c0e31ae5815faf602a242`. The Core suite exercises the matching fixture at `tests/fixtures/android/a23-search.json`. [A23 contract](https://github.com/Mymayankyadav/lemma-android/blob/d71e55914474fef6d87c0e31ae5815faf602a242/bridge/contract/a23-search.json)

| Verification | Evidence |
| --- | --- |
| Discovery, exact payloads, failure and flag off | `tests/unit/platform/port.test.ts`, `tests/unit/platform/browser.test.ts` and `tests/unit/platform/a23-search-contract.test.ts` cover native scope, current headers, the unchanged OS-L39 fallback, settings, foreground and background tab opening, and all 13 pinned contract cases. |
| Personal browser provider and web suggestions | `tests/unit/search/browser-providers.test.ts` covers present and absent methods, Private and unsafe reply filtering, query scopes, setting disabled, bridge errors, the secret filter, and the flag off. |
| Grouping, ranking, budgets and privacy | `tests/unit/search/browser-engine.test.ts` exercises the providers through the engine with a fake native bridge, including slow replies, late suggestions, the Saved links union and the S-14 account boundary. |
| Browser chip, Search settings and result selection | `tests/unit/v7/lemma-bar-phone.test.tsx` mounts the bar with the fake native transport. It exercises Browser and `@tabs`, opens native settings and a bookmark, checks that the bookmark leaves device search history empty, and verifies that the indicated Reference opens through the native bridge. |
| Shortcut route and flag off | `tests/unit/v7/lemma-bar-shortcut.test.tsx` exercises both encoded A23 routes through the hash router, a plain document URL, a second shortcut on the mounted router and the disabled flag. |

The fixture copy matches the pinned A23 JSON. Verification on this continuation is listed in the bundle note.

The pinned Browser open method accepts a destination URL, and native suggestions return text strings. Configured-engine search submission requires a destination or query action from A23/B28. On the pinned head, Search the web and suggestion selection use the Google destination through the browser adapter. Android device tests require the canary build and are not runnable here (no KVM).

The on-device Browser provider remains available in All, Browser and `@tabs` while Money is loading, locked or unavailable. Network suggestions for ordinary text resume once the initial Money fetch settles. Recognized Money phrases and cached ledger matches stay on the device. Engine and mounted acceptance cases use the real phone adapter with a fake native transport.

The second review extended the secret filter to 2FA and two-factor labels and punctuation-separated verification, one-time-code, security-code and card-number forms. Seven additional fake-A23 cases assert that the suggestion bridge is never called while those labelled digits are being entered. The provider suite passes all 31 cases.
