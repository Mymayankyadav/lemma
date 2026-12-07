## OS-L13 Workspace navigation

Security opens the read-only chat connections summary and links to Integrations. OS-L14 owns the app-locked Stop all flow. The navigation audit verifies the destination and its controls. With Reader and OS navigation both on, Study links to the Reader Library on mobile while the dock keeps five destinations. The existing Reader tab remains available with classic navigation.

With `osNav` on, the dock and rail use Today, Study, Calendar, Life and Progress. Study opens Review and links to Paths, Cards, Atlas and Practice. The main Study link and the Review segment show the due count. Progress adds a Life segment that compares the owner’s daily sleep, screen time and logged study. The wide Library rail links to Activity, Mail, Memory, Web and Security.

Settings › Beta keeps the device’s choice between Option A and Option B. Option B shows Browser and More, and the Browser page shows collections, recent activity and the Android launcher instructions. `osNav` defaults off and Beta testing enables it with Option A until the device chooses Option B.

`os-navigation.spec.ts` checks the five destinations, hit areas and geometry at 320, 700 and 1100 px, links to the original Study screens, the Progress Life segment and the persisted Beta selection.

The 6 December continuation applies the same exactly-five, 44 px hit-area, bounds, non-overlap, active-link and Library checks to both Option A and Option B at all three widths. The Settings interaction still proves that the owner can choose and persist Option B. The main merge retains the newer workspace-browser link handling and Reader/browser Beta flags.

The Library links depend on `osNav` independently of the Life data flag. If navigation is on while Life data is off, the Life destinations and Security section show a feature-off page with a link to Beta settings. They do not mount Life data readers. The dedicated navigation regression exercises all five Library links in that combination; both flags off retains the existing route gate.

The existing Beta shell, platform, surface-motion and Progress re-entry audits now follow the default Option A routes and Study sections. They keep the reading-focus and visible-focus checks, cover all twelve Library links and eleven Settings sections, and retain the delayed Paths skeleton, motion and first-frame assertions. The motion-performance spec measures Study/Review with its existing 100 ms feedback and 0.05 layout-shift limits. Node syntax parsing and static checks against the production navigation pass; application browser execution remains with CI because frontend dependencies are unavailable here.
