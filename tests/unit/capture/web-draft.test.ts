import {describe, expect, it} from 'vitest';
import {cardCaptureDraft, quoteCaptureDraft} from '../../../src/features/capture/webDraft';

const query = (values: Record<string, string>) => new URLSearchParams(values);

describe('web capture links', () => {
  it('requires an explicit card creation request and accepts empty drafts', () => {
    expect(cardCaptureDraft(query({front: 'Ignored'}))).toBeUndefined();
    expect(cardCaptureDraft(query({new: '0'}))).toBeUndefined();
    expect(cardCaptureDraft(query({new: '1'}))).toEqual({front: '', back: '', notice: ''});
    expect(quoteCaptureDraft(query({}))).toEqual({body: '', notice: ''});
  });
  it('decodes once and preserves a nested URL, literal plus, percent escape, and multiline Unicode', () => {
    const page = 'https://example.org/étude?q=α%2Bβ&x=1#part';
    const input = query({new: '1', front: 'α + β at 50%', back: 'Line 1\n𝄞 %2B', text: '“Quoted”', title: 'A & B', source: page});
    const params = new URLSearchParams(input.toString());
    const citation = 'Page: A & B\nSource: ' + page;
    expect(cardCaptureDraft(params)).toEqual({front: 'α + β at 50%', back: 'Line 1\n𝄞 %2B\n\n' + citation, notice: ''});
    expect(quoteCaptureDraft(params)).toEqual({body: '“Quoted”\n\n' + citation, notice: ''});
  });
  it.each(['ftp://example.org/', 'javascript:print(1)', 'data:text/plain,hello', '//example.org', '/a', 'https:example.org',
    'https://', 'https:///example.org', 'https://example.org/\0tail', 'https://example.org/a\nb', 'https://example.org/' + 'x'.repeat(2048)])('omits an unsafe or malformed source', source => {
    const params = query({new: '1', back: 'Answer', text: 'Quote', source});
    expect(cardCaptureDraft(params)?.back).toBe('Answer');
    expect(quoteCaptureDraft(params).body).toBe('Quote');
    expect(quoteCaptureDraft(params).notice).toContain('source was omitted');
  });
  it('keeps the draft storable when captured text includes a database-incompatible null character', () => {
    const params = new URLSearchParams('new=1&front=a%00b&back=c%00d&title=t%00u&text=e%00f');
    expect(cardCaptureDraft(params)).toMatchObject({front: 'ab', back: 'cd\n\nPage: tu'});
    expect(quoteCaptureDraft(params).body).toBe('ef\n\nPage: tu');
    expect(quoteCaptureDraft(params).notice).toContain('null character');
  });
  it('preserves complete HTTP URLs and caps card sides by Unicode code point, reserving room for the citation', () => {
    const params = query({new: '1', front: '🌱'.repeat(1501), back: '🌱'.repeat(3000), title: '📚'.repeat(161), source: 'http://example.org/p'});
    const draft = cardCaptureDraft(params)!;
    expect(draft.front).toBe('🌱'.repeat(1500));
    expect(Array.from(draft.back)).toHaveLength(3000);
    expect(draft.back.endsWith('\n\nPage: ' + '📚'.repeat(160) + '\nSource: http://example.org/p')).toBe(true);
    expect(draft.notice).toContain('front was shortened');
    expect(draft.notice).toContain('title was shortened');
    expect(draft.notice).toContain('text was shortened');
  });
  it('fits the quick-note adapter’s 4000 UTF-16 units without splitting an emoji or trimming a source URL', () => {
    const url = 'https://example.org';
    const draft = quoteCaptureDraft(query({text: '📒'.repeat(4000), source: url}));
    const suffix = '\n\nSource: ' + url;
    expect(draft.body).toBe('📒'.repeat(Math.floor((4000 - suffix.length) / 2)) + suffix);
    expect(draft.notice).toContain('shortened');
  });
});
