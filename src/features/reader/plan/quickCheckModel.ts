import {lexer, walkTokens} from 'marked';
import type {ReaderCheck, ReaderCheckAnswer, ReaderPlan, ReaderPlanBlock, ReaderQuestion, ReaderQuoteAnchor} from '../../../data/reader';
import type {ReaderBlock, ReaderInline} from '../../../reader/doc';
import {DocumentBuilder, plainText} from '../../../reader/doc/document';
import {buildMarkdown} from '../../../reader/doc/markdown';
import {matchingQuoteOffsets} from '../shared/readingContent';
import {sectionPath, type ReadingLayer} from '../shared/readingModel';

export type CheckAnswer = ReaderCheckAnswer['answer'];

export function checkForPlanBlock(block: ReaderPlanBlock, checks: readonly ReaderCheck[], planId: string) {
  return checks.find(check => check.plan_id === planId && check.block_id === block.id &&
    (!block.check_id || check.id === block.check_id));
}

export function blockHasQuickCheck(block: ReaderPlanBlock, checks: readonly ReaderCheck[], planId: string) {
  return !!block.check_id || !!checkForPlanBlock(block, checks, planId);
}

export function planChecksMissing(plans: readonly ReaderPlan[], checks: readonly ReaderCheck[]) {
  return plans.some(plan => plan.blocks.some(block => block.check_id && !checkForPlanBlock(block, checks, plan.id)));
}

export function cacheCheckAnswer(previous: ReaderCheckAnswer[] | undefined, saved: ReaderCheckAnswer): ReaderCheckAnswer[] {
  const sameQuestion = (row: ReaderCheckAnswer) => row.source_id === saved.source_id &&
    row.check_id === saved.check_id && row.question_id === saved.question_id;
  const observed = previous?.find(sameQuestion);
  // An operation replay returns its original receipt, even after another answer was saved.
  if (observed && observed.version >= saved.version) return previous!;
  return [...(previous ?? []).filter(row => !sameQuestion(row)), saved];
}

const normalized = (text: string) => text.normalize('NFC').replace(/\s+/g, ' ').trim();
const prosePhrase = /^[\p{L}\p{M}]{2,}(?: [\p{L}\p{M}]{2,})+$/u;
const proseWord = /^(?:[\p{Ll}\p{M}]+|\p{Lu}[\p{Ll}\p{M}]{2,})$/u;
const scientificUnit = /^(?:da|[qryzafpnµμmcdhkMGTPEZYRQ])?(?:m|g|s|A|K|mol|cd|rad|sr|Hz|N|Pa|J|W|C|V|F|Ω|S|Wb|T|H|lm|lx|Bq|Gy|Sv|kat|L|l|eV|bar)$/u;

export function canSaveCheckAnswer(question: ReaderQuestion, answer: CheckAnswer) {
  if (question.kind === 'msq') {
    return Array.isArray(answer) && answer.length > 0 && new Set(answer).size === answer.length &&
      answer.every(option => question.options.includes(option));
  }
  return typeof answer === 'string' && (question.kind === 'short' ? !!answer.trim() : question.options.includes(answer));
}

export function isCheckAnswerCorrect(question: ReaderQuestion, answer: CheckAnswer) {
  if (question.kind === 'msq') {
    return Array.isArray(answer) && answer.length === question.answer.length &&
      question.answer.every(option => answer.includes(option));
  }
  if (typeof answer !== 'string') return false;
  if (question.kind !== 'short') return answer === question.answer;
  const expected = normalized(question.answer), received = normalized(answer);
  if (received === expected) return true;
  if (received.toLowerCase() !== expected.toLowerCase()) return false;
  const words = expected.split(' '), responseWords = received.split(' ');
  // Ordinary prose tolerates capitalization, but word-shaped units still carry case (ms versus MS).
  return prosePhrase.test(expected) && words.every(word => proseWord.test(word)) &&
    (received === received.toUpperCase() || responseWords.every(word => proseWord.test(word))) &&
    words.every((word, i) => word === responseWords[i] ||
      (!scientificUnit.test(word) && !scientificUnit.test(responseWords[i])));
}

