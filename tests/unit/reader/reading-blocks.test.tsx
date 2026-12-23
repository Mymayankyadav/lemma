import {readFileSync} from 'node:fs';
import {act, useEffect, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {renderToStaticMarkup} from 'react-dom/server';
import {MemoryRouter} from 'react-router';
import {afterEach, expect, it, vi} from 'vitest';
import {ReadingBlocks} from '../../../src/features/reader/read/ReadingBlocks';
import {parseReaderDocument} from '../../../src/reader/doc';
import {documentBlocks} from '../../../src/features/reader/shared/documentModel';
import {placeFigures, type ReadingBlocksContent} from '../../../src/features/reader/shared/readingContent';

vi.mock('../../../src/features/reader/read/PdfOriginal', () => ({default: function PdfBoundary({loadUrl, page, label, onPage, onReady}: {
  loadUrl: () => Promise<string | null>; page: number; label: string; onPage?: unknown; onReady?: unknown;
}) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {void loadUrl().then(setUrl);}, [loadUrl]);
  return <canvas aria-label={label} data-pdf-url={url} data-page={page} data-controls={!!onPage} data-tracking={!!onReady}/>;
}}));

const references = {names: new Map(), sections: new Map()};
const content: ReadingBlocksContent = {blocks: [], macros: {}, assets: {}, figures: new Map(), unplacedFigures: []};

afterEach(() => vi.unstubAllGlobals());

it('can show original figures without adding primary reading anchors to a comparison', () => {
  const spec = JSON.parse(readFileSync('contracts/v2/reader-figure.fixtures.json', 'utf8')).valid[0];
  const figure = (id: string, caption: string) => ({
    id, source_id: 'fixture', section_id: 'section', version: 1, author: 'claude' as const,
    spec, caption, anchor: {exact: id, prefix: '', suffix: ''},
  });
  const original: ReadingBlocksContent = {...content,
    blocks: [
      {type: 'heading', id: 'heading', level: 1, content: [{type: 'text', text: 'Winding number'}]},
      {type: 'quote', id: 'quote', blocks: [{type: 'equation', id: 'equation', tex: 'x=1'}]},
    ],
    figures: new Map([
      ['heading', [figure('heading-figure', 'Heading figure')]],
      ['equation', [figure('equation-figure', 'Original equation figure')]],
    ]),
    unplacedFigures: [figure('unplaced-figure', 'Unplaced original figure')],
  };
  const view = document.createElement('div');
  view.innerHTML = renderToStaticMarkup(<MemoryRouter>
    <ReadingBlocks book="fixture" content={original} references={references} primary={false} showFigures omitHeading/>
  </MemoryRouter>);
  expect([...view.querySelectorAll('.reader-caption')].map(caption => caption.textContent))
    .toEqual(['Heading figure', 'Original equation figure', 'Unplaced original figure']);
  expect(view.querySelector('.reader-equation')?.parentElement?.textContent).toContain('Original equation figure');
  expect(view.querySelectorAll('[data-reader-block], [data-reader-anchor]')).toHaveLength(0);
  view.innerHTML = renderToStaticMarkup(<MemoryRouter>
    <ReadingBlocks book="fixture" content={original} references={references} primary={false} omitHeading/>
  </MemoryRouter>);
  expect(view.querySelectorAll('.reader-interactive')).toHaveLength(0);
});

it('renders the document parser’s display TeX and MathML inside a table', () => {
  const blocks: ReadingBlocksContent['blocks'] = [{
    type: 'table', id: 'table', rows: [[
      [{type: 'math', tex: 'x^2', display: true}],
      [{type: 'mathml', display: true, mathml: '<math xmlns="http://www.w3.org/1998/Math/MathML"><mi>y</mi></math>'}],
    ]],
  }];
  const view = document.createElement('div');
  view.innerHTML = renderToStaticMarkup(<MemoryRouter>
    <ReadingBlocks book="fixture" content={{...content, blocks}} references={references}/>
  </MemoryRouter>);
  expect(view.querySelector('td .katex-display .katex-mathml math')).toBeTruthy();
  expect(view.querySelector('td [data-display-math][tabindex="0"] math mi')?.textContent).toBe('y');
});

it('renders an imported EPUB table caption and uses it as a figure anchor', async () => {
  const file = new File([new Uint8Array(readFileSync('tests/fixtures/reader/book.epub'))], 'book.epub');
  const doc = await parseReaderDocument(file);
  const table = documentBlocks(doc).find(block => block.type === 'table' && block.caption?.length);
  if (!table) throw new Error('Expected a captioned table in the EPUB fixture');
  const view = document.createElement('div');
  view.innerHTML = renderToStaticMarkup(<MemoryRouter>
    <ReadingBlocks book="fixture" content={{...content, blocks: [table]}} references={references}/>
  </MemoryRouter>);
  expect(view.querySelector('table > caption')?.textContent).toBe('Measurements at noon');
  expect(view.querySelector('table > caption em')?.textContent).toBe('noon');
  const figure = {
    id: 'plot', source_id: 'fixture', section_id: 'section', version: 1, author: 'claude' as const,
    spec: {}, caption: '', anchor: {exact: 'Measurements at noon', prefix: '', suffix: ''},
  };
  const placed = placeFigures([table], [figure], references.names, 'section', true);
  expect(placed.figures.get(table.id)).toEqual([figure]);
  expect(placed.unplacedFigures).toEqual([]);
});

