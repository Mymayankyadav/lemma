import type {ReaderCheck, ReaderCheckAnswer, ReaderPlan, ReaderPlanBlock, ReaderQuestion, ReaderQuoteAnchor} from '../../../data/reader';
import type {ReaderBlock} from '../../../reader/doc';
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
  return question.kind === 'short' ? normalized(answer) === normalized(question.answer) : answer === question.answer;
}

export function isQuickCheckComplete(check: ReaderCheck | undefined, answers: readonly ReaderCheckAnswer[] | undefined, refreshing: boolean) {
  return !!check && !!answers && !refreshing && check.questions.length > 0 && check.questions.every(question => answers.some(row =>
    row.source_id === check.source_id && row.check_id === check.id && row.question_id === question.id &&
    isCheckAnswerCorrect(question, row.answer)));
}

type CheckSection = {sectionId: string; blocks: readonly ReaderBlock[]; layer?: ReadingLayer};
type Span = {block: ReaderBlock; index: number; end: number};

function blockText(block: ReaderBlock) {
  if ('content' in block) return plainText(block.content);
  if (block.type === 'figure') return plainText(block.body ?? []);
  if (block.type === 'table') return [plainText(block.caption ?? []), ...block.rows.flatMap(row => row.map(plainText))].join(' ');
  if (block.type === 'equation') return block.text ?? block.tex ?? '';
  if (block.type === 'code') return block.text;
  return 'title' in block ? block.title ?? '' : '';
}

function indexSection({sectionId, blocks, layer = 'original'}: CheckSection) {
  const stack: {block: ReaderBlock; caption?: string}[] = blocks.map(block => ({block})).reverse();
  const parts: string[] = [];
  const spans: Span[] = [];
  let index = 0;
  while (stack.length) {
    const {block, caption} = stack.pop()!;
    const text = normalized(caption ?? blockText(block));
    if (text) {
      spans.push({block, index, end: index + text.length});
      parts.push(text);
      index += text.length + 1;
    }
    if (caption !== undefined) continue;
    if (block.type === 'figure' && block.caption.length) stack.push({block, caption: plainText(block.caption)});
    const children = block.type === 'list' ? block.items.flat() : 'blocks' in block ? block.blocks ?? [] : [];
    for (let i = children.length - 1; i >= 0; i--) {
      stack.push({block: children[i]});
    }
  }
  return {sectionId, layer, body: parts.join(' '), spans};
}

type IndexedSection = ReturnType<typeof indexSection>;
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
  for (const {sectionId, layer, body, spans} of sections) {
    let spanIndex = 0;
    const expected = utf16Index(body, quote.start);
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
  for (const {sectionId, layer, body, spans} of sections) {
    const index = utf16Index(body, quote.start);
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
function sourceQuoteText(source: string) {
  if (!source) return '';
  const literals: string[] = [];
  const protect = (text: string) => `\uE000${literals.push(text) - 1}\uE001`;
  // Translate source TeX prose to Markdown, preserving code and math verbatim.
  const protectedSource = source.replace(/(`+)([\s\S]*?)\1|\$\$([\s\S]+?)\$\$|\$((?:\\.|[^$\n])+)\$|\\\(([\s\S]+?)\\\)|\\\[([\s\S]+?)\\\]/g,
    (match, _ticks, _code, _display, _math, paren, bracket) => protect(
      paren !== undefined ? `$${paren}$` : bracket !== undefined ? `$$${bracket}$$` : match));
  const markdown = protectedSource.replace(/\\(textbf|textit|emph|texttt)\{([^{}]*)\}/g, (_match, kind, value) => {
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
  return indexSection({sectionId: 'quote', blocks}).body;
}

/** Resolve a stored quote to the same block anchor the ordinary reading view renders. */
export function makeCheckParagraphLinks(bookId: string, sections: readonly CheckSection[], preferredLayer: ReadingLayer = 'original') {
  const indexed = sections.map(indexSection);
  return ({anchor}: ReaderQuestion) => {
    const link = (hit: Hit | undefined) => hit
      ? sectionPath(bookId, {sectionId: hit.sectionId, anchor: hit.block.id}, hit.layer)
      : null;
    if (!normalized(anchor.exact)) return link(bestHit(positionHits(indexed, anchor), preferredLayer, anchor.page).hit);
    const contextual = bestHit(quoteHits(indexed, anchor), preferredLayer, anchor.page);
    if (contextual.found) return link(contextual.hit);
    const rendered = {
      exact: sourceQuoteText(anchor.exact), prefix: sourceQuoteText(anchor.prefix), suffix: sourceQuoteText(anchor.suffix),
      page: anchor.page,
    };
    // Source offsets cease to identify a position once markup has been removed.
    const renderedContext = bestHit(quoteHits(indexed, rendered), preferredLayer, anchor.page);
    if (renderedContext.found) return link(renderedContext.hit);
    // The source can change around an intact quote. Require a uniquely located paragraph.
    const raw = bestHit(quoteHits(indexed, {...anchor, prefix: '', suffix: ''}), preferredLayer, anchor.page);
    if (raw.found) return link(raw.hit);
    return link(bestHit(quoteHits(indexed, {...rendered, prefix: '', suffix: ''}), preferredLayer, anchor.page).hit);
  };
}