export function isQuickCheckComplete(check: ReaderCheck | undefined, answers: readonly ReaderCheckAnswer[] | undefined, refreshing: boolean) {
  return !!check && !!answers && !refreshing && check.questions.length > 0 && check.questions.every(question => answers.some(row =>
    row.source_id === check.source_id && row.check_id === check.id && row.question_id === question.id &&
    isCheckAnswerCorrect(question, row.answer)));
}

type CheckSection = {sectionId: string; blocks: readonly ReaderBlock[]; layer?: ReadingLayer; source?: string};
type Span = {block: ReaderBlock; index: number; end: number};
type QuoteProjection = {inlineText: typeof plainText; latex: boolean};

const latexStyles = new Set(['ref', 'eqref', 'autoref', 'cref']);
const latexReference = /\\(ref|eqref|autoref|[cC]ref)\*?\s*\{([^{}]*)\}/;
const latexReferences = new RegExp(String.raw`\\\\|${latexReference.source}`, 'g');

function referenceKey(style: string, key: string) {
  const encoded = Array.from(key, char => char.codePointAt(0)!.toString(16)).join('.');
  return `\uFDD2${style}:${encoded}\uFDD3`;
}

function referenceKeyText(inlines: ReaderInline[], footnotes: boolean, latex: boolean): string {
  return inlines.map(inline => {
    if (inline.type === 'reference' && ((footnotes && inline.style === 'footnote') || (latex && latexStyles.has(inline.style)))) {
      return referenceKey(inline.style, inline.key);
    }
    if ('content' in inline && inline.content) return referenceKeyText(inline.content, footnotes, latex);
    return plainText([inline]);
  }).join('');
}

function blockText(block: ReaderBlock, inlineText: typeof plainText) {
  if ('content' in block) return inlineText(block.content);
  if (block.type === 'figure') return inlineText(block.body ?? []);
  if (block.type === 'table') return [inlineText(block.caption ?? []), ...block.rows.flatMap(row => row.map(inlineText))].join(' ');
  if (block.type === 'equation') return block.text ?? block.tex ?? '';
  if (block.type === 'code') return block.text;
  return 'title' in block ? block.title ?? '' : '';
}

function indexSection({sectionId, blocks, layer = 'original', source}: CheckSection, inlineText = plainText) {
  const stack: {block: ReaderBlock; caption?: string}[] = blocks.map(block => ({block})).reverse();
  const parts: string[] = [];
  const spans: Span[] = [];
  let index = 0;
  while (stack.length) {
    const {block, caption} = stack.pop()!;
    const text = normalized(caption ?? blockText(block, inlineText));
    if (text) {
      spans.push({block, index, end: index + text.length});
      parts.push(text);
      index += text.length + 1;
    }
    if (caption !== undefined) continue;
    if (block.type === 'figure' && block.caption.length) stack.push({block, caption: inlineText(block.caption)});
    const children = block.type === 'list' ? block.items.flat() : 'blocks' in block ? block.blocks ?? [] : [];
    for (let i = children.length - 1; i >= 0; i--) {
      stack.push({block: children[i]});
    }
  }
  return {sectionId, layer, source, body: parts.join(' '), spans};
}

type IndexedSection = ReturnType<typeof indexSection>;
type SourceSection = IndexedSection & {definitions: ReadonlyMap<string, string>};
type Hit = {sectionId: string; layer: ReadingLayer; block: ReaderBlock; atOffset: boolean};

function utf16Index(text: string, offset: number | undefined) {
  if (offset === undefined) return undefined;
  let index = 0;
  for (const char of text) {
    if (offset-- === 0) return index;
    index += char.length;
  }
  return offset === 0 ? index : undefined;
}

