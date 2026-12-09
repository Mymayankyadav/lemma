import {createRequire} from 'node:module';
import type {Page} from '@playwright/test';
import type {AxeResults} from 'axe-core';

const axePath = createRequire(import.meta.url).resolve('axe-core/axe.min.js');

export type ScreenViolations = {
  targets: string[];
  dock: string[];
  scaffolding: string[];
};

/** Runs in Chromium. Measure the interactive element, or its real associated label. */
export async function measureScreen({checkCopy = true}: {checkCopy?: boolean} = {}): Promise<ScreenViolations> {
  const minimum = 48;
  const interactive = [
    'button', 'a[href]', 'input:not([type="hidden"])', 'select', 'textarea', 'summary:first-of-type',
    'audio[controls]', 'video[controls]', '[contenteditable="true"]', '[contenteditable=""]', '[contenteditable="plaintext-only"]',
    '[role="button"]', '[role="link"]', '[role="checkbox"]', '[role="radio"]',
    '[role="switch"]', '[role="tab"]', '[role="option"]', '[role="combobox"]',
    '[role="slider"]', '[role="spinbutton"]', '[role="treeitem"]', '[role="searchbox"]', '[role="menuitem"]', '[role="menuitemcheckbox"]',
    '[role="menuitemradio"]', '[tabindex]:not([tabindex^="-"])',
  ].join(',');
  const modal = [...document.querySelectorAll('dialog[open], [role="dialog"][aria-modal="true"]')]
    .findLast(element => element.checkVisibility({visibilityProperty: true}));
  const root = modal ?? document.body;
  const dock = document.querySelector('.v8-shell-dock');
  const shown = (element: Element) => !element.closest('[inert], [hidden]') &&
    element.checkVisibility({visibilityProperty: true, contentVisibilityAuto: true});
  const styles = new Map<Element, CSSStyleDeclaration>();
  const styleOf = (element: Element) => {
    const known = styles.get(element);
    if (known) return known;
    const style = getComputedStyle(element);
    styles.set(element, style);
    return style;
  };
  const clipped = (overflow: string) => overflow === 'hidden' || overflow === 'clip';
  const scrollable = (overflow: string) => overflow === 'auto' || overflow === 'scroll';
  const hitBoxes = (element: Element) => [...element.getClientRects()].map(({left, right, top, bottom}) => {
    let width = right - left, height = bottom - top;
    let movesX = false, movesY = false;
    const fixed = styleOf(element).position === 'fixed';
    for (const parent of ancestors(element)) {
      // A native dialog is in the top layer, outside its ancestor's clipping box.
      if (modal?.localName === 'dialog' && !modal.contains(parent)) break;
      const {overflowX, overflowY, transform, filter, contain, position} = styleOf(parent);
      if (fixed && transform === 'none' && filter === 'none' && !contain.includes('paint')) continue;
      const scrollX = scrollable(overflowX) && parent.scrollWidth > parent.clientWidth;
      const scrollY = scrollable(overflowY) && parent.scrollHeight > parent.clientHeight;
      if (clipped(overflowX) || clipped(overflowY) || scrollX || scrollY) {
        const box = parent.getBoundingClientRect();
        // Account for the available scrollport without requiring the target
        // to be at the currently visible position in a scrollable list.
        if (scrollX) width = Math.min(width, parent.clientWidth);
        if (scrollY) height = Math.min(height, parent.clientHeight);
        if (clipped(overflowX)) {
          if (!movesX) {left = Math.max(left, box.left); right = Math.min(right, box.right);}
          width = Math.min(width, movesX ? box.width : right - left);
        }
        if (clipped(overflowY)) {
          if (!movesY) {top = Math.max(top, box.top); bottom = Math.min(bottom, box.bottom);}
          height = Math.min(height, movesY ? box.height : bottom - top);
        }
      }
      // The user can scroll an inner pane to reveal the target inside an outer clip.
      movesX ||= scrollX || position === 'fixed';
      movesY ||= scrollY || position === 'fixed';
    }
    return {width: Math.max(width, 0), height: Math.max(height, 0)};
  });
  const name = (element: Element) => {
    const label = element.getAttribute('aria-label') || element.getAttribute('title') ||
      element.textContent?.trim().replace(/\s+/g, ' ').slice(0, 65);
    const selector = element.localName + (element.id ? '#' + element.id : '') +
      [...element.classList].slice(0, 2).map(className => '.' + className).join('');
    return label ? selector + ' "' + label + '"' : selector;
  };
  const elements = [...root.querySelectorAll(interactive)].filter(element =>
    shown(element) && !element.matches('main, [role="main"], .v7-skip-link, .skip-link') &&
    !element.matches('option, datalist *') &&
    // Tabs/menus can use roving tabindex, but noninteractive dialog focus sentinels have no box.
    element.getClientRects().length > 0);
  const targets = new Set<string>();
  for (const element of elements) {
    const labels = element instanceof HTMLInputElement && ['checkbox', 'radio', 'file'].includes(element.type)
      ? [...element.labels ?? []].filter(shown) : [];
    const boxes = [element, ...labels].flatMap(hitBoxes);
    if (boxes.some(({width, height}) => width >= minimum - .01 && height >= minimum - .01)) continue;
    const largest = boxes.reduce((best, box) => box.width * box.height > best.width * best.height ? box : best);
    targets.add(name(element) + ' (' + largest.width.toFixed(1) + ' × ' + largest.height.toFixed(1) + ')');
  }

  const scaffolding = new Set<string>();
  if (checkCopy) {
    const prohibited = /\b(?:samples?|previews?|examples?|fixtures?)\b/i;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement;
      const text = node.textContent?.trim();
      if (!parent || !text || !prohibited.test(text) || !shown(parent) ||
          parent.closest('script, style, noscript, template')) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      if (!range.getBoundingClientRect().width) continue;
      let clipped = false;
      for (let box: Element | null = parent; box; box = box.parentElement) {
        const style = styleOf(box);
        const bounds = box.getBoundingClientRect();
        if (style.opacity === '0' || style.clip === 'rect(0px, 0px, 0px, 0px)' ||
            (style.overflow === 'hidden' && bounds.height <= 1 && bounds.width <= 1)) {
          clipped = true;
          break;
        }
      }
      if (!clipped) scaffolding.add(text.slice(0, 160));
    }
    for (const control of [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input[placeholder], textarea[placeholder]')]) {
      if (shown(control) && control.matches(':placeholder-shown') && prohibited.test(control.placeholder)) {
        scaffolding.add(control.placeholder);
      }
    }
  }

  const dockOverlap = new Set<string>();
  if (!modal && dock && shown(dock) && ['fixed', 'sticky', 'absolute'].includes(styleOf(dock).position)) {
    const content = document.querySelector('main, [role="main"]');
    const controls = elements.filter((element): element is HTMLElement => element instanceof HTMLElement &&
      Boolean(content?.contains(element)) && element.tabIndex >= 0 && !element.matches(':disabled'));
    const last = controls.at(-1);
    const dockControl = dock.querySelector<HTMLElement>('nav a, nav button, button');
    const testOverlap = (element: HTMLElement) => {
      const rect = element.getBoundingClientRect(), bar = dock.getBoundingClientRect();
      if (rect.left < bar.right && rect.right > bar.left && rect.top < bar.bottom && rect.bottom > bar.top) {
        dockOverlap.add(name(element));
      }
    };
    const pinned = controls.filter(element => element.matches('.v8-primary, .v7-primary, button[type="submit"]') &&
      [element, ...ancestors(element)].some(parent => ['fixed', 'sticky'].includes(styleOf(parent).position)));
    for (const element of pinned) testOverlap(element);
    if (last) {
      const previousFocus = document.activeElement;
      const scrollPositions = ancestors(last).map(element => ({element, left: element.scrollLeft, top: element.scrollTop}));
      last.scrollIntoView({block: 'end', inline: 'nearest', behavior: 'instant'});
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      // A user can reveal the dock via keyboard while at the end of the list.
      dockControl?.focus({preventScroll: true});
      testOverlap(last);
      for (const element of pinned) testOverlap(element);
      for (const {element, left, top} of scrollPositions) {
        if (element.scrollLeft !== left || element.scrollTop !== top) element.scrollTo({left, top, behavior: 'instant'});
      }
      if (previousFocus instanceof HTMLElement && previousFocus !== document.body) previousFocus.focus({preventScroll: true});
      else dockControl?.blur();
    }
  }
  return {targets: [...targets], dock: [...dockOverlap], scaffolding: [...scaffolding]};

  function ancestors(element: Element) {
    const parents: Element[] = [];
    for (let parent = element.parentElement; parent; parent = parent.parentElement) parents.push(parent);
    return parents;
  }
}

export async function auditScreen(page: Page, options: {checkCopy?: boolean} = {}) {
  if (!await page.evaluate(() => Reflect.has(window, 'axe'))) await page.addScriptTag({path: axePath});
  const accessibility = await page.evaluate(async () => {
    const {axe} = window as unknown as {axe: {run: () => Promise<AxeResults>}};
    const {violations} = await axe.run();
    return violations.filter(({impact}) => impact === 'serious' || impact === 'critical').map(({id, nodes}) => ({
      id, nodes: nodes.map(({target, failureSummary}) => ({target, failureSummary})),
    }));
  });
  return {...await page.evaluate(measureScreen, options), accessibility};
}