it('renders and releases each image referenced by a single archived figure', async () => {
  const create = vi.fn()
    .mockReturnValueOnce('blob:reader-first')
    .mockReturnValueOnce('blob:reader-second');
  const revoke = vi.fn();
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = create;
    static revokeObjectURL = revoke;
  });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const blocks: ReadingBlocksContent['blocks'] = [{
    type: 'figure', id: 'figure', image: 'first.png', images: ['first.png', 'second.png'],
    caption: [{type: 'text', text: 'Two diagrams'}],
  }];
  const assets = {
    'first.png': {bytes: new Uint8Array([1]), mediaType: 'image/png'},
    'second.png': {bytes: new Uint8Array([2]), mediaType: 'image/png'},
  };
  const view = document.createElement('div');
  const root = createRoot(view);
  try {
    await act(async () => root.render(<MemoryRouter>
      <ReadingBlocks book="fixture" content={{...content, blocks, assets}} references={references}/>
    </MemoryRouter>));
    expect([...view.querySelectorAll('figure img')].map(image => image.getAttribute('src')))
      .toEqual(['blob:reader-first', 'blob:reader-second']);
    expect(view.querySelector('figcaption')?.textContent).toBe('Two diagrams');
  } finally {
    await act(async () => root.unmount());
  }
  expect(revoke.mock.calls).toEqual([['blob:reader-first'], ['blob:reader-second']]);
});

it('renders a LaTeX archive PDF figure through the page renderer and releases its bytes', async () => {
  const archive = readFileSync('tests/fixtures/reader/reading-pdf-figure.zip.b64', 'utf8');
  const doc = await parseReaderDocument(new File([new Uint8Array(Buffer.from(archive.trim(), 'base64'))], 'reading-view.zip'));
  const block = documentBlocks(doc).find(block => block.type === 'figure' && block.image === 'plot.pdf');
  if (!block) throw new Error('The LaTeX archive must retain its PDF figure');
  expect(doc.assets['plot.pdf'].mediaType).toBe('application/pdf');
  const create = vi.fn().mockReturnValue('blob:reader-pdf-figure');
  const revoke = vi.fn();
  vi.stubGlobal('URL', class extends URL {static createObjectURL = create; static revokeObjectURL = revoke;});
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const view = document.createElement('div');
  const root = createRoot(view);
  try {
    await act(async () => root.render(<MemoryRouter>
      <ReadingBlocks book="fixture" content={{...content, blocks: [block], assets: doc.assets}} references={references}/>
    </MemoryRouter>));
    expect(create).toHaveBeenCalledOnce();
    const blob = create.mock.calls[0][0] as Blob;
    expect(blob.type).toBe('application/pdf');
    expect(blob.size).toBe(doc.assets['plot.pdf'].bytes.byteLength);
    const page = view.querySelector('figure canvas');
    expect(page?.getAttribute('aria-label')).toBe('Embedded PDF figure');
    expect(page?.getAttribute('data-pdf-url')).toBe('blob:reader-pdf-figure');
    expect(page?.getAttribute('data-page')).toBe('1');
    expect(page?.getAttribute('data-controls')).toBe('false');
    expect(page?.getAttribute('data-tracking')).toBe('false');
    expect(view.querySelector('figcaption')?.textContent).toContain('Embedded PDF plot');
  } finally {await act(async () => root.unmount());}
  expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:reader-pdf-figure');
});

it('renders standalone Markdown image URLs with their alternative text and caption', async () => {
  const doc = await parseReaderDocument(new File([
    '![An actual diagram](https://example.invalid/diagram.png "The original diagram")\n\n' +
    '![Another diagram](http://example.invalid/other.png)',
  ], 'diagrams.md'));
  expect(doc.assets).toEqual({});
  const view = document.createElement('div');
  view.innerHTML = renderToStaticMarkup(<MemoryRouter>
    <ReadingBlocks book="fixture" content={{...content, blocks: documentBlocks(doc), assets: doc.assets}} references={references}/>
  </MemoryRouter>);
  const images = [...view.querySelectorAll('figure img')];
  expect(images.map(image => [image.getAttribute('src'), image.getAttribute('alt')])).toEqual([
    ['https://example.invalid/diagram.png', 'An actual diagram'],
    ['http://example.invalid/other.png', 'Another diagram'],
  ]);
  expect(images.every(image => image.getAttribute('loading') === 'lazy' && image.getAttribute('referrerpolicy') === 'no-referrer')).toBe(true);
  expect(view.querySelector('figcaption')?.textContent).toBe('The original diagram');
});

it('does not turn non-web destinations into external images', () => {
  const paths = ['javascript:alert(1)', 'data:image/svg+xml,<svg/>', 'file:///private.png',
    'blob:untrusted', 'mailto:reader@example.invalid', 'missing-relative.png'];
  const blocks: ReadingBlocksContent['blocks'] = [{
    type: 'figure', id: 'unsafe-figure', image: paths[0], images: paths, alt: 'Unavailable diagram', caption: [],
  }];
  const view = document.createElement('div');
  view.innerHTML = renderToStaticMarkup(<MemoryRouter>
    <ReadingBlocks book="fixture" content={{...content, blocks}} references={references}/>
  </MemoryRouter>);
  expect(view.querySelectorAll('img')).toHaveLength(0);
});
