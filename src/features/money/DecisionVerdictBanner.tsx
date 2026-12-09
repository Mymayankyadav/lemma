import { Check, Clock, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { PrivateText } from './components';
import type { MoneyVerdict } from './decisionVerdict';
import './decisionVerdict.css';

const choices = {
  buy: { label: 'Buy', Icon: Check }, wait: { label: 'Wait', Icon: Clock }, skip: { label: 'Skip', Icon: X },
};

type PriceSlot = 'decision' | 'wishlist' | 'shopping-list' | 'kite-basket';

export function DecisionVerdictBanner({ value, compact, priceSlot, priceAction }: {
  value: MoneyVerdict; compact?: boolean; priceSlot?: PriceSlot; priceAction?: ReactNode;
}) {
  const { label, Icon } = choices[value.choice];
  return <div className="money-verdict-banner" data-choice={value.choice} data-compact={compact || undefined}
    data-money-check-price-slot={priceSlot}>
    <strong><Icon aria-hidden="true" size={18}/>{label}</strong>
    {value.reason && <p><PrivateText>{value.reason}</PrivateText></p>}
    {priceAction}
  </div>;
}
