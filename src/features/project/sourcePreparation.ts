import type {Source, SourceTranscriptionStat, TranscribedSourcePage} from '../../data/types';
import {chatLink} from '../../lib/chat';

export const demoStudyRecordId = 'source-rudin';

export function isDemoTranscriptionPlaceholder(sourceId: string, page: number, body: string) {
  return sourceId === demoStudyRecordId &&
    body === `Demo source page ${page}. This fixture illustrates a mathematical study record; it is not a transcription of the named book.`;
}

export function withoutDemoTranscription(stat: SourceTranscriptionStat | undefined, page: TranscribedSourcePage | null | undefined) {
  if (!stat || !page || stat.sourceId !== page.sourceId || !isDemoTranscriptionPlaceholder(page.sourceId, page.page, page.body)) return stat;
  return {...stat, transcribed: Math.max(0, stat.transcribed - 1),
    needsCheck: Math.max(0, stat.needsCheck - Number(page.confidence === 'check'))};
}

export function hasPendingSourcePdf(source: Source) {
  return source.status === 'extracting' && source.sha256 == null &&
    (source.bytes ?? 0) > 0 && /\.pdf$/i.test(source.filename);
}

export function sourceNeedsTranscription(source: Source, stat?: SourceTranscriptionStat) {
  // Connector writes can set page_count to the highest page saved so far.
  if (hasPendingSourcePdf(source)) return true;
  const remaining = (stat?.transcribed ?? 0) < Math.max(1, source.pageCount ?? 0);
  return remaining && source.status === 'ready' && !source.hasText;
}

export function sourcePreparation(source: Source, stat?: SourceTranscriptionStat) {
  if (source.status === 'failed') return {label: 'Could not prepare', tone: 'warning'};
  if (stat?.needsCheck) return {label: 'Needs checking', tone: 'warning'};
  if (sourceNeedsTranscription(source, stat)) return {label: 'Awaiting transcription', tone: 'pending'};
  if (source.status !== 'ready') return {label: 'Preparing', tone: 'pending'};
  if (stat?.transcribed) return {label: 'Prepared', tone: 'ready'};
  return source.outline.length ? {label: 'Text available', tone: 'ready'} : {label: 'Awaiting structure', tone: 'pending'};
}

export function sourceTranscriptionHref(source: Source, path: string) {
  return chatLink('claude', `Use the Lemma connector to transcribe the remaining pages of source ${source.short} on the Path ${path}. Read the page images in order, flag illegible text, and save with save_pages.`);
}
