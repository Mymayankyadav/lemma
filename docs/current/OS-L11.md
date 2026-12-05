## OS-L11 Life on Today

Today shows up to four Life rows. The Money row shares the same card when both flags are on and Money is visible under its existing settings. It retains the existing Money lock and amount reveal. Settings › Appearance can hide the Life card on this device.

The new migration keeps the original `home_summary()` signature and study fields while adding a first-party Life projection. The existing exam and Money wrappers still add their own keys. The live Today screen reads Home, calendar blocks, study entries, active focus and compact recommendation inputs in one owner-scoped call. The review preview uses the ranked Review queue and the same after-exam cap as Review. The Life projection stays out of the study offline cache.

`tests/mcp/sql/life-today.mjs` verifies the old keys and due queue on a populated account, ownership, OAuth access and the atomic memory decision through the applied migration history. `life-today.spec.ts` counts every REST and Edge call on navigation to Today in a signed-in workspace. It also counts three feature and Settings calls on direct load, when the shell initializes its device registration and change feed independently. Both paths check the 1,500-node budget. The other browser cases check four rows, the visibility switch, the first-use workspace and the original Money position when Life is off.
