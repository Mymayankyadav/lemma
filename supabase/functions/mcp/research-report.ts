import {MarkdownProblem, markdownSections} from '../reader-import/markdown.ts';
import {isObject, type JsonObject} from './life-schema.ts';
import {PublicPageError, publicResearchUrl} from './research-public.ts';

type Citation = {source_id: string; quote: string};
type CitedStatement = {text: string; citations: Citation[]};
type Draft = {summary: string; findings: CitedStatement[]; disagreements: CitedStatement[]; unverified: string[]};
type Evidence = {number: number; url: URL; title: string; date: string; quotes: Map<string,string>};

export class ResearchEvidenceError extends Error {}

/** Only the renderer below can introduce Markdown syntax or external links. */
const plain = (text: string) => text.replace(/[\s\u0000-\u001f\u007f\p{Cf}]+/gu,' ').trim();
const markdownText = (text: string) => plain(text).replace(/[\\\x60*_{}\[\]()<>#+\-.!|~&:@]/g,'\\$&');
const link = (label: string, target: string) => '[' + markdownText(label) + '](<' + target + '>)';
const textFragment = (quote: string) => '#:~:text=' + encodeURIComponent(quote)
  .replace(/[!'()*-]/g,character => '%' + character.charCodeAt(0).toString(16).toUpperCase());

export async function prepareResearchReport(run: JsonObject, data: JsonObject) {
  if (typeof run.run_id !== 'string' || typeof run.question !== 'string' || !Array.isArray(run.sources)) {
    throw new Error('Invalid research report context');
  }
  // The operation input has already passed the research schema.
  const draft = data as Draft;
  const sources = new Map(run.sources.filter(isObject).map(source => [source.id,source]));
  const cited = new Map<string,Evidence>();

  const citation = ({source_id,quote}: Citation) => {
    const key = source_id.toLowerCase();
    const source = sources.get(key);
    const text = quote.replace(/\s+/gu,' ').trim();
    if (!source || source.status !== 'read' || typeof source.excerpt !== 'string' ||
        !text || /\[redacted\]/i.test(text) || !source.excerpt.includes(text) ||
        typeof source.url !== 'string' || typeof source.title !== 'string' ||
        typeof source.fetched_at !== 'string' || !Number.isFinite(Date.parse(source.fetched_at))) {
      throw new ResearchEvidenceError('A citation does not match a clean source excerpt.');
    }
    let evidence = cited.get(key);
    if (!evidence) {
      let url: URL;
      try { url = publicResearchUrl(source.url); }
      catch (error) {
        if (!(error instanceof PublicPageError)) throw error;
        throw new ResearchEvidenceError('A citation points to an excluded source.');
      }
      evidence = {number:cited.size + 1,url,title:source.title,date:new Date(source.fetched_at).toISOString().slice(0,10),
        quotes:new Map()};
      cited.set(key,evidence);
    }
    const quoteUrl = evidence.url.href + textFragment(text);
    evidence.quotes.set(text,quoteUrl);
    return link('[' + evidence.number + ']',quoteUrl);
  };

  const statements = (entries: CitedStatement[]) => entries.map(({text,citations}) =>
    '- ' + markdownText(text) + ' ' + citations.map(citation).join(' '));
  const findings = statements(draft.findings);
  const disagreements = statements(draft.disagreements);
  const unverified = draft.unverified.map(entry => '- ' + markdownText(entry));
  const sourceList = Array.from(cited.values(), ({number,url,title,date,quotes}) => [
    number + '. ' + link(title,url.href) + ' (accessed ' + date + ')',
    ...Array.from(quotes, ([quote,target]) => '    - ' + link('“' + quote + '”',target)),
  ].join('\n'));
  const title = Array.from(plain(run.question)).slice(0,120).join('') || 'Research report';
  const markdown = [
    '## Summary','',markdownText(draft.summary),'',
    '## Findings','',...(findings.length ? findings : ['No findings were verified.']),'',
    '## Disagreements','',...(disagreements.length ? disagreements : ['No disagreements were identified.']),'',
    '## What could not be verified','',...(unverified.length ? unverified : ['No unresolved items were recorded.']),'',
    '## Sources','',...(sourceList.length ? sourceList : ['No sources were cited.']),'',
  ].join('\n');
  try {
    return {title,markdown,sections:await markdownSections(markdown,title,run.run_id),source_ids:Array.from(cited.keys())};
  } catch (error) {
    if (!(error instanceof MarkdownProblem)) throw error;
    throw new ResearchEvidenceError(error.message);
  }
}
