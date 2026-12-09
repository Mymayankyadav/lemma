import type {Source, SourceTranscriptionStat} from '../../data/types';
import {chatLink} from '../../lib/chat';

export function sourceNeedsTranscription(source: Source, stat?: SourceTranscriptionStat) {
  return source.status === 'ready' && !source.hasText && (stat?.transcribed ?? 0) < (source.pageCount ?? 1);
}

export function sourcePreparation(source: Source, stat?: SourceTranscriptionStat) {
  if (source.status === 'failed') return {label: 'Could not prepare', tone: 'warning'};
  if (source.status !== 'ready') return {label: 'Preparing', tone: 'pending'};
  if (stat?.needsCheck) return {label: 'Needs checking', tone: 'warning'};
  if (sourceNeedsTranscription(source, stat)) return {label: 'Awaiting transcription', tone: 'pending'};
  if (stat?.transcribed) return {label: 'Prepared', tone: 'ready'};
  return source.outline.length ? {label: 'Text available', tone: 'ready'} : {label: 'Awaiting structure', tone: 'pending'};
}

export function sourceTranscriptionHref(source: Source, path: string) {
  return chatLink('claude', `Use the Lemma connector to transcribe the remaining pages of source ${source.short} on the Path ${path}. Read the page images in order, flag illegible text, and save with save_pages.`);
}