function* quoteHits(sections: readonly IndexedSection[], quote: ReaderQuoteAnchor): Generator<Hit> {
  for (const {sectionId, layer, body, spans, source} of sections) {
    let spanIndex = 0;
    const expected = source === undefined ? utf16Index(body, quote.start) : undefined;
    for (const index of matchingQuoteOffsets(body, quote)) {
      while (spans[spanIndex] && index >= spans[spanIndex].end) spanIndex++;
      const span = spans[spanIndex];
      if (span && index >= span.index && (!quote.page || !span.block.page || span.block.page === quote.page)) {
        yield {sectionId, layer, block: span.block, atOffset: index === expected};
      }
    }
  }
}

function* positionHits(sections: readonly IndexedSection[], quote: ReaderQuoteAnchor): Generator<Hit> {
  for (const {sectionId, layer, body, spans, source} of sections) {
    const index = source === undefined ? utf16Index(body, quote.start) : undefined;
    for (const span of spans) {
      if (span.block.type !== 'paragraph') continue;
      const onPage = span.block.page === quote.page;
      const atOffset = index !== undefined && index >= span.index && index < span.end;
      if ((atOffset && (!quote.page || !span.block.page || onPage)) || (quote.start === undefined && quote.page && onPage)) {
        yield {sectionId, layer, block: span.block, atOffset};
      }
    }
  }
}

function bestHit(hits: Iterable<Hit>, preferredLayer: ReadingLayer, page?: number) {
  let best: Hit | undefined;
  let bestScore = -1;
  let ambiguous = false;
  for (const hit of hits) {
    const layerScore = hit.layer === preferredLayer ? 2 : hit.layer === 'original' ? 1 : 0;
    // A section heading repeating a paragraph's words is not a second paragraph candidate.
    // Keep nonparagraph anchors as a fallback when the quote has no paragraph hit.
    const score = (hit.block.type === 'paragraph' ? 16 : 0) + layerScore +
      (hit.atOffset ? 4 : 0) + (page !== undefined && page === hit.block.page ? 8 : 0);
    if (score > bestScore) {
      best = hit;
      bestScore = score;
      ambiguous = false;
    } else if (score === bestScore && best &&
      (best.sectionId !== hit.sectionId || best.layer !== hit.layer || best.block.id !== hit.block.id)) {
      ambiguous = true;
    }
  }
  return {hit: ambiguous ? undefined : best, found: best !== undefined};
}

/** Stored anchors can quote source markup while the reader indexes its rendered inline text. */
function sourceQuoteBlocks(source: string, latex: boolean) {
  const literals: string[] = [];
  const protect = (text: string) => `\uE000${literals.push(text) - 1}\uE001`;
  // Inline math gives escaped pairs and plain characters distinct starts. Markdown handles escapes outside math.
  const protectedSource = source.replace(/(`+)([\s\S]*?)\1|\$\$([\s\S]+?)\$\$|\$((?:\\[^\r\n]|[^\\$\r\n])+)\$|\\\(([\s\S]+?)\\\)|\\\[([\s\S]+?)\\\]|(\\[^\r\n])/g,
    (match, _ticks, _code, _display, _math, paren, bracket, escaped) => escaped ?? protect(
      paren !== undefined ? `$${paren}$` : bracket !== undefined ? `$$${bracket}$$` : match));
  const keyed = latex ? protectedSource.replace(latexReferences, (match, command, labels) => command
    ? labels.split(',').map((label: string) => label.trim()).filter(Boolean)
      .map((label: string) => referenceKey(command.toLowerCase(), label)).join(', ')
    : match) : protectedSource;
  const markdown = keyed.replace(/\\(textbf|textit|emph|texttt)\{([^{}]*)\}/g, (_match, kind, value) => {
    const marker = kind === 'textbf' ? '**' : kind === 'texttt' ? '`' : '*';
    return marker + value + marker;
  }).replace(/\uE000(\d+)\uE001/g, (_match, index) => literals[Number(index)]);
  const builder = new DocumentBuilder('markdown');
  buildMarkdown(markdown, builder);
  const stack = [...builder.finish().sections].reverse();
  const blocks: ReaderBlock[] = [];
  while (stack.length) {
    const section = stack.pop()!;
    blocks.push(...section.blocks);
    stack.push(...[...section.children].reverse());
  }
  return blocks;
}

