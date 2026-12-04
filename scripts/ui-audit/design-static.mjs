import {readdirSync, readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import ts from 'typescript';

// Use the CSS parser already locked with the production Vite toolchain.
const require = createRequire(import.meta.url);
const {parse} = createRequire(require.resolve('vite/package.json'))('postcss');

// All three are generated from design-tokens.json and checked for drift by check-kit.
// The small TypeScript catalogue supplies the same tokens to pre-paint and Settings previews.
const tokenFiles = new Set(['src/ui/v7/tokens.css', 'src/styles/palette.css', 'src/styles/colourThemes.ts']);
const hex = /#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{4}|[\da-f]{3})(?![\da-z_-])/gi;
const hoverMedia = /\(\s*hover\s*:\s*hover\s*\)/i;
const stackValue = /(?:^|[\s(,])[-+]?\d+(?=$|[\s),])/;
const namedLayer = /var\(\s*--v7-z-[\w-]+\s*\)/;

function stripUrls(value) {
  return value.replace(/url\((?:[^)"']|"[^"]*"|'[^']*')*\)/gi, '');
}

export function scanStyles(file, source) {
  const results = {rawHex: [], rawZIndex: [], unguardedHover: []};
  const hasTokens = tokenFiles.has(file);
  const report = (rule, line, value) => results[rule].push({file, line, value});

  if (file.endsWith('.css')) {
    const sheet = parse(source, {from: file});
    sheet.walkDecls(declaration => {
      const line = declaration.source.start.line;
      if (!hasTokens) {
        for (const match of stripUrls(declaration.value).matchAll(hex)) report('rawHex', line, match[0]);
      }
      if (declaration.prop.toLowerCase() === 'z-index' && stackValue.test(declaration.value) &&
          !namedLayer.test(declaration.value)) {
        report('rawZIndex', line, declaration.value);
      }
    });
    sheet.walkRules(rule => {
      if (!/(?<!\\):hover\b/.test(rule.selector)) return;
      for (let ancestor = rule.parent; ancestor; ancestor = ancestor.parent) {
        if (ancestor.type === 'atrule' && ancestor.name === 'media' &&
            ancestor.params.split(',').every(query => hoverMedia.test(query))) return;
      }
      report('unguardedHover', rule.source.start.line, rule.selector);
    });
    return results;
  }

  const code = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true,
    file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const strings = [
    ts.SyntaxKind.StringLiteral, ts.SyntaxKind.NoSubstitutionTemplateLiteral,
    ts.SyntaxKind.TemplateHead, ts.SyntaxKind.TemplateMiddle, ts.SyntaxKind.TemplateTail,
  ];
  const visit = node => {
    if (ts.isPropertyAssignment(node) && /^['"]?zIndex['"]?$/.test(node.name.getText(code)) &&
        stackValue.test(node.initializer.getText(code).replace(/['"]/g, ''))) {
      report('rawZIndex', code.getLineAndCharacterOfPosition(node.getStart(code)).line + 1, node.initializer.getText(code));
    }
    if (strings.includes(node.kind)) {
      const value = node.text;
      const line = code.getLineAndCharacterOfPosition(node.getStart(code)).line + 1;
      for (const match of hasTokens ? [] : stripUrls(value).matchAll(hex)) {
        if (match[0] === value || value[match.index - 1] === '[') report('rawHex', line, match[0]);
      }
      for (const token of value.split(/\s+/)) {
        if (/(?:^|:)-?z-(?:\d+|\[-?\d+\])$/.test(token)) report('rawZIndex', line, token);
        if (/(?:^|:)hover:/.test(token) && !/\[@media\(hover:hover\)\]/.test(token)) {
          report('unguardedHover', line, token);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(code);
  return results;
}

export function scanSource(root='src') {
  const paths = readdirSync(root, {recursive: true, withFileTypes: true})
    .filter(entry => entry.isFile() && /\.(?:css|tsx?)$/.test(entry.name))
    .map(entry => join(entry.parentPath, entry.name)).sort();
  const results = {rawHex: [], rawZIndex: [], unguardedHover: []};
  for (const path of paths) {
    const found = scanStyles(path, readFileSync(path, 'utf8'));
    for (const [rule, matches] of Object.entries(found)) results[rule].push(...matches);
  }
  return results;
}
