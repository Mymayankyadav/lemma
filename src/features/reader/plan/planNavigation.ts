export type PlanReadingContext = {bookId: string; planId: string | null; blockId: string | null};
export type CheckParagraph = {planId: string; blockId: string; checkId: string; questionId: string};

export function planParagraphPath(bookId: string, target: CheckParagraph) {
  return `/read/${encodeURIComponent(bookId)}?${new URLSearchParams(target)}`;
}

export function planParagraphFromQuery(query: URLSearchParams): CheckParagraph | null {
  const planId = query.get('planId'), blockId = query.get('blockId');
  const checkId = query.get('checkId'), questionId = query.get('questionId');
  return planId && blockId && checkId && questionId ? {planId, blockId, checkId, questionId} : null;
}

/** A history entry owns its context. Ordinary in-reader links may inherit it. */
export function resolvePlanNavigation(
  previous: PlanReadingContext | null, bookId: string, search: string, navigation: 'POP' | 'PUSH' | 'REPLACE',
) {
  const query = new URLSearchParams(search);
  const planId = query.get('planId'), blockId = query.get('blockId');
  const fromUrl = {bookId, planId, blockId};
  if (navigation === 'POP') return {context: fromUrl, redirectSearch: null};

  const samePlan = previous?.bookId === bookId && (!planId || planId === previous.planId);
  const context = samePlan && previous ? {...previous, blockId: blockId ?? previous.blockId} : fromUrl;
  if (query.get('plan') === '1' || !context.planId || (planId && (blockId || !context.blockId))) {
    return {context, redirectSearch: null};
  }
  if (!planId) query.set('planId', context.planId);
  if (!blockId && context.blockId) query.set('blockId', context.blockId);
  return {context, redirectSearch: '?' + query};
}

/** Outline revisions are identity tokens. Undo can restore an earlier token. */
export function canRefreshBookStructure(current: number | undefined, started: number, loaded: number) {
  return current === started && loaded !== started;
}