function referenceDefinitions(source?: string) {
  const definitions = new Map<string, string>();
  if (source?.includes(']:')) {
    walkTokens(lexer(source, {gfm: true}), token => {
      if (token.type === 'def' && !token.tag.startsWith('^')) definitions.set(token.tag, token.raw.trim());
    });
  }
  return definitions;
}

function sourceQuoteText(source: string, definitions: ReadonlyMap<string, string>, projection: QuoteProjection) {
  if (!source) return '';
  let inherited: string[] = [];
  if (definitions.size && source.includes('[')) {
    const local = referenceDefinitions(source);
    inherited = [...definitions].filter(([tag]) => !local.has(tag)).map(([, text]) => text);
  }
  // Supply the document's definitions to the parser and exclude the added definition blocks from the quote.
  const blocks = sourceQuoteBlocks([...inherited, source].join('\n\n'), projection.latex).slice(inherited.length);
  return indexSection({sectionId: 'quote', blocks}, projection.inlineText).body;
}

function contextMatches(before: string, after: string, prefix: string, suffix: string) {
  return (!prefix || normalized(before).endsWith(prefix)) && (!suffix || normalized(after).startsWith(suffix));
}

function offsetMarkerStart(source: string, start: number, end: number) {
  const range = source.slice(start, end);
  // An unindented marker on a blank line can split an indented code block.
  if (range && !range.trim()) return start - /\s*$/.exec(source.slice(0, start))![0].length;
  const leading = /^(?:\s+|(?:[-+*]|\d{1,9}[.)])[ \t]+|>[ \t]*)*/.exec(range)![0].length;
  const position = start + leading;
  if (position === end) return start;
  const lineStart = Math.max(source.lastIndexOf('\n', position - 1), source.lastIndexOf('\r', position - 1)) + 1;
  let prefix = source.slice(lineStart, position);
  while (prefix) {
    const delimiter = /^(?:[ \t]+|>[ \t]*|(?:[-+*]|\d{1,9}[.)])[ \t]+)/.exec(prefix);
    if (!delimiter) return start; // A literal operator within prose is not a Markdown container.
    prefix = prefix.slice(delimiter[0].length);
  }
  return position;
}

