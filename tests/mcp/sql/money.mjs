// The hosted SQL gate discovers scripts in this directory. Each suite uses its own disposable database.
await import('../money-ledger.mjs');
await import('../money-interactions.mjs');
