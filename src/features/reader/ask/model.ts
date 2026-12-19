import type { ReaderCommand, ReaderLayer, ReaderQuoteAnchor, ReaderRef, ReaderTurn } from '../../../data/reader';
import { chatLink } from '../../../lib/chat';
import { LAYER_TITLE, type ReadingSection, type ReadingTarget, type SectionIndex } from '../shared/readingModel';

export const POLL_MS = 3000;
export const QUESTION_LIMIT = 4000;
export const QUOTE_LIMIT = 500;
export const CONTEXT_LIMIT = 64;
export const CARD_FRONT_LIMIT = 1500;
export const CARD_BACK_LIMIT = 3000;

export type Passage = { sectionId: string; layer: ReaderLayer; anchor: ReaderQuoteAnchor; text?: string };
export type AskIntent = 'question' | 'explain' | 'example' | 'visualise' | 'quiz';
export type PassageTurn = ReaderTurn & { requested_at: string; passage_text?: string | null };
type ReaderAsk = Extract<ReaderCommand, { operation: 'ask' }>;
export type AskCommand = ReaderAsk & {patch: ReaderAsk['patch'] & {passage_text?: string}};

export const askActions = [
  { label: 'Explain', intent: 'explain', question: 'Explain this passage.' },
  { label: 'Example', intent: 'example', question: 'Give me a worked example of the idea in this passage.' },
  { label: 'Visualise', intent: 'visualise', question: 'Show me a figure that illustrates this passage.' },
  { label: 'Quiz me', intent: 'quiz', question: 'Give me a quick check on this passage.' },
] as const;

export const normaliseQuote = (text: string) => text.normalize('NFC').replace(/\s+/gu, ' ').trim();
export const limitText = (text: string, max: number) => Array.from(text).slice(0, max).join('');

export function canHighlightPassage({text, anchor}: Passage) {
  const length = Math.max(Array.from(text ?? anchor.exact).length, (anchor.end ?? 0) - (anchor.start ?? 0));
  return length <= QUOTE_LIMIT;
}

export function cardFieldLimits(front: string, back: string) {
  return {front: Array.from(front.trim()).length > CARD_FRONT_LIMIT, back: Array.from(back.trim()).length > CARD_BACK_LIMIT};
}

export function sectionPassage(section: ReadingSection, layer: ReaderLayer, page?: number): Passage {
  return { sectionId: section.id, layer, anchor: {
    exact: limitText(normaliseQuote(section.title) || 'This section', QUOTE_LIMIT),
    prefix: '', suffix: '', ...(page ? { page } : {}),
  } };
}

export function turnPassage(turn: PassageTurn): Passage {
  return { sectionId: turn.section_id, layer: turn.layer, anchor: turn.anchor, ...(turn.passage_text && {text: turn.passage_text}) };
}

export function passageKey({ sectionId, layer, anchor }: Passage): string {
  return JSON.stringify([sectionId, layer, anchor.page, anchor.start, anchor.end, anchor.exact, anchor.prefix, anchor.suffix]);
}

export function groupTurns(turns: readonly PassageTurn[]) {
  const threads = new Map<string, { passage: Passage; turns: PassageTurn[] }>();
  const ordered = [...turns].sort((a, b) => Date.parse(a.requested_at) - Date.parse(b.requested_at) || a.id.localeCompare(b.id));
  for (const turn of ordered) {
    const passage = turnPassage(turn);
    const key = passageKey(passage);
    const thread = threads.get(key);
    if (thread) {
      thread.turns.push(turn);
      if (!thread.passage.text && passage.text) thread.passage = passage;
    }
    else threads.set(key, { passage, turns: [turn] });
  }
  return threads;
}

export function newAsk(book: string, passage: Passage, question: string, operationId = crypto.randomUUID()): AskCommand {
  return {
    resource: 'reader_turns', operation: 'ask', operationId, expectedVersion: 0,
    target: { source_id: book, id: operationId },
    patch: { section_id: passage.sectionId, layer: passage.layer, anchor: passage.anchor, question: question.trim(),
      ...(passage.text && passage.text !== passage.anchor.exact && {passage_text: passage.text}) },
  };
}

export function passagePrompt(bookTitle: string, passage: Passage, question: string) {
  const { layer, anchor } = passage;
  const context = [bookTitle, LAYER_TITLE[layer], anchor.page ? `p. ${anchor.page}` : null].filter(Boolean).join(' · ');
  return `${question.trim()}\n\nFrom ${context}\n\n“${passage.text ?? anchor.exact}”`;
}

export const askClaudeLink = (bookTitle: string, passage: Passage, question: string) =>
  chatLink('claude', passagePrompt(bookTitle, passage, question));

export const readAlongLink = (code: string) => chatLink('claude', `Read along with me in Lemma · ${code}`);

export function originalCitation(ref: ReaderRef, index: SectionIndex, current: ReadingSection, pdf: boolean,
  pageTargets?: ReadonlyMap<number, ReadingTarget>): (ReadingTarget & { label: string }) | null {
  if (ref.kind === 'section') {
    const section = index.byId.get(ref.section_id);
    return section ? { sectionId: section.id, label: section.label ? `${section.label} · ${section.title}` : section.title } : null;
  }
  if (!pdf) {
    const target = pageTargets?.get(ref.page);
    return target ? {...target, label: `p. ${ref.page}`} : null;
  }
  const match = [...index.contents].filter(({section}) =>
    section.pageFrom != null && section.pageFrom <= ref.page && (section.pageTo ?? section.pageFrom) >= ref.page)
    .sort((a, b) => ((a.section.pageTo ?? a.section.pageFrom!) - a.section.pageFrom!) -
      ((b.section.pageTo ?? b.section.pageFrom!) - b.section.pageFrom!) || b.section.ord - a.section.ord)[0];
  return { sectionId: match?.section.id ?? current.id, page: ref.page, label: `p. ${ref.page}` };
}