/** Map Unicode positions in the connector's raw body to a rendered paragraph. */
function* sourceOffsetHits(sections: readonly SourceSection[], quote: ReaderQuoteAnchor, projection: QuoteProjection): Generator<Hit> {
  if (quote.start === undefined) return;
  const exact = normalized(quote.exact);
  const prefix = normalized(quote.prefix);
  const suffix = normalized(quote.suffix);
  for (const section of sections) {
    const {source, sectionId, layer, definitions} = section;
    if (source === undefined) continue;
    const start = utf16Index(source, quote.start);
    const end = utf16Index(source, quote.end);
    if (start === undefined || end === undefined || end < start) continue;
    const renderedRange = sourceQuoteText(source.slice(start, end), definitions, projection);
    if (exact && renderedRange !== sourceQuoteText(quote.exact, definitions, projection)) continue;
    let marker = '\uFDD0position\uFDEF';
    while (source.includes(marker)) marker += '\uFDEF';
    // An offset-only range can begin before its paragraph's whitespace or Markdown container syntax.
    // Put the marker inside the selected content so it neither joins the previous paragraph nor breaks a nested list.
    const markerStart = exact ? start : offsetMarkerStart(source, start, end);
    const original = indexSection({sectionId, blocks: sourceQuoteBlocks(source, projection.latex)}, projection.inlineText);
    const marked = indexSection({sectionId, blocks: sourceQuoteBlocks(source.slice(0, markerStart) + marker + source.slice(markerStart), projection.latex)},
      projection.inlineText);
    let indexed = marked;
    let offset = marked.body.indexOf(marker);
    let afterMarker = offset + marker.length;
    if (offset < 0 || normalized(marked.body.replace(marker, '')) !== original.body) {
      // Opening list and quotation delimiters can change meaning when preceded by a marker.
      // The independently rendered parts establish the boundary when they reconstruct the full text.
      if (exact && !renderedRange) continue;
      const before = sourceQuoteText(source.slice(0, start), definitions, projection);
      const after = sourceQuoteText(source.slice(renderedRange ? end : start), definitions, projection);
      if ([before, renderedRange, after].filter(Boolean).join(' ') !== original.body) continue;
      indexed = original;
      offset = before ? before.length + 1 : 0;
      afterMarker = offset;
    }
    // An unchanged quote can occupy the old offset after a different paragraph moves there.
    if (!contextMatches(source.slice(0, start), source.slice(end), prefix, suffix)) {
      const after = normalized(indexed.body.slice(afterMarker));
      if ((exact && !renderedRange) || !after.startsWith(renderedRange) ||
        !contextMatches(indexed.body.slice(0, offset), after.slice(renderedRange.length),
          sourceQuoteText(quote.prefix, definitions, projection) || prefix,
          sourceQuoteText(quote.suffix, definitions, projection) || suffix)) continue;
    }
    const text = (indexed: IndexedSection, span: Span) => normalized(indexed.body.slice(span.index, span.end).replace(marker, ''));
    const selected = indexed.spans.find(span => offset >= span.index && offset < span.end);
    if (!selected) continue;
    const selectedText = text(indexed, selected);
    const matching = (indexed: IndexedSection, candidate = selected, candidateText = selectedText) => indexed.spans.filter(span =>
      span.block.type === candidate.block.type && text(indexed, span) === candidateText);
    const sourceMatches = matching(indexed);
    const originalMatches = matching(original);
    const renderedMatches = matching(section);
    if (sourceMatches.length !== originalMatches.length || sourceMatches.length !== renderedMatches.length) continue;
    if (!exact && end > start && !source.slice(start, end).trim()) {
      // A partial separator belongs to neither paragraph. Check its entire whitespace run.
      // Probe before the final line break so an adjacent closing code fence stays intact.
      const whitespaceStart = markerStart;
      const whitespaceEnd = end + /^\s*/.exec(source.slice(end))![0].length;
      const lastBreak = Math.max(source.lastIndexOf('\n', whitespaceEnd - 1), source.lastIndexOf('\r', whitespaceEnd - 1));
      const inSelectedBlock = (position: number) => {
        const boundary = position === markerStart ? marked : indexSection({sectionId,
          blocks: sourceQuoteBlocks(source.slice(0, position) + marker + source.slice(position), projection.latex)}, projection.inlineText);
        if (normalized(boundary.body.replace(marker, '')) !== original.body) return false;
        const boundaryOffset = boundary.body.indexOf(marker);
        const boundarySpan = boundary.spans.find(span => boundaryOffset >= span.index && boundaryOffset < span.end);
        if (!boundarySpan) return false;
        const boundaryText = text(boundary, boundarySpan);
        const boundaryMatches = matching(boundary, boundarySpan, boundaryText);
        const originalBoundaryMatches = matching(original, boundarySpan, boundaryText);
        return boundaryMatches.length === originalBoundaryMatches.length &&
          originalMatches[sourceMatches.indexOf(selected)] === originalBoundaryMatches[boundaryMatches.indexOf(boundarySpan)];
      };
      if (lastBreak >= whitespaceStart && !inSelectedBlock(whitespaceStart)) continue;
      const right = lastBreak < whitespaceStart ? end - 1 :
        lastBreak - (source[lastBreak] === '\n' && source[lastBreak - 1] === '\r' ? 1 : 0);
      // When the blank-line probe breaks indented code, probe beside the next token
      // after its indentation. It must still match the same original code block.
      if (!inSelectedBlock(right) && (selected.block.type !== 'code' || !inSelectedBlock(whitespaceEnd))) continue;
    }
    const target = renderedMatches[sourceMatches.indexOf(selected)];
    if (target && (!quote.page || !target.block.page || target.block.page === quote.page)) {
      yield {sectionId, layer, block: target.block, atOffset: true};
    }
  }
}

