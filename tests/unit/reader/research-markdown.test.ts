// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { marked } from 'marked';
import { markdownSections, MAX_MARKDOWN_BYTES, MAX_MARKDOWN_SECTIONS } from '../../../supabase/functions/reader-import/markdown';
import { readerImport } from '../../../supabase/functions/reader-import/handler';

const owner = '11111111-1111-4111-8111-111111111111';
const pathId = '22222222-2222-4222-8222-222222222222';
const operationId = '33333333-3333-4333-8333-333333333333';
const sourceId = '44444444-4444-4444-8444-444444444444';
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const token = `${encode({ alg: 'HS256' })}.${encode({ role: 'authenticated', sub: owner })}.fixture`;

describe('OS-L47 Markdown Reader sections', () => {
  it('splits headings into a tree and retains citations, math, quotes and access dates', async () => {
    const report = '# A research question\n\n## Summary\nA useful summary.\n\n## Findings\n' +
      '### First result\nThe formula is $x^2$. [1](https://example.test/paper#:~:text=Exact%20quote)\n\n' +
      '> Exact quote\n\n## Disagreements\nSources disagree.\n\n## Unverified\nA limitation.\n\n' +
      '## Sources\n[1] Example — accessed 2026-12-08.';
    const rows = await markdownSections(report, 'Research', operationId);
    expect(rows.map(row => row.title)).toEqual(['A research question', 'Summary', 'Findings', 'First result', 'Disagreements', 'Unverified', 'Sources']);
    expect(rows[0].parent_id).toBeNull();
    expect(rows[1].parent_id).toBe(rows[0].id);
    expect(rows[3].parent_id).toBe(rows[2].id);
    expect(rows[4].parent_id).toBe(rows[0].id);
    expect(rows[3].body).toContain('[1](https://example.test/paper#:~:text=Exact%20quote)');
    expect(rows[3].body).toContain('$x^2$');
    expect(rows[3].body).toContain('> Exact quote');
    expect(rows[6].body).toContain('accessed 2026-12-08');
    expect(rows[1].words).toBe(3);
    expect(rows[1].minutes.original).toBe(1);
    expect(await markdownSections(report, 'Research', operationId)).toEqual(rows);
    expect((await markdownSections(report, 'Research', sourceId))[0].id).not.toBe(rows[0].id);
  });

  it('keeps fenced code and indented headings as content and supports Setext headings', async () => {
    const rows = await markdownSections('Preface.\n\nSummary\n=======\nSummary text.\n\n' +
      '```md\n# not a heading\nFake\n----\n```\n\n    ## also code\n\n' +
      'Findings\n--------\nActual result.\n\n~~~\n## not a heading either\n~~~', 'Report', operationId);
    expect(rows.map(row => row.title)).toEqual(['Report', 'Summary', 'Findings']);
    expect(rows[1].body).toContain('# not a heading\nFake\n----');
    expect(rows[1].body).toContain('    ## also code');
    expect(rows[2].body).toContain('## not a heading either');
    expect(rows[2].parent_id).toBe(rows[1].id);
  });

  it('preserves a leading indented code block in the stored Markdown body', async () => {
    for (const prefix of ['', '# Methods\n\n']) {
      for (const indent of ['    ', '\t']) {
        const code = `${indent}const values = [1, 2];\n${indent}values.map(value => value * 2);`;
        const [row] = await markdownSections(prefix + code + '\n\n', 'Report', operationId);
        expect(row.body).toBe(code);
        expect(marked.parse(row.body)).toBe(marked.parse(code));
        expect(marked.parse(row.body)).toContain('<pre><code>');
      }
    }
  });

  it('keeps the complete paragraph of a multiline Setext heading in one section', async () => {
    const document = '# Earlier\n\nContext paragraph.\n\nTree cover\nincreases in spring\n-------------------\nEvidence.\n\n' +
      'Another heading\ncontinues here\n===============\nNext body.';
    const rows = await markdownSections(document, 'Report', operationId);
    const headings = marked.lexer(document).filter(token => token.type === 'heading')
      .map(token => token.text.replace(/\s+/g, ' ').trim());
    expect(rows.map(row => row.title)).toEqual(headings);
    expect(rows.map(row => row.body)).toEqual(['Context paragraph.', 'Evidence.', 'Next body.']);
    expect(rows[1].parent_id).toBe(rows[0].id);
    expect(rows[2].parent_id).toBeNull();
  });

  it('keeps long Unicode heading titles well formed when bounding the outline', async () => {
    const [row] = await markdownSections('# ' + 'A' + '🙂'.repeat(1001), 'Report', operationId);
    expect(Array.from(row.title).length).toBeLessThanOrEqual(1000);
    expect(new TextDecoder().decode(new TextEncoder().encode(row.title))).toBe(row.title);
    expect(row.title.endsWith('🙂')).toBe(true);
  });

  it('bounds long sections without losing text or splitting a Unicode character', async () => {
    const text = 'a'.repeat(59_999) + '🙂' + 'b'.repeat(60_010);
    const rows = await markdownSections('# Findings\n' + text, 'Report', operationId);
    expect(rows).toHaveLength(3);
    expect(rows.map(row => row.body).join('')).toBe(text);
    expect(rows.every(row => row.body.length <= 60_000)).toBe(true);
    expect(rows[1].parent_id).toBe(rows[0].id);
    expect(rows[1].title).toBe('Findings (continued)');
    expect(new Set(rows.map(row => row.id)).size).toBe(rows.length);
    const newline = await markdownSections('# Finding\n' + 'a'.repeat(60_000) + '\nmore', 'Report');
    expect(newline.every(row => row.body.length <= 60_000)).toBe(true);
    expect(newline.map(row => row.body).join('')).toBe('a'.repeat(60_000) + '\nmore');
  });

  it('rejects empty, null-containing, oversized and excessive-heading input', async () => {
    for (const text of ['', '  \n', 'before\0after', 'x'.repeat(MAX_MARKDOWN_BYTES + 1),
      Array.from({ length: MAX_MARKDOWN_SECTIONS + 1 }, (_, index) => `# Heading ${index}`).join('\n')]) {
      await expect(markdownSections(text)).rejects.toThrow();
    }
    await expect(markdownSections('🙂'.repeat(MAX_MARKDOWN_BYTES / 4 + 1))).rejects.toThrow('256 KB');
  });
});

