const ROOT = 'html[data-v8]';
const values = tokens => Object.fromEntries(Object.entries(tokens).map(([name, token]) => [name, token.$value]));
const rule = (selectors, roles, extra = '') =>
  `${selectors.join(',\n')} {\n${Object.entries(roles).map(([name, value]) => `  --v8-${name}: ${value};\n`).join('')}${extra}}\n`;

export function generateV8Tokens(document) {
  const {v8, colourThemes} = document;
  let css = '/* OS-L50 · v8 semantic roles and foundations. */\n';
  css += rule([ROOT], values(v8.foundation));

  for (const [id, {mode, raw}] of Object.entries(colourThemes)) {
    // Non-beta flags still get the beta palette when the v8 look is enabled explicitly.
    const palette = {...document.raw[mode], ...document.uiFoundations.raw[mode], ...raw};
    const resolve = roles => Object.fromEntries(Object.entries(roles).map(([name, token]) => {
      const match = /^\{role\.(.+)\}$/.exec(token.$value);
      if (!match || !palette[match[1]]) throw new Error(`Unknown v8 role ${name} in ${id}: ${token.$value}`);
      return [name, palette[match[1]].$value];
    }));
    const roots = [`${ROOT}[data-colour-theme="${id}"]`];
    if (id === 'warm-paper') roots.push(`${ROOT}:not([data-colour-theme])`);
    if (id === 'warm-graphite') roots.push(`${ROOT}:not([data-colour-theme])[data-theme="graph-night"]`);
    const localTheme = `[data-v8-theme="${id}"]`;
    css += rule([...roots, `${ROOT} ${localTheme}`], {...resolve(v8.role), ...values(v8[mode]), ...values(v8.themes[id] ?? {})},
      `  color-scheme: ${mode === 'night' ? 'dark' : 'light'};\n`);
    const high = '[data-contrast="high"]';
    css += rule([...roots.map(root => root + high), `${ROOT}${high} ${localTheme}`], resolve(v8.highContrast));
  }

  css += '@media (max-width: 760px) {\n' + rule([ROOT], values(v8.compact)) + '}\n';
  return css;
}
