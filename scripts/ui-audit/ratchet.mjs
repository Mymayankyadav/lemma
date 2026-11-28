export function countsOf(violations) {
  return Object.fromEntries(Object.entries(violations).map(([rule, matches]) => [rule, matches.length]));
}

export function validateRatchet(table) {
  if (table.version !== 1 || !table.static || !table.scenes || Array.isArray(table.scenes)) {
    throw new Error('Expected a version 1 UI lint ratchet with static and scene counts');
  }
  for (const counts of [table.static, ...Object.values(table.scenes)]) {
    if (!counts || typeof counts !== 'object' || Array.isArray(counts) ||
        Object.values(counts).some(value => !Number.isSafeInteger(value) || value < 0)) {
      throw new Error('UI lint limits must be non-negative integers');
    }
  }
  return table;
}

export function regressions(observed, baseline={}) {
  return Object.entries(observed).flatMap(([rule, count]) => {
    const limit = baseline[rule] ?? 0;
    return count > limit ? [{rule, count, limit}] : [];
  });
}

export function increases(previous, next) {
  const rows = [['static', previous.static ?? {}, next.static ?? {}]];
  for (const [scene, counts] of Object.entries(next.scenes ?? {})) {
    rows.push([scene, previous.scenes?.[scene] ?? {}, counts]);
  }
  return rows.flatMap(([scene, before, after]) => regressions(after, before).map(change => ({scene, ...change})));
}