function* renderedQuoteHits(quotes: readonly {section: IndexedSection; quote: ReaderQuoteAnchor}[], contextual = true) {
  for (const {section, quote} of quotes) yield* quoteHits([section], contextual ? quote : {...quote, prefix: '', suffix: ''});
}

/** Resolve a stored quote to the same block anchor the ordinary reading view renders. */
export function makeCheckParagraphLinks(bookId: string, sections: readonly CheckSection[], preferredLayer: ReadingLayer = 'original') {
  const definitions = sections.map(section => referenceDefinitions(section.source));
  const indexes = new Map<string, {projection: QuoteProjection; indexed: SourceSection[]}>();
  function quoteIndex(footnotes: boolean, latex: boolean) {
    const key = JSON.stringify([footnotes, latex]);
    const cached = indexes.get(key);
    if (cached) return cached;
    const inlineText = footnotes || latex ? (inlines: ReaderInline[]) => referenceKeyText(inlines, footnotes, latex) : plainText;
    const context = {projection: {inlineText, latex}, indexed: sections.map((section, i) => ({
      ...indexSection(section, inlineText), definitions: definitions[i],
    }))};
    indexes.set(key, context);
    return context;
  }
  return ({anchor}: ReaderQuestion) => {
    const fields = [anchor.exact, anchor.prefix, anchor.suffix];
    const {projection, indexed} = quoteIndex(fields.some(text => /\[\^[^\]\s]+\]/.test(text)),
      fields.some(text => latexReference.test(text)));
    const link = (hit: Hit | undefined) => hit
      ? sectionPath(bookId, {sectionId: hit.sectionId, anchor: hit.block.id}, hit.layer)
      : null;
    const sourcePosition = bestHit(sourceOffsetHits(indexed, anchor, projection), preferredLayer, anchor.page);
    if (sourcePosition.found) return link(sourcePosition.hit);
    if (!normalized(anchor.exact)) return link(bestHit(positionHits(indexed, anchor), preferredLayer, anchor.page).hit);
    const contextual = bestHit(quoteHits(indexed, anchor), preferredLayer, anchor.page);
    if (contextual.found) return link(contextual.hit);
    const rendered = indexed.map(section => ({section, quote: {
      exact: sourceQuoteText(anchor.exact, section.definitions, projection),
      prefix: sourceQuoteText(anchor.prefix, section.definitions, projection),
      suffix: sourceQuoteText(anchor.suffix, section.definitions, projection),
      page: anchor.page,
    }}));
    // Without a source-position match, rendered text still needs a unique contextual match.
    const renderedContext = bestHit(renderedQuoteHits(rendered), preferredLayer, anchor.page);
    if (renderedContext.found) return link(renderedContext.hit);
    // The source can change around an intact quote. Require a uniquely located paragraph.
    const raw = bestHit(quoteHits(indexed, {...anchor, prefix: '', suffix: ''}), preferredLayer, anchor.page);
    if (raw.found) return link(raw.hit);
    return link(bestHit(renderedQuoteHits(rendered, false), preferredLayer, anchor.page).hit);
  };
}
