import {afterEach, expect, it, vi} from 'vitest';
import {measureScreen} from '../../e2e/helpers/v8-screen-audit';
import {brokenScreen} from '../../fixtures/os-l58-broken-screen';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

it('reports targets, dock overlap, and scaffolding on a broken page', async () => {
  const broken = new DOMParser().parseFromString(brokenScreen, 'text/html');
  document.body.innerHTML = broken.body.innerHTML;
  // jsdom does not lay out boxes. The Playwright test runs this fixture with real geometry and axe.
  const rectangles = new Map<Element, DOMRect>([
    [document.querySelector('main button')!, new DOMRect(0, 0, 16, 16)],
    [document.querySelector('main > button:last-child')!, new DOMRect(50, 780, 100, 48)],
    [document.querySelector('.clipper')!, new DOMRect(0, 50, 20, 20)],
    [document.querySelector('.clipper button')!, new DOMRect(0, 50, 48, 48)],
    [document.querySelector('.v8-primary')!, new DOMRect(155, 780, 100, 48)],
    [document.querySelector('.v8-shell-dock')!, new DOMRect(16, 762, 358, 70)],
    [document.querySelector('nav button')!, new DOMRect(16, 762, 48, 48)],
    [document.querySelector('p')!, new DOMRect(0, 100, 180, 22)],
  ]);
  const checkVisibility = Object.getOwnPropertyDescriptor(Element.prototype, 'checkVisibility');
  const scrollIntoView = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');
  const rangeBounds = Object.getOwnPropertyDescriptor(Range.prototype, 'getBoundingClientRect');
  Object.defineProperty(Element.prototype, 'checkVisibility', {configurable: true, value: () => true});
  Object.defineProperty(Element.prototype, 'scrollIntoView', {configurable: true, value: () => {}});
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', {configurable: true, value: () => new DOMRect(0, 0, 180, 22)});
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function(this: Element) {
    return rectangles.get(this) ?? new DOMRect(0, 0, 390, 844);
  });
  vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(function(this: Element) {
    const rect = this.getBoundingClientRect();
    return Object.assign([rect], {item: (index: number) => index === 0 ? rect : null});
  });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {callback(0); return 1;});
  try {
    expect(await measureScreen()).toEqual({
      targets: ['button (16.0 × 16.0)', 'button "Clipped" (20.0 × 20.0)'],
      dock: ['button.v8-primary "Primary action"', 'button "Last action"'],
      scaffolding: ['Sample preview fixture example'],
    });
  } finally {
    for (const [prototype, property, descriptor] of [
      [Element.prototype, 'checkVisibility', checkVisibility],
      [Element.prototype, 'scrollIntoView', scrollIntoView],
      [Range.prototype, 'getBoundingClientRect', rangeBounds],
    ] as const) {
      if (descriptor) Object.defineProperty(prototype, property, descriptor);
      else Reflect.deleteProperty(prototype, property);
    }
  }
});
