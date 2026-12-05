## OS-L11 Life on Today

Today shows up to four Life rows. The Money row shares the same card when both flags are on and Money is visible under its existing settings. It retains the existing Money lock and amount reveal. Settings › Appearance can hide the Life card on this device.

The new migration keeps the original `home_summary()` signature and study fields while adding a first-party Life projection. The existing exam and Money wrappers still add their own keys. The live Today screen reads Home, calendar blocks, study entries, active focus and compact recommendation inputs in one owner-scoped call. Beta Today uses that snapshot with the existing Settings and agenda reads. The Life projection stays out of the study offline cache.

`tests/mcp/sql/life-today.mjs` verifies the old keys, ownership, OAuth access and the atomic memory decision through the applied migration history. `life-today.spec.ts` verifies the three feature API requests on a populated Beta workspace, the 1,500-node budget, four rows, the visibility switch and the original Money position when Life is off.
