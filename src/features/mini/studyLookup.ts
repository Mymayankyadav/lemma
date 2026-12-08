import {isFlagOn} from '../../flags';
import {browserAvailable} from '../../platform/browser';
import {miniBrowserAvailable, useMiniBrowserAvailable} from './browser';

export const STUDY_LOOKUP_LIMIT = 500;

export function studyLookupAvailable(): boolean {
  return isFlagOn('miniBrowser') && (miniBrowserAvailable() || browserAvailable());
}

export function useStudyLookupAvailable(): boolean {
  const mini = useMiniBrowserAvailable();
  return isFlagOn('miniBrowser') && (mini || browserAvailable());
}

export function studyLookupQuery(text: string): string {
  return Array.from(text.replace(/\s+/gu, ' ').trim()).slice(0, STUDY_LOOKUP_LIMIT).join('').trimEnd();
}

export function studyLookupUrl(text: string): string {
  const url = new URL('https://www.google.com/search');
  url.searchParams.set('q', studyLookupQuery(text));
  return url.href;
}
