// V12 · the v12 colour table, chrome metrics and mark colours from design-tokens.json `v12`, written after the v8 roles
// in palette.css. They apply only with html[data-v8][data-v12] (the v12Look flag, which needs v8Look).
// Warm paper and Warm graphite take the v12 table and re-point the v8 roles to it, so page content and chrome draw
// from one table; other colour themes keep their palette and derive the v12 roles from their v8 roles.
// High contrast keeps the v8 high-contrast roles.
const ROOT = 'html[data-v8][data-v12]';
const NOT_HC = ':not([data-contrast="high"])';
const value = token => typeof token === 'object' ? token.$value : token;
const block = (selectors, vars) =>
  `${selectors.join(',\n')} {\n${Object.entries(vars).map(([name, v]) => `  ${name}: ${v};\n`).join('')}}\n`;
const v12Vars = tokens => Object.fromEntries(Object.entries(tokens).map(([name, token]) => [`--v12-${name}`, value(token)]));

export function generateV12Tokens(document) {
  const {v12, colourThemes} = document;
  if (!v12) return '';
  const derived = {...v12Vars({mark: ''}), ...Object.fromEntries(Object.entries(v12.v8Roles).map(([v8, role]) => [`--v12-${role}`, `var(--v8-${v8})`]))};
  delete derived['--v12-mark'];
  derived['--v12-hairline'] = 'color-mix(in srgb, var(--v8-border) 62%, var(--v8-page))';
  derived['--v12-on-accent'] = 'var(--v8-on-accent)';
  let css = '/* V12 · the v12 colour table, chrome metrics and mark colours. */\n';
  css += block([ROOT], {...v12Vars(v12.foundation), ...derived});
  const keep = ['mark-tile', 'mark-ink', 'art-panel', 'art-filter', 'scrim', 'shadow-nav', 'shadow-sheet'];
  const kept = mode => v12Vars(Object.fromEntries(keep.map(name => [name, v12[mode][name]])));
  // The mark, scrim, shadows and artwork treatment follow the mode in every colour theme and in high contrast.
  css += block([ROOT], kept('day'));
  const nightThemes = Object.entries(colourThemes).filter(([, theme]) => theme.mode === 'night')
    .flatMap(([id]) => [`${ROOT}[data-colour-theme="${id}"]`, `${ROOT} [data-v8-theme="${id}"]`]);
  css += block([`${ROOT}:not([data-colour-theme])[data-theme="graph-night"]`, ...nightThemes], kept('night'));
  for (const mode of ['day', 'night']) {
    const table = v12[mode];
    const v8 = Object.fromEntries(Object.entries(v12.v8Roles).map(([v8Name, role]) => [`--v8-${v8Name}`, value(table[role])]));
    const own = mode === 'day'
      ? [`${ROOT}:not([data-colour-theme]):not([data-theme="graph-night"])${NOT_HC}`, `${ROOT}[data-colour-theme="warm-paper"]${NOT_HC}`, `${ROOT}${NOT_HC} [data-v8-theme="warm-paper"]`]
      : [`${ROOT}:not([data-colour-theme])[data-theme="graph-night"]${NOT_HC}`, `${ROOT}[data-colour-theme="warm-graphite"]${NOT_HC}`, `${ROOT}${NOT_HC} [data-v8-theme="warm-graphite"]`];
    css += block(own, {...v12Vars(table), ...v8});
  }
  return css;
}
