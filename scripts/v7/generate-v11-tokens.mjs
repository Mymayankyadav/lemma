// V11-01 · v11 metrics and mark colours from design-tokens.json `v11`, written after the v8 roles in palette.css.
// They apply only with html[data-v8][data-v11] (the v11Look flag, which needs v8Look).
const ROOT = 'html[data-v8][data-v11]';
const values = tokens => Object.fromEntries(Object.entries(tokens).map(([name, token]) => [name, token.$value]));
const rule = (selectors, tokens) =>
  `${selectors.join(',\n')} {\n${Object.entries(values(tokens)).map(([name, value]) => `  --v11-${name}: ${value};\n`).join('')}}\n`;

export function generateV11Tokens(document) {
  const {v11, colourThemes} = document;
  if (!v11) return '';
  let css = '/* V11-01 · v11 header, tab, strip and rail metrics and the mark colours. */\n';
  css += rule([ROOT], v11.foundation);
  const byMode = {day: [`${ROOT}:not([data-colour-theme]):not([data-theme="graph-night"])`], night: [`${ROOT}:not([data-colour-theme])[data-theme="graph-night"]`]};
  for (const [id, {mode}] of Object.entries(colourThemes)) byMode[mode].push(`${ROOT}[data-colour-theme="${id}"]`, `${ROOT} [data-v8-theme="${id}"]`);
  css += rule(byMode.day, v11.day);
  css += rule(byMode.night, v11.night);
  css += '@media (min-width: 900px) {\n' + rule([ROOT], v11.wide) + '}\n';
  return css;
}
