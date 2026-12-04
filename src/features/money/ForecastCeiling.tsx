import { Amount, useMoneyPrivacy } from './components';
import { spendingCeilingMinor } from './format';

export function ForecastCeiling({ minor, daily = false, approximate = true }: {
  minor?: number | null; daily?: boolean; approximate?: boolean;
}) {
  const { hidden } = useMoneyPrivacy();
  const display = spendingCeilingMinor(minor, daily);
  return <span>{!hidden && approximate && display !== null && display !== minor && <span className="money-forecast-approx">≈ </span>}
    <Amount minor={display}/></span>;
}
