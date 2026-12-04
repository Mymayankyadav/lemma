import type { MoneyProofOptionInput } from '../../../supabase/functions/_shared/money/proof';
import type { TransportLeg } from '../../../supabase/functions/_shared/money/options';
import type { SupplyItem } from './contract';

export interface SavedRecipeIngredient {
  itemId: string; quantity: string; replacementMinor: number; topUpMinor?: number;
}
export interface SavedDecisionOptionDraft {
  id?: string;
  kind: 'nearby' | 'delivery' | 'cook' | 'route';
  label: string;
  amountMinor: number;
  minutes: number;
  bufferMinutes?: number;
  legs?: TransportLeg[];
  ingredients?: SavedRecipeIngredient[];
}
export interface SavedDecisionOption extends SavedDecisionOptionDraft {
  id: string; version: number; asOf: string;
}

export function resolveDemoDecisionOption(saved: SavedDecisionOption, stock: readonly SupplyItem[], today: string,
  departureMinute?: number): MoneyProofOptionInput {
  const option: MoneyProofOptionInput = { key: `saved-${saved.id}`, label: saved.label, type: saved.kind,
    amountMinor: saved.amountMinor, minutes: saved.minutes, priceAsOf: saved.asOf };
  if (saved.kind === 'route') return { ...option, departureMinute, bufferMinutes: saved.bufferMinutes, legs: saved.legs, presetVersion: saved.version };
  if (saved.kind !== 'cook') return option;
  let cash = 0, replacement = 0, waste = 0, uncertain = 0, topUps = 0;
  let missing = false;
  const expiryWindow = Date.parse(today) + 2 * 86_400_000;
  for (const ingredient of saved.ingredients ?? []) {
    const row = stock.find(item => item.id === ingredient.itemId && !item.archived);
    const needed = Number(ingredient.quantity);
    const quantity = row?.estimatedQuantity ? Number(row.estimatedQuantity) : NaN;
    const expires = row?.expiresOn ?? null;
    replacement += ingredient.replacementMinor;
    if (row?.grade === 'reported' && (!expires || expires >= today) && quantity >= needed) {
      if (expires && Date.parse(expires) <= expiryWindow) waste += ingredient.replacementMinor;
    } else if (row?.grade === 'estimated' && (!expires || expires >= today) && (row.levelEstimate?.low ?? -1) >= needed) {
      uncertain += 1;
    } else if ((expires && expires < today || row?.grade === 'reported' && quantity < needed) && ingredient.topUpMinor !== undefined) {
      topUps += 1;
      cash += ingredient.topUpMinor;
    } else missing = true;
  }
  return { ...option, amountMinor: cash, costPerMealMinor: replacement, wasteAvoidedMinor: waste, topUps,
    stockProbability: missing || topUps > 2 ? 0 : Math.max(0, 1 - .1 * uncertain) };
}
