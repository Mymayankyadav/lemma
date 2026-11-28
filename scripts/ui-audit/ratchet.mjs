export function countsOf(violations) {
  return Object.fromEntries(Object.entries(violations).map(([rule, matches]) => [rule, matches.length]));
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
