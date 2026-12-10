import assert from 'node:assert/strict';
import type {Locator} from '@playwright/test';
import type {collapseReaderChrome, select as selectPassage} from '../../e2e/reader/selection';

export const selectionLayouts = [
  {name: 'wide chrome expands after upward scrolling', height: 820, bottom: 712, lineHeight: 24},
  {name: 'phone pane ends above the viewport bottom', height: 844, bottom: 620, lineHeight: 24},
  {name: 'wide multiline selection stays fully inside the pane', height: 820, bottom: 712, lineHeight: 64},
] as const;

export async function checkCollapsedViewport(collapse: typeof collapseReaderChrome) {
  let scrollTop = 0, collapsed = false;
  const scroller = {
    scrollHeight: 3000,
    get clientHeight() {return collapsed ? 650 : 458;},
    get scrollTop() {return scrollTop;},
    set scrollTop(value: number) {
      const previous = scrollTop;
      scrollTop = Math.max(0, Math.min(value, this.scrollHeight - this.clientHeight));
      const next = scrollTop;
      queueMicrotask(() => {
        if (next < 24 || next <= previous - 12) collapsed = false;
        else if (next > 80 && next >= previous + 48) collapsed = true;
        const maximum = scroller.scrollHeight - scroller.clientHeight;
        if (scrollTop > maximum) scroller.scrollTop = maximum;
      });
    },
  };
  const savedWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const savedFrame = Object.getOwnPropertyDescriptor(globalThis, 'requestAnimationFrame');
  Object.defineProperty(globalThis, 'window', {configurable: true, value: {innerHeight: 820}});
  Object.defineProperty(globalThis, 'requestAnimationFrame', {configurable: true,
    value: (callback: (time: number) => void) => queueMicrotask(() => callback(0))});
  try {
    const reading = {
      evaluate: (callback: (element: typeof scroller) => unknown) => callback(scroller),
      page: () => ({evaluate: (callback: () => unknown) => callback()}),
    } as unknown as Locator;
    await collapse(reading);
    assert.equal(collapsed, true, 'viewport growth must not clamp the scroll upward and reveal chrome again');
    assert.ok(scrollTop > 80);
    assert.ok(scrollTop + scroller.clientHeight < scroller.scrollHeight);
  } finally {
    if (savedWindow) Object.defineProperty(globalThis, 'window', savedWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    if (savedFrame) Object.defineProperty(globalThis, 'requestAnimationFrame', savedFrame);
    else Reflect.deleteProperty(globalThis, 'requestAnimationFrame');
  }
}

/** Geometry fixture for the real browser helper, including deferred chrome reflow. */
export async function checkLowerSelection(select: typeof selectPassage, layout: typeof selectionLayouts[number]) {
  const quote = 'Take a Cauchy sequence in the compact space.';
  let scrollTop = 1000, collapsed = true, start = 0, end = 0, selections = 0;
  let selected: unknown;
  const scroller = {
    get scrollTop() {return scrollTop;},
    set scrollTop(value: number) {
      const previous = scrollTop;
      scrollTop = Math.max(0, Math.min(3000, value));
      const next = scrollTop;
      queueMicrotask(() => {
        if (next < 24 || next <= previous - 12) collapsed = false;
        else if (next > 80 && next >= previous + 48) collapsed = true;
      });
    },
    getBoundingClientRect: () => ({top: collapsed ? 126 : 254, bottom: layout.bottom + (collapsed ? 64 : 0)}),
  };
  const node = {textContent: 'Before. ' + quote + ' After.', parentElement: {closest: () => scroller}};
  const range = {
    startContainer: node,
    setStart: (_node: unknown, offset: number) => {start = offset;},
    setEnd: (_node: unknown, offset: number) => {end = offset;},
    getBoundingClientRect: () => {
      const top = scroller.getBoundingClientRect().top + 1374 - scrollTop;
      return {top, bottom: top + layout.lineHeight, height: layout.lineHeight};
    },
  };
  const globals = {
    window: {innerHeight: layout.height},
    NodeFilter: {SHOW_TEXT: 4},
    requestAnimationFrame: (callback: (time: number) => void) => queueMicrotask(() => callback(0)),
    document: {
      createTreeWalker: () => {let visited = false; return {nextNode: () => {if (visited) return null; visited = true; return node;}};},
      createRange: () => range,
      getSelection: () => ({removeAllRanges: () => {selected = undefined;}, addRange: (value: unknown) => {selected = value;}}),
      dispatchEvent: () => {selections++;},
    },
  };
  const saved = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, {configurable: true, value});
  try {
    const handle = {evaluate: (callback: (value: typeof range) => unknown) => callback(range)};
    const passage = {
      evaluateHandle: async (callback: (element: object, value: string) => unknown, text: string) => {
        callback({}, text);
        return handle;
      },
      page: () => ({evaluate: (callback: () => unknown) => callback()}),
    } as unknown as Locator;
    await select(passage, quote, true);
    const bounds = range.getBoundingClientRect(), pane = scroller.getBoundingClientRect();
    assert.equal(node.textContent.slice(start, end), quote);
    assert.equal(selected, range);
    assert.equal(selections, 1);
    assert.ok(bounds.top > layout.height / 2, `selection must remain low enough to test the Ask overlay: ${bounds.top}`);
    assert.ok(bounds.top >= pane.top, `selection starts above the pane: ${bounds.top} < ${pane.top}`);
    assert.ok(bounds.bottom <= pane.bottom, `selection ends below the pane: ${bounds.bottom} > ${pane.bottom}`);
  } finally {
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
}
