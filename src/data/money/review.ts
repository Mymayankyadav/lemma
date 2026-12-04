const kinds = ['match_uncertain', 'category_uncertain', 'duplicate_suspect', 'series_confirm', 'reconcile_difference'] as const;
export interface MoneyReviewItem {
  id: string; version: number; kind: typeof kinds[number]; refId: string; label: string; detail: string;
  priority: number; dueOn: string | null; status: 'open' | 'snoozed'; meta: Record<string, unknown>; watermark: string | null;
}
export function normalizeMoneyReview(value: unknown): MoneyReviewItem[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap(item => {
    if (!item || typeof item !== 'object' || typeof item.id !== 'string' || typeof item.refId !== 'string' ||
      !Number.isSafeInteger(item.version) || item.version < 1 || (item.status !== 'open' && item.status !== 'snoozed')) return [];
    const kind = kinds.find(value => value === item.kind);
    if (!kind) return [];
    return [{
      id: item.id, version: item.version, kind, refId: item.refId, label: String(item.label ?? ''), detail: String(item.detail ?? ''),
      priority: Number(item.priority ?? 0), dueOn: item.dueOn == null ? null : String(item.dueOn), status: item.status,
      meta: item.meta && typeof item.meta === 'object' && !Array.isArray(item.meta) ? item.meta : {},
      watermark: item.watermark == null ? null : String(item.watermark),
    } satisfies MoneyReviewItem];
  });
}