function fixture() {
  const verifyUser = vi.fn(async (value: string) => value === token ? { id: owner } : null);
  const pathExists = vi.fn(async () => true);
  const markdownEnabled = vi.fn(async () => true);
  const reserve = vi.fn(async () => true);
  const saveMarkdown = vi.fn(async (): Promise<string | null> => sourceId);
  const save = vi.fn(async () => sourceId);
  const fetch = vi.fn<typeof globalThis.fetch>();
  const serve = readerImport({ verifyUser, pathExists, markdownEnabled, reserve, saveMarkdown, save, fetch });
  const request = (body: unknown, bearer: string | null = token) => serve(new Request('https://example.test/reader-import', {
    method: 'POST', headers: bearer ? { Authorization: `Bearer ${bearer}` } : {}, body: JSON.stringify(body),
  }));
  return { verifyUser, pathExists, markdownEnabled, reserve, saveMarkdown, save, fetch, request };
}
const document = { pathId, operationId, title: 'Research report', markdown: '# Summary\nA conclusion.\n\n## Findings\nEvidence.' };

describe('OS-L47 Markdown import request', () => {
  it('uses the verified owner and sends actual parsed sections to the transactional writer', async () => {
    const f = fixture();
    const result = await f.request({ ...document, owner: 'another-owner' });
    expect(result.status).toBe(201);
    expect(await result.json()).toEqual({ sourceId });
    expect(f.saveMarkdown).toHaveBeenCalledWith(token, owner, pathId, {
      title: document.title, markdown: document.markdown, operationId,
      sections: await markdownSections(document.markdown, document.title, operationId),
    });
    expect(f.fetch).not.toHaveBeenCalled();
    expect(f.save).not.toHaveBeenCalled();
  });

  it('refuses unauthenticated and flag-off calls before any source write', async () => {
    const f = fixture();
    expect((await f.request(document, null)).status).toBe(401);
    expect(f.markdownEnabled).not.toHaveBeenCalled();
    f.markdownEnabled.mockResolvedValue(false);
    expect((await f.request(document)).status).toBe(404);
    expect(f.pathExists).not.toHaveBeenCalled();
    expect(f.reserve).not.toHaveBeenCalled();
    expect(f.saveMarkdown).not.toHaveBeenCalled();
  });

  it('requires a valid owned Path, input and available quota before saving', async () => {
    const f = fixture();
    for (const invalid of [{ ...document, markdown: '' }, { ...document, title: '' },
      { ...document, arxiv: '2411.04120' }, { ...document, operationId: 'bad' }, { ...document, pathId: 'bad' }]) {
      expect((await f.request(invalid)).status).toBe(400);
    }
    f.pathExists.mockResolvedValueOnce(false);
    expect((await f.request(document)).status).toBe(404);
    expect(f.saveMarkdown).not.toHaveBeenCalled();
    f.saveMarkdown.mockResolvedValueOnce(null);
    expect((await f.request(document)).status).toBe(429);
    expect(f.saveMarkdown).toHaveBeenCalledOnce();
    expect(f.reserve).not.toHaveBeenCalled();
    expect(f.fetch).not.toHaveBeenCalled();
  });

  it('retains the old arXiv input bound after adding the larger Markdown payload', async () => {
    const f = fixture();
    expect((await f.request({ arxiv: '2411.04120', pathId, padding: 'x'.repeat(2200) })).status).toBe(400);
    expect(f.fetch).not.toHaveBeenCalled();
    expect(f.save).not.toHaveBeenCalled();
  });

  it('accepts a near-limit Markdown document even when JSON escaping expands the request', async () => {
    const f = fixture();
    const markdown = '# Code\n\n' + '\\'.repeat(MAX_MARKDOWN_BYTES - 8);
    expect(new TextEncoder().encode(markdown).length).toBe(MAX_MARKDOWN_BYTES);
    expect(JSON.stringify({...document,markdown}).length).toBeGreaterThan(MAX_MARKDOWN_BYTES + 4096);
    expect((await f.request({...document,markdown})).status).toBe(201);
    expect(f.saveMarkdown).toHaveBeenCalledOnce();
    expect((await f.request({...document,markdown:markdown + 'x'})).status).toBe(400);
    expect(f.saveMarkdown).toHaveBeenCalledOnce();
  });
});
