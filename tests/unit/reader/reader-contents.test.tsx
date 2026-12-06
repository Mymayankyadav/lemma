import {renderToStaticMarkup} from 'react-dom/server';
import {MemoryRouter} from 'react-router';
import {expect, it} from 'vitest';
import {indexSections, type ReaderBook, type ReadingSection} from '../../../src/features/reader/shared/readingModel';
import ReaderContents from '../../../src/features/reader/tools/ReaderContents';

it('shows each layer estimate and saved section state with selected-layer progress', () => {
  const first: ReadingSection = {
    id: 'integrals', parentId: null, ord: 1, kind: 'section', label: '3.2', title: 'Integrals',
    minutes: {original: 5, explained: 8, crash: 0.5},
  };
  const second: ReadingSection = {...first, id: 'residue', ord: 2, label: '3.3', title: 'Residue'};
  const book: ReaderBook = {
    id: 'book', title: 'Complex analysis', pdf: false, pageCount: null, position: null,
    structureVersion: 1, returnTo: '/projects', sections: [first, second], progress: [
      {sectionId: first.id, layer: 'original', state: 'done', seconds: 180},
      {sectionId: first.id, layer: 'explained', state: 'skimmed', seconds: 40},
      {sectionId: first.id, layer: 'crash', state: 'skipped', seconds: 0},
      {sectionId: second.id, layer: 'original', state: 'reading', seconds: 10},
    ],
  };
  const index = indexSections(book.sections);
  const container = document.createElement('div');
  container.innerHTML = renderToStaticMarkup(<MemoryRouter><ReaderContents book={book} index={index} section={second} layer="original"/></MemoryRouter>);

  const [integrals, residue] = container.querySelectorAll('li');
  expect([...integrals.querySelectorAll('dt')].map(el => el.textContent)).toEqual(['Original', 'Explained', 'Crash']);
  expect([...integrals.querySelectorAll('dd')].map(el => el.textContent)).toEqual(['5 min · Done', '8 min · Skimmed', '1 min · Skipped']);
  expect(residue.textContent).toContain('5 min · Reading');
  expect(residue.textContent).toContain('8 min · Unread');
  expect(residue.querySelector('a[aria-current="location"]')?.getAttribute('href')).toBe('/read/book/residue?layer=original');
  expect(container.querySelector('progress[aria-label="Original progress"]')?.getAttribute('value')).toBe('50');

  container.innerHTML = renderToStaticMarkup(<MemoryRouter><ReaderContents book={book} index={index} section={second} layer="explained"/></MemoryRouter>);
  expect(container.querySelector('progress[aria-label="Explained progress"]')?.getAttribute('value')).toBe('0');
  expect(container.querySelector('a[aria-current="location"]')?.getAttribute('href')).toBe('/read/book/residue?layer=explained');
});
