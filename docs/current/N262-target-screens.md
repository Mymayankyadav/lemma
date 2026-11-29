## N262 · Target screens, existing Beta testing and four colour themes

Owner follow-up, 29 November 2026 · Agent: chat-7305#m4xq.

The owner requested that PR #1903 achieve the attached Today, first-run, Atlas map and Layers, Path, Tutor reading/scratch and Calendar screens, including the additional ZIP references. Three GPT-6.2 Sol agents at max effort work on Today/Calendar, Atlas/Path and Tutor; integration, shared components, theme switching and validation are coordinated in the same branch.

### Rollout

The dedicated `uiFoundations`, `uiScreens` and `todayNextStep` flags are removed. The existing Settings → Advanced → Beta testing preference controls the complete UI preview, including route/loading behavior, sheets, shared states and the target screens. It applies immediately and persists on the device. Unrelated feature flags and backend release checks remain in place.

### Colour themes

Settings → Appearance includes Warm Paper, Warm Graphite, Catppuccin Latte and Catppuccin Latte Dark from the owner's four-theme swatch attachment. Day/Night/Auto operates within the selected colour family. Palette roles and the small theme catalogue are generated from `design-tokens.json`; the saved palette is applied before the app paints and to browser chrome. The warm beta palette retains the earlier approved Option A surface hierarchy.

### Implementation and validation

Progress checkpoint: shared beta integration and theme support are implemented; the three screen workstreams and integrated validation are in progress. A final section will record completed checks and concrete remaining limitations. No physical-device or assistive-technology pass is implied by desktop browser tests.
