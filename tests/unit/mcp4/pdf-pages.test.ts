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
  has_text: true, page_count: 6,
 }
 const sourcePages = [
  {page: 5, label: '002', body: 'Second page'},
  {page: 4, label: '001', body: 'First page'},
  {page: 6, label: '003', body: 'Third page'},
 ].map(row => ({...row, source_id: source.id, user_id: owner}))

 it('reads zero-padded printed labels individually and in consecutive ranges', async () => {
  const {context} = examFixture({sources: [source], source_pages: sourcePages})
  const args = {source: source.short}
  await expect(readPages(context, {...args, from: '001'})).resolves.toContain('First page')
  await expect(readPages(context, {...args, from: '002'})).resolves.toContain('Second page')

  const pair = await readPages(context, {...args, from: '001', to: '002'})
  expect(pair.match(/p\.\d+ \(pdf \d+\)/g)).toEqual(['p.001 (pdf 4)', 'p.002 (pdf 5)'])

  const range = await readPages(context, {...args, from: '001', to: '003'})
  expect(range.match(/p\.\d+ \(pdf \d+\)/g)).toEqual(['p.001 (pdf 4)', 'p.002 (pdf 5)', 'p.003 (pdf 6)'])
 })

 it('treats zero-padded PDF indexes as physical page numbers', async () => {
  const {context} = examFixture({sources: [source], source_pages: sourcePages})
  const range = await readPages(context, {source: source.short, from: '004', to: '005', pdf: true})
  expect(range.match(/p\.\d+ \(pdf \d+\)/g)).toEqual(['p.001 (pdf 4)', 'p.002 (pdf 5)'])
 })

 it('preserves both explicit labels when their widths differ', () => {
  expect(pageRange('001', '04')).toEqual(['001', '02', '03', '04'])
  expect(pageRange('01', '1')).toEqual(['01', '1'])
  expect(pageRange('9', '11')).toEqual(['9', '10', '11'])
 })
})
