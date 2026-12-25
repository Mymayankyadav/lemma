import type {Page} from '@playwright/test';
import {auditScreen} from './v8-screen-audit';

/** V12 QA gate (V11-09, read as v12): the flags every v12 check opens with. Beta testing also turns v12Look on. */
export const V12_FLAGS = 'v6Shell,v7Shell,v8Look,v12Look,osNav,money,moneyChat,moneyInvest,moneySupplies,moneyAdvanced,life,lifeBriefing,lifeCapture,captureMenu,-moneyWorkspace';

export type V12Finding = {rule: string; element: string; detail: string};

/** Runs in Chromium: the v12 rules (spec sections 4 to 8) on what is shown now. */
export function measureV12(): V12Finding[] {
  const findings: V12Finding[] = [];
  // Decorative pictures (the mark, bar icons) are aria-hidden but still drawn: `drawn` counts them, `shown` is for content.
  const drawn = (element: Element) => !element.closest('[inert], [hidden]') &&
    element.checkVisibility({visibilityProperty: true, opacityProperty: true});
  const shown = (element: Element) => drawn(element) && !element.closest('[aria-hidden="true"]');
  const describe = (element: Element) => {
    const label = element.getAttribute('aria-label') ?? (element.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
    const classes = typeof element.className === 'string' ? element.className.trim().split(/\s+/).filter(Boolean).slice(0, 2) : [];
    return `${element.localName}${element.id ? '#' + element.id : ''}${classes.map(name => '.' + name).join('')}${label ? ` "${label}"` : ''}`;
  };
  const wide = innerWidth >= 900;
  const modal = [...document.querySelectorAll('dialog[open], [role="dialog"][aria-modal="true"]')].findLast(shown);
  const root = modal ?? document.body;

  // 44 x 44 hit areas. A visually hidden element (1 px, skip links) and a link inside running text are exempt.
  const interactive = 'button, a[href], input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="link"], [role="tab"], ' +
    '[role="switch"], [role="checkbox"], [role="radio"], [role="option"], [role="menuitem"], [role="slider"]';
  for (const element of root.querySelectorAll(interactive)) {
    if (!shown(element)) continue;
    const target = element.matches('input[type="checkbox"], input[type="radio"]') ? element.closest('label') ?? element : element;
    let {width, height} = target.getBoundingClientRect();
    if (width <= 2 || height <= 2) continue;
    // A hit area drawn by an absolutely placed ::before or ::after (chips: 36 visual, 44 hit) counts.
    for (const pseudo of ['::before', '::after']) {
      const extra = getComputedStyle(target, pseudo);
      if (extra.content === 'none' || extra.content === 'normal' || extra.position !== 'absolute' || extra.display === 'none') continue;
      width = Math.max(width, parseFloat(extra.width) || 0);
      height = Math.max(height, parseFloat(extra.height) || 0);
    }
    const style = getComputedStyle(target);
    if (style.display === 'inline' && target.parentElement && (target.parentElement.textContent ?? '').trim() !== (target.textContent ?? '').trim()) continue;
    if (width < 43.5 || height < 43.5) findings.push({rule: 'target-44', element: describe(element), detail: `${Math.round(width)}x${Math.round(height)}`});
  }

  // No text under 12 px; maths at 16 px or more.
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const small = new Set<Element>();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!parent || !(node.textContent ?? '').trim() || small.has(parent) || parent.closest('.katex, script, style, noscript')) continue;
    if (!shown(parent)) continue;
    const {width, height} = parent.getBoundingClientRect();
    if (width <= 2 || height <= 2) continue;
    const size = parseFloat(getComputedStyle(parent).fontSize);
    if (size < 11.95) {small.add(parent); findings.push({rule: 'text-12', element: describe(parent), detail: `${size}px`});}
  }
  for (const maths of root.querySelectorAll('.katex')) {
    if (!shown(maths) || maths.parentElement?.closest('.katex')) continue;
    const size = parseFloat(getComputedStyle(maths).fontSize);
    if (size < 15.95) findings.push({rule: 'maths-16', element: describe(maths), detail: `${size}px`});
  }

  // One header component; bars 56 (phone) or 64 (tablet and desktop) high; bar icons 22.
  // The kit's specimens (its tier samples and the v8 AppBar sample) are not the page's bar.
  const bars = [...document.querySelectorAll('header.v12-appbar')].filter(bar => shown(bar) && !bar.closest('.v8-kit-panel'));
  if (!modal && bars.length !== 1) findings.push({rule: 'one-bar', element: bars.map(describe).join(' | ') || 'none', detail: `${bars.length} bars`});
  for (const bar of [...bars, ...[...document.querySelectorAll('.v12-sheet-head')].filter(shown)]) {
    const height = Math.round(bar.getBoundingClientRect().height);
    if (bar.matches('header.v12-appbar') && height !== (wide ? 64 : 56)) findings.push({rule: 'bar-height', element: describe(bar), detail: `${height}px`});
    for (const icon of bar.querySelectorAll('svg')) {
      if (!drawn(icon) || icon.closest('.v12-mark')) continue;
      const {width} = icon.getBoundingClientRect();
      if (Math.round(width) !== 22) findings.push({rule: 'icon-22', element: describe(icon.closest('button, a') ?? icon), detail: `${Math.round(width)}px`});
    }
  }

  // A hub bar names the hub, never the section (spec section 6).
  for (const bar of bars.filter(bar => bar.getAttribute('data-tier') === 'hub')) {
    const title = (bar.querySelector('.v12-title')?.textContent ?? '').trim();
    if (!['Today', 'Study', 'Calendar', 'Life', 'Progress'].includes(title)) findings.push({rule: 'hub-name', element: describe(bar), detail: title || 'no title'});
  }

  // The mark: in the phone hub bar only; on tablet and desktop only in the rail. The v9.4 ℓ and wordmarks count too.
  const hub = bars.some(bar => bar.getAttribute('data-tier') === 'hub');
  const marks = [...document.querySelectorAll('.v12-mark, .v7-brand-mark, .v7-wordmark, .v7-signin-mark')].filter(mark => drawn(mark) && !mark.closest('.v8-kit-panel'));
  const barMarks = marks.filter(mark => mark.closest('header.v12-appbar'));
  const railMarks = marks.filter(mark => mark.closest('.v12-rail'));
  const elsewhere = marks.filter(mark => !barMarks.includes(mark) && !railMarks.includes(mark) && !mark.closest('.v7-welcome, .v12-lockup-page'));
  if (!wide && barMarks.length !== (hub ? 1 : 0)) findings.push({rule: 'mark', element: `${bars[0]?.getAttribute('data-tier') ?? 'no'} bar`, detail: `${barMarks.length} marks in the bar`});
  if (wide && barMarks.length) findings.push({rule: 'mark', element: 'wide bar', detail: `${barMarks.length} marks in the bar`});
  for (const mark of elsewhere) findings.push({rule: 'mark', element: describe(mark), detail: 'a mark outside the bar and rail'});
  return findings;
}

export async function auditV12(page: Page) {
  const findings = await page.evaluate(measureV12);
  const {accessibility} = await auditScreen(page, {checkCopy: false});
  for (const issue of accessibility) for (const node of issue.nodes)
    findings.push({rule: `axe:${issue.id}`, element: node.target.join(' '), detail: node.failureSummary?.split('\n')[1]?.trim() ?? ''});
  return findings;
}
