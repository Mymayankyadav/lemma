## incident #2023 · Reader styles use the dock for fixed positioning

Claimed by `chat-926484#bwvk` from `main` at `454ec9808f60fa706f3daa5060b562d575c9a042`.

### Scope and plan

- Remove only `position: fixed` from the native modal reference peek.
- Render the selected-text marking controls through the shared v7 Dock, preserving their group label, keyboard behavior, modal portal and clearance above bottom navigation.
- Keep the design lint unchanged and add focused reader regression coverage.
- Run the v7 design lint, reader marks and reference-peek tests, and v7 overlap checks at 390 × 844.

### Verification

Implementation, focused tests and independent self-review are in progress.
