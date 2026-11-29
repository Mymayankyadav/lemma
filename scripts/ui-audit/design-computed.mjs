// Browser-side lint. The same production CSS, fixtures and viewports drive the visual gate.
export function measureDesignLint() {
  const roleNames = ['caption', 'supporting', 'body', 'reading', 'lead', 'subhead', 'headline', 'numeric-md', 'title', 'display', 'numeric-xl'];
  const controls = 'button,a[href],input:not([type="hidden"]),select,textarea,summary,[contenteditable="true"],[role="button"],[role="link"],[role="radio"],[role="tab"],[role="switch"],[role="checkbox"],[role="slider"],[role="combobox"],[role="menuitem"],[role="menuitemradio"],[role="menuitemcheckbox"],[role="option"]';
  const buttons = 'button,[role="button"],a.v7-button';
  const results = {
    nonControlRing: [], edgeVersusGrid: [], fillVersusGrid: [], textBelowAA: [], shortTargets: [],
    extraButtonStyles: [], offScaleText: [], extraPrimaryActions: [], primaryUnderDock: [],
    actionColorEdge: [], nearMissKeylines: [], groupTabStops: [],
  };
  const names = node => [node.localName, ...[...node.classList].slice(0, 2)].join('.');
  const view = node => {
    if (!node.checkVisibility({checkVisibilityCSS: true, checkOpacity: true}) ||
        node.closest('[inert],[aria-hidden="true"],.sr-only,.v7-sr-only')) return false;
    const box = node.getBoundingClientRect();
    return box.height > 0 && box.width > 0 && box.bottom > 0 && box.top < innerHeight && box.right > 0 && box.left < innerWidth;
  };

  const body = document.body;
  const dialog = [...document.querySelectorAll('dialog[open],[role="dialog"]')].filter(view).at(-1);
  const scope = dialog ?? body;
  const nodes = [...scope.querySelectorAll('*')].filter(view);
  const probe = document.createElement('span');
  probe.hidden = true;
  body.append(probe);
  const styleOf = getComputedStyle(probe);
  const root = getComputedStyle(body);
  const colorToken = property => {
    if (!root.getPropertyValue(property).trim()) throw new Error('Missing design token ' + property);
    probe.style.color = 'var(' + property + ')';
    return styleOf.color;
  };
  const sizeScale = roleNames.map(role => {
    probe.style.fontSize = 'var(--v7-type-' + role + ')';
    return parseFloat(styleOf.fontSize);
  });
  const action = colorToken('--v7-role-action-bg');
  const focus = colorToken('--v7-role-focus-ring');
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const context = canvas.getContext('2d', {willReadFrequently: true});
  const colors = new Map();
  const color = value => {
    if (!colors.has(value)) {
      const rgb = /^rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(value);
      if (rgb) {
        colors.set(value, [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), rgb[4]?.endsWith('%') ? parseFloat(rgb[4]) / 100 : Number(rgb[4] ?? 1)]);
      } else {
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = '#000';
        context.fillStyle = value;
        context.fillRect(0, 0, 1, 1);
        const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
        colors.set(value, [r, g, b, a / 255]);
      }
    }
    return colors.get(value);
  };
  const composite = (over, under) => under.slice(0, 3).map((channel, index) => channel * (1 - over[3]) + over[index] * over[3]);
  const luminance = value => value.slice(0, 3).reduce((sum, channel, index) => {
    const c = channel / 255;
    return sum + [0.2126, 0.7152, 0.0722][index] * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  }, 0);
  const ratio = (a, b) => {
    const first = luminance(a) + 0.05;
    const second = luminance(b) + 0.05;
    return Math.max(first, second) / Math.min(first, second);
  };
  const page = color(colorToken('--v7-role-surface-page'));
  const card = composite(color(colorToken('--v7-role-surface-raised')), page);
  const border = composite(color(colorToken('--v7-role-border-subtle')), card);
  if (root.backgroundImage.includes('gradient(')) {
    const gradientColors = [...root.backgroundImage.matchAll(/(?:rgba?|hsla?|color|oklch)\([^)]+\)/g)].map(match => color(match[0]));
    const texture = Math.max(1, ...gradientColors.map(line => ratio(composite(line, page), page)));
    const edge = ratio(border, card);
    const fill = ratio(card, page);
    if (edge <= texture) results.edgeVersusGrid.push({edge, texture});
    if (fill <= texture) results.fillVersusGrid.push({fill, texture});
  }
  probe.remove();

  const shortcutAllowList = [
    {selector: 'a[href]', condition: node => getComputedStyle(node).display === 'inline' && Boolean(node.closest('p,li,span'))},
    {selector: '.v7-wk-day,.v7-cal-cell,.v7-date-cell,.v7-chart-mark,[data-v7-chart-mark]', condition: (_node, size) => size >= 24},
  ];
  const textFields = 'textarea,input:not([type]),input[type=text],input[type=search],input[type=email],input[type=url],input[type=number],[contenteditable=true]';
  const buttonStyles = new Map();
  const primary = [];
  const keylines = new Set();
  for (const node of nodes) {
    const style = getComputedStyle(node);
    const box = node.getBoundingClientRect();
    const label = names(node);
    const isControl = node.matches(controls);
    const outline = style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0 && color(style.outlineColor)[3] > 0;
    const focusedShadow = node.matches(':focus') && style.boxShadow !== 'none';
    if (!isControl && (outline || focusedShadow)) results.nonControlRing.push(label);
    if ((outline && style.outlineColor === action && !(node.matches(':focus-visible') && focus === action)) ||
        (parseFloat(style.borderTopWidth) > 0 && style.borderTopColor === action &&
         // N265: a focused text field shows focus with its own border instead of an outline; that is the focus ring.
         !(node.matches(':focus-visible') && node.matches(textFields) && focus === action))) results.actionColorEdge.push(label);
    if (isControl) {
      const sizeBox = node.matches('input[type="checkbox"],input[type="radio"]') && node.closest('label')
        ? node.closest('label').getBoundingClientRect() : box;
      const size = Math.min(sizeBox.width, sizeBox.height);
      if (size < 44 && !shortcutAllowList.some(({selector, condition}) => node.matches(selector) && condition(node, size))) {
        results.shortTargets.push({label, width: sizeBox.width, height: sizeBox.height});
      }
      if (style.backgroundColor === action) primary.push({label, box, node});
    }
    if (node.matches(buttons)) {
      const signature = [style.backgroundColor, style.borderTop, style.borderTopLeftRadius, Math.round(box.height),
        style.fontFamily, style.fontSize, style.fontWeight, style.color].join(' · ');
      if (!buttonStyles.has(signature)) buttonStyles.set(signature, label);
    }
    if (node.matches('h1,h2,h3,article,section,li,.v7-card,.v7-row') && box.width >= innerWidth * 0.35 &&
        box.width < innerWidth - 1 && box.height >= 20) keylines.add(Math.round(box.left));

    if (![...node.childNodes].some(child => child.nodeType === Node.TEXT_NODE && child.textContent.trim()) ||
        node.closest('script,style,.katex-mathml,svg title')) continue;
    const fontSize = parseFloat(style.fontSize);
    if (!node.closest('.katex,.math-keyboard,.tutor-keys,[data-v7-keyboard]') &&
        !sizeScale.some(allowed => Math.abs(allowed - fontSize) < 0.1)) {
      results.offScaleText.push({label, fontSize});
    }
    if (node.closest(':disabled,[aria-disabled="true"]')) continue;
    // Text contrast is computed only on flat backgrounds. The independent axe scan
    // and visual gate cover cases where a gradient/image prevents this calculation.
    const fills = [];
    let opacity = 1;
    let complex = false;
    for (let ancestor = node; ancestor; ancestor = ancestor.parentElement) {
      const computed = getComputedStyle(ancestor);
      opacity *= Number(computed.opacity);
      const fill = color(computed.backgroundColor);
      if (fill[3]) fills.unshift(fill);
      if (ancestor !== body && /(?:url|image|radial|conic|linear-gradient)\(/.test(computed.backgroundImage)) complex = true;
      if (fill[3] === 1) break;
    }
    if (complex) continue;
    const background = fills.reduce((under, over) => composite(over, under), page);
    const foreground = [...color(style.color)];
    foreground[3] *= opacity;
    const actual = ratio(composite(foreground, background), background);
    const threshold = fontSize >= 24 || (fontSize >= 18.666 && Number(style.fontWeight) >= 700) ? 3 : 4.5;
    if (actual < threshold) results.textBelowAA.push({label, actual, threshold});
  }

  results.extraPrimaryActions = primary.slice(1).map(({label}) => label);
  results.extraButtonStyles = [...buttonStyles].slice(4).map(([signature, label]) => ({signature, label}));
  const bars = [...document.querySelectorAll('.v7-dock,.v7-pinned-dock')]
    .filter(view).map(node => ({node, box: node.getBoundingClientRect()}));
  for (const {label, box, node} of primary) {
    if (bars.some(({node: bar, box: rect}) => !bar.contains(node) &&
        box.top < rect.bottom && box.bottom > rect.top && box.left < rect.right && box.right > rect.left)) {
      results.primaryUnderDock.push(label);
    }
  }
  const edges = [...keylines].sort((a, b) => a - b);
  for (let i = 1; i < edges.length; i++) {
    if (edges[i] - edges[i - 1] <= 8) results.nearMissKeylines.push([edges[i - 1], edges[i]]);
  }
  for (const group of nodes.filter(node => node.matches('[role="radiogroup"],[role="tablist"]'))) {
    const items = [...group.querySelectorAll('[role="radio"],[role="tab"]')].filter(view);
    const stops = items.filter(item => item.tabIndex >= 0);
    if (items.length > 1 && stops.length !== 1) results.groupTabStops.push({label: names(group), stops: stops.length});
  }
  return results;
}
