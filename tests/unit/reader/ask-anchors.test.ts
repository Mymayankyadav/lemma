import { describe, expect, it } from 'vitest';
import { quotedRange, restorePassageText, selectedPassage } from '../../../src/features/reader/ask/anchors';
import { passageKey } from '../../../src/features/reader/ask/model';

function mount(layer = 'explained', html = '<p>🌱 First uses <em>the same quote</em>.</p><p>Second uses <b>the same quote</b> again.</p>') {
  const pane = document.createElement('article');
  pane.dataset.readerPassage = layer;
  pane.innerHTML = html;
  const root = document.createElement('div');
  root.append(pane);
  return { pane, root };
}

describe('passage anchors', () => {
  it('captures only selected text, with Unicode offsets, and restores the right repetition', () => {
    const { pane, root } = mount();
    const range = document.createRange();
    range.selectNodeContents(pane.querySelector('b')!);
    const capture = selectedPassage(root, range, 'section')!;
    expect(capture).toMatchObject({ layer: 'explained', sectionId: 'section', anchor: {
      exact: 'the same quote', prefix: '🌱 First uses the same quote. Second uses', suffix: 'again.', start: 41, end: 55,
    } });
    expect(quotedRange(pane, capture.anchor)?.startContainer.parentElement?.tagName).toBe('B');
  });

  it('spans blocks, omits hidden controls and duplicate TeX, and attaches the physical PDF page', () => {
    const { pane, root } = mount('original', '<p>A <span class="katex"><span class="katex-mathml"><math><semantics>' +
      '<mi>x</mi><annotation>x</annotation></semantics></math></span><span class="katex-html">x</span></span></p>' +
      '<button>Next page</button><p>continues here.</p>');
    pane.dataset.readerPage = '6';
    const range = document.createRange();
    range.selectNodeContents(pane);
    const capture = selectedPassage(root, range, 'section')!;
    expect(capture.anchor).toEqual({ exact: 'A x continues here.', prefix: '', suffix: '', page: 6, start: 0, end: 19 });
    pane.dataset.readerPage = '7';
    expect(quotedRange(pane, capture.anchor)).toBeNull();
  });

  it('places a long transcribed passage on its own page and uses section offsets across pages', () => {
    const selected = '🌱'.repeat(550);
    const { pane, root } = mount('original', '<div data-reader-mark-page="1"><p>First page.</p></div>' +
      `<div data-reader-mark-page="2"><p>Proof: ${selected} continues.</p></div>`);
    pane.dataset.readerPage = '1';
    const [first, second] = pane.querySelectorAll('p');
    const range = document.createRange();
    range.setStart(second.firstChild!, 7);
    range.setEnd(second.firstChild!, 7 + selected.length);
    const anchor = selectedPassage(root, range, 'section')!.anchor;
    expect(anchor).toEqual({ exact: '🌱'.repeat(500), prefix: 'Proof:', suffix: '🌱'.repeat(50) + ' continues.',
      page: 2, start: 7, end: 557 });
    expect(quotedRange(pane, anchor)?.toString()).toBe(selected);
    expect(restorePassageText(root, {sectionId: 'section', layer: 'original', anchor})).toBe(selected);

    range.setStart(first.firstChild!, 0);
    const across = selectedPassage(root, range, 'section')!.anchor;
    expect(across.page).toBeUndefined();
    expect(across.start).toBe(0);
    expect(across.end).toBe(569);
  });

  it('keeps tool and progress copy out of an Original passage and its context', () => {
    const { pane, root } = mount('original', '<nav>Open search</nav><p class="reader-mark-toolbar">Add note</p>' +
      '<p>First proof.</p><p class="reader-message">Reading progress could not sync</p>' +
      '<p>Second proof.</p><p data-reader-passage-ignore>Written by Claude</p>');
    const range = document.createRange();
    range.selectNodeContents(pane);
    expect(selectedPassage(root, range, 'section')?.anchor).toEqual({
      exact: 'First proof. Second proof.', prefix: '', suffix: '', start: 0, end: 26,
    });
  });

  it('bounds the quote and context while keeping the full selection and its Unicode endpoint', () => {
    const before = 'p'.repeat(75), excerpt = '🌱'.repeat(550);
    const { pane, root } = mount('crash', `<p>${before} ${excerpt} after</p>`);
    const node = pane.querySelector('p')!.firstChild!;
    const range = document.createRange();
    range.setStart(node, before.length + 1);
    range.setEnd(node, before.length + 1 + excerpt.length);
    const capture = selectedPassage(root, range, 'section')!;
    expect(capture.text).toBe(excerpt);
    expect(capture.anchor).toEqual({
      exact: '🌱'.repeat(500), prefix: 'p'.repeat(63), suffix: '🌱'.repeat(50) + ' after', start: 76, end: 626,
    });
    expect(quotedRange(pane, capture.anchor)?.toString()).toBe(excerpt);
    range.setEnd(node, before.length + 1 + excerpt.length - 20);
    const shorter = selectedPassage(root, range, 'section')!;
    expect(shorter.anchor.exact).toBe(capture.anchor.exact);
    expect(passageKey(shorter)).not.toBe(passageKey(capture));
  });

  it('anchors a selection of only the visible KaTeX glyphs to the source formula', () => {
    const { pane, root } = mount('crash', '<p>Use <span class="katex"><span class="katex-mathml"><math><semantics>' +
      '<msup><mi>x</mi><mn>2</mn></msup><annotation>x^2</annotation></semantics></math></span>' +
      '<span class="katex-html" aria-hidden="true"><span>x</span><span>2</span></span></span> here.</p>');
    const range = document.createRange();
    range.selectNodeContents(pane.querySelector('.katex-html')!);
    const { anchor } = selectedPassage(root, range, 'section')!;
    expect(anchor).toEqual({ exact: 'x^2', prefix: 'Use', suffix: 'here.', start: 4, end: 7 });
    expect(quotedRange(pane, anchor)?.intersectsNode(pane.querySelector('.katex-html')!)).toBe(true);
  });

  it('rejects a selection crossing layer panes and restores moved, uniquely contextual text', () => {
    const { pane, root } = mount();
    const original = mount('original', '<p>More words.</p>').pane;
    root.append(original);
    const range = document.createRange();
    range.setStart(pane.querySelector('b')!.firstChild!, 0);
    range.setEnd(original.querySelector('p')!.firstChild!, 5);
    expect(selectedPassage(root, range, 'section')).toBeNull();
    range.selectNodeContents(pane.querySelector('b')!);
    const { anchor } = selectedPassage(root, range, 'section')!;
    pane.prepend(document.createTextNode('New words. '));
    expect(quotedRange(pane, anchor)?.startContainer.parentElement?.tagName).toBe('B');
  });
});
