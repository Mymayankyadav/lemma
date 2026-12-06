import {describe,it,expect,vi} from 'vitest'
import {pageRange,validPdfPageIndex} from '../../../supabase/functions/mcp/text'
import {readPages} from '../../../supabase/functions/mcp/tools/read'
import {examFixture,examProject,owner} from '../mcp/exam-fixture'

vi.mock('../../../supabase/functions/mcp/deps.ts', () => ({createClient: vi.fn()}))

describe('MCP read_pages numeric PDF indexes',()=>{
 it('accepts positive decimal page numbers',()=>{
  for(const page of ['1','2','42','0001','999'])expect(validPdfPageIndex(page),page).toBe(true)
 })
 it('rejects roman labels, zero, negatives, fractions and escaped-digit text',()=>{
  for(const page of ['0','-1','iv','i','1.5','1a','\\d',''])expect(validPdfPageIndex(page),page).toBe(false)
 })
 it('expands bounded numeric ranges and leaves roman source labels to non-PDF mode',()=>{
  expect(pageRange('1','3')).toEqual(['1','2','3'])
  expect(pageRange('iv')).toEqual(['iv'])
  expect(()=>pageRange('1','7')).toThrow(/at most 5/)
 })
})

describe('MCP read_pages printed labels', () => {
 const source = {
  id: 'book', short: 'b', title: 'Book', user_id: owner, project_id: examProject.id,
  has_text: true,
 }
 const sourcePages = [
  {page: 5, label: '002', body: 'Second page'},
  {page: 4, label: '001', body: 'First page'},
  {page: 6, label: '003', body: 'Third page'},
 ]
 const contextWithPages = (pages = sourcePages) => examFixture({
  sources: [{...source, page_count: Math.max(...pages.map(row => row.page))}],
  source_pages: pages.map(row => ({...row, source_id: source.id, user_id: owner})),
 }).context

 it('reads zero-padded printed labels individually and in consecutive ranges', async () => {
  const context = contextWithPages()
  const args = {source: source.short}
  await expect(readPages(context, {...args, from: '001'})).resolves.toContain('First page')
  await expect(readPages(context, {...args, from: '002'})).resolves.toContain('Second page')

  const pair = await readPages(context, {...args, from: '001', to: '002'})
  expect(pair.match(/p\.\d+ \(pdf \d+\)/g)).toEqual(['p.001 (pdf 4)', 'p.002 (pdf 5)'])

  const range = await readPages(context, {...args, from: '001', to: '003'})
  expect(range.match(/p\.\d+ \(pdf \d+\)/g)).toEqual(['p.001 (pdf 4)', 'p.002 (pdf 5)', 'p.003 (pdf 6)'])
 })

 it.each([
  {width: 1, first: 2, last: 4},
  {width: 3, first: 2, last: 4},
  {width: 3, first: 1, last: 3},
  {width: 3, first: 1, last: 4},
 ])('reads saved pages in a partial printed range (width $width, $first through $last)', async ({width, first, last}) => {
  const label = (page: number) => String(page).padStart(width, '0')
  const pages = [2, 3].map(page => ({page, label: label(page), body: 'Saved page ' + page}))
  const context = contextWithPages(pages)
  const read = (from: string, to?: string) => readPages(context, {source: source.short, from, to})
  for (const page of pages) await expect(read(page.label)).resolves.toContain(page.body)
  const range = await read(label(first), label(last))
  expect(range.match(/p\.\d+ \(pdf \d+\)/g)).toEqual(pages.map(p => 'p.' + p.label + ' (pdf ' + p.page + ')'))
 })

 it.each([
  {bound: 'opening', labels: [...Array<string>(40).fill('002'), '001', '02'],
   expected: ['p.001 (pdf 41)', 'p.02 (pdf 42)']},
  {bound: 'closing', labels: [...Array<string>(40).fill('003'), '02', '003', '003', '002'],
   expected: ['p.02 (pdf 41)', 'p.003 (pdf 42)']},
 ])('uses the known $bound bound for a partial range with repeated labels', async ({labels, expected}) => {
  const context = contextWithPages(labels.map((label, i) => ({page: i + 1, label, body: label})))
  const range = await readPages(context, {source: source.short, from: '001', to: '003'})
  expect(range.match(/p\.\d+ \(pdf \d+\)/g)).toEqual(expected)
 })

 it('keeps plain interior matches when a partially saved book has neither requested bound', async () => {
  const context = contextWithPages([{page: 2, label: '2', body: 'Saved page'}])
  const range = await readPages(context, {source: source.short, from: '001', to: '003'})
  expect(range).toContain('p.2 (pdf 2)')
 })

 it.each([
  {from: '001', to: '002', labels: ['1', '2']},
  {from: '001', to: '003', labels: ['1', '2', '3']},
  {from: '1', to: '003', labels: ['1', '2', '3']},
  {from: '001', to: '01', labels: ['1']},
 ])('reads $from through $to from a book with plain labels', async ({from, to, labels}) => {
  const context = contextWithPages(labels.map((label, i) => ({label, page: i + 1, body: label})))
  const range = await readPages(context, {source: source.short, from, to})
  expect(range.match(/p\.\d+ \(pdf \d+\)/g)).toEqual(labels.map((label, i) => 'p.' + label + ' (pdf ' + (i + 1) + ')'))
 })

 it('fills plain bounds around a saved padded interior in the same book', async () => {
  const labels = ['3', '1', '002', '3', '1']
  const context = contextWithPages(labels.map((label, i) => ({label, page: i + 1, body: label})))
  const range = await readPages(context, {source: source.short, from: '001', to: '003'})
  expect(range.match(/p\.\d+ \(pdf \d+\)/g)).toEqual(['p.1 (pdf 2)', 'p.002 (pdf 3)', 'p.3 (pdf 4)'])
 })

 it.each(['2', '02'])('preserves a partial book’s saved %s when another book has plain bounds', async label => {
  const otherBook = {...source, id: 'other', short: 'other'}
  const {context} = examFixture({
   sources: [source, otherBook].map(book => ({...book, page_count: 2})),
   source_pages: [source, otherBook].flatMap(book => ['1', book.id === source.id ? label : '3'].map((value, i) => ({
    source_id: book.id, user_id: owner, page: i + 1, label: value, body: value,
   }))),
  })
  const range = await readPages(context, {from: '1', to: '003'})
  expect(range).toContain('=== b "Book" p.' + label + ' (pdf 2)')
 })

 it('keeps a partial padded range together when a second book repeats a plain label', async () => {
  const otherBook = {...source, id: 'other', short: 'other', page_count: 40}
  const {context} = examFixture({
   sources: [{...source, page_count: 52}, otherBook],
   source_pages: [
    ...['001', '002'].map((label, i) => ({source_id: source.id, user_id: owner, page: i + 51, label, body: label})),
    ...Array.from({length: 40}, (_, i) => ({source_id: otherBook.id, user_id: owner, page: i + 1, label: '2', body: 'Other book'})),
   ],
  })
  const range = await readPages(context, {from: '001', to: '003'})
  expect(range.match(/p\.\d+ \(pdf \d+\)/g)).toEqual(['p.001 (pdf 51)', 'p.002 (pdf 52)'])
 })

 it('treats zero-padded PDF indexes as physical page numbers', async () => {
  const context = contextWithPages()
  const range = await readPages(context, {source: source.short, from: '004', to: '005', pdf: true})
  expect(range.match(/p\.\d+ \(pdf \d+\)/g)).toEqual(['p.001 (pdf 4)', 'p.002 (pdf 5)'])
 })

 it('reads intermediate pages whose labels use different padding', async () => {
  const context = contextWithPages([
   {page: 4, label: '001', body: 'First page'},
   {page: 5, label: '000000000002', body: 'Second page'},
   {page: 6, label: '3', body: 'Third page'},
   {page: 7, label: '04', body: 'Fourth page'},
  ])
  const range = await readPages(context, {source: source.short, from: '001', to: '04'})
  expect(range.match(/p\.\d+ \(pdf \d+\)/g)).toEqual([
   'p.001 (pdf 4)', 'p.000000000002 (pdf 5)', 'p.3 (pdf 6)', 'p.04 (pdf 7)',
  ])
 })

 it('finds a padded interior label between unpadded bounds', async () => {
  const context = contextWithPages([
   {page: 4, label: '1', body: 'First page'},
   {page: 5, label: '002', body: 'Second page'},
   {page: 6, label: '3', body: 'Third page'},
  ])
  const range = await readPages(context, {source: source.short, from: '1', to: '3'})
  expect(range.match(/p\.\d+ \(pdf \d+\)/g)).toEqual(['p.1 (pdf 4)', 'p.002 (pdf 5)', 'p.3 (pdf 6)'])
 })

 it('keeps all five requested pages when an equivalent label appears before the range', async () => {
  const context = contextWithPages(['2', '001', '002', '003', '004', '005'].map((label, i) => ({
   page: i + 1, label, body: 'Printed page ' + label,
  })))
  const range = await readPages(context, {source: source.short, from: '001', to: '005'})
  expect(range.match(/p\.\d+ \(pdf \d+\)/g)).toEqual([
   'p.001 (pdf 2)', 'p.002 (pdf 3)', 'p.003 (pdf 4)', 'p.004 (pdf 5)', 'p.005 (pdf 6)',
  ])
 })

 it('prefers the bounds’ padding when two spellings match inside the range', async () => {
  const context = contextWithPages(['001', '2', '002', '003', '004', '005'].map((label, i) => ({
   page: i + 1, label, body: 'Printed page ' + label,
  })))
  const range = await readPages(context, {source: source.short, from: '001', to: '005'})
  expect(range.match(/p\.\d+ \(pdf \d+\)/g)).toEqual([
   'p.001 (pdf 1)', 'p.002 (pdf 3)', 'p.003 (pdf 4)', 'p.004 (pdf 5)', 'p.005 (pdf 6)',
  ])
 })

 it('keeps exact unqualified matches when another source has only padded equivalents', async () => {
  const otherSource = {...source, id: 'other-book', short: 'other', title: 'Other book'}
  const {context} = examFixture({
   sources: [{...source, page_count: 15}, {...otherSource, page_count: 5}],
   source_pages: Array.from({length: 5}, (_, i) => [
    {page: i + 11, label: String(i + 1), body: 'Book page', source_id: source.id, user_id: owner},
    {page: i + 1, label: String(i + 1).padStart(3, '0'), body: 'Other book page', source_id: otherSource.id, user_id: owner},
   ]).flat(),
  })
  const range = await readPages(context, {from: '1', to: '5'})
  expect(range.match(/p\.\d+ \(pdf \d+\)/g)).toEqual([
   'p.1 (pdf 11)', 'p.2 (pdf 12)', 'p.3 (pdf 13)', 'p.4 (pdf 14)', 'p.5 (pdf 15)',
  ])
 })

 it('keeps the last bound when the same padded label repeats inside the range', async () => {
  const labels = ['001', ...Array<string>(40).fill('002'), '003', '004', '005']
  const context = contextWithPages(labels.map((label, i) => ({
   page: i + 1, label, body: 'Printed page ' + label,
  })))
  const range = await readPages(context, {source: source.short, from: '001', to: '005'})
  expect(range.match(/p\.\d+ \(pdf \d+\)/g)).toEqual([
   'p.001 (pdf 1)', 'p.002 (pdf 2)', 'p.003 (pdf 42)', 'p.004 (pdf 43)', 'p.005 (pdf 44)',
  ])
 })

 it('resolves the exact bounds even when equivalent labels fill the query limit earlier in the book', async () => {
  const labels = [...Array<string>(40).fill('2'), '001', '002', '003', '004', '005']
  const context = contextWithPages(labels.map((label, i) => ({
   page: i + 1, label, body: 'Printed page ' + label,
  })))
  const range = await readPages(context, {source: source.short, from: '001', to: '005'})
  expect(range.match(/p\.\d+ \(pdf \d+\)/g)).toEqual([
   'p.001 (pdf 41)', 'p.002 (pdf 42)', 'p.003 (pdf 43)', 'p.004 (pdf 44)', 'p.005 (pdf 45)',
  ])
 })

 it.each([
  {other: 'plain numbers', labels: ['1', '2', '3', '4', '5']},
  {other: 'forty copies of the opening label', labels: Array<string>(40).fill('001')},
  {other: 'both bounds and no interior pages', labels: ['001', '005']},
  {other: 'a complete copy at the same PDF positions', labels: ['001', '002', '003', '004', '005'], firstPage: 51},
 ])('keeps an unqualified padded range together when another book has $other', async ({labels, firstPage = 1}) => {
  const otherBook = {...source, id: 'other', short: 'other'}
  const {context} = examFixture({
   sources: [{...source, page_count: 55}, {...otherBook, page_count: firstPage + labels.length - 1}],
   source_pages: [
    ...['001', '002', '003', '004', '005'].map((label, i) => ({
     source_id: source.id, user_id: owner, page: i + 51, label, body: 'Book',
    })),
    ...labels.map((label, i) => ({source_id: otherBook.id, user_id: owner, page: i + firstPage, label, body: 'Other'})),
   ],
  })
  const range = await readPages(context, {from: '001', to: '005'})
  expect(range.match(/p\.\d+ \(pdf \d+\)/g)).toEqual([
   'p.001 (pdf 51)', 'p.002 (pdf 52)', 'p.003 (pdf 53)', 'p.004 (pdf 54)', 'p.005 (pdf 55)',
  ])
  expect(new Set(Array.from(range.matchAll(/=== (\S+) "/g), match => match[1])).size).toBe(1)
 })

 it.each([
  {bounds: 'both bounds', second: ['001', '003', '004', '005']},
  {bounds: 'only the opening bound', second: ['001', '003', '004']},
  {bounds: 'only the closing bound', second: ['003', '004', '005']},
  {bounds: 'neither bound', second: ['003', '004']},
  {bounds: 'only plain interior pages', second: ['3', '4']},
 ])('returns complementary interior pages from a second book with $bounds', async ({second}) => {
  const otherBook = {...source, id: 'other', short: 'other'}
  const transcriptions = [[source, ['001', '002', '005']], [otherBook, second]] as const
  const {context} = examFixture({
   sources: transcriptions.map(([book, labels]) => ({...book, page_count: labels.length})),
   source_pages: transcriptions.flatMap(([book, labels]) => labels.map((label, i) => ({
    source_id: book.id, user_id: owner, page: i + 1, label, body: label,
   }))),
  })
  const range = await readPages(context, {from: '001', to: '005'})
  const plain = second.includes('3')
  expect(Array.from(range.matchAll(/p\.(\d+) \(pdf/g), match => match[1])).toEqual([
   '001', '002', plain ? '3' : '003', plain ? '4' : '004', '005',
  ])
 })

 it.each(['001', '002'])('fills the other bound from a plain book when only %s has an exact match', async exact => {
  const plainBook = {...source, id: 'plain', short: 'plain'}
  const {context} = examFixture({
   sources: [{...source, page_count: 1}, {...plainBook, page_count: 2}],
   source_pages: [
    {source_id: source.id, user_id: owner, page: 1, label: exact, body: 'Padded copy'},
    ...['1', '2'].map((label, i) => ({source_id: plainBook.id, user_id: owner, page: i + 1, label, body: 'Plain ' + label})),
   ],
  })
  const query = {from: '001', to: '002'}
  const qualified = await readPages(context, {...query, source: plainBook.short})
  expect(qualified).toContain('Plain 1')
  expect(qualified).toContain('Plain 2')
  const range = await readPages(context, query)
  expect(Array.from(range.matchAll(/p\.(\d+) \(pdf/g), match => match[1]).slice(0, 2)).toEqual(
   exact === '001' ? ['001', '2'] : ['1', '002'])
 })

 it.each([
  {name: 'the closing bound after the start', labels: [...Array<string>(40).fill('003'), '001', '002', '003'],
   expected: ['p.001 (pdf 41)', 'p.002 (pdf 42)', 'p.003 (pdf 43)']},
  {name: 'the preferred spelling inside the range', labels: ['001', ...Array<string>(40).fill('2'), '002', '003'],
   expected: ['p.001 (pdf 1)', 'p.002 (pdf 42)', 'p.003 (pdf 43)']},
 ])('finds $name after forty earlier matches', async ({labels, expected}) => {
  const context = contextWithPages(labels.map((label, i) => ({page: i + 1, label, body: label})))
  const range = await readPages(context, {source: source.short, from: '001', to: '003'})
  expect(range.match(/p\.\d+ \(pdf \d+\)/g)).toEqual(expected)
 })

 it('preserves exact bounds with the same numeric value and expands ordinary decimal ranges', () => {
  expect(pageRange('01', '1')).toEqual(['01', '1'])
  expect(pageRange('8', '11')).toEqual(['8', '9', '10', '11'])
 })
})
