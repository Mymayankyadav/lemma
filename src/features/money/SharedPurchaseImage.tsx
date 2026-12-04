import { useEffect, useState } from 'react';
import { ShowAmounts, useMoneyPrivacy } from './components';
import { useMoneyImportFile } from './importFile';

/** A local visual reference; the owner supplies and reviews the price. */
export function SharedPurchaseImage() {
  const file = useMoneyImportFile('/money/ask');
  const { hidden } = useMoneyPrivacy();
  const [source, setSource] = useState<string | null>(null);
  useEffect(() => {
    if (!file || hidden) { setSource(null); return; }
    const url = URL.createObjectURL(file);
    setSource(url);
    return () => URL.revokeObjectURL(url);
  }, [file, hidden]);
  if (!file) return null;
  return <figure className="money-shared-image">
    {hidden ? <ShowAmounts>Show shared image</ShowAmounts> : source && <img src={source} alt="Shared product reference"/>}
    <figcaption className="money-meta">Enter the product and total price from this image. The image stays on this device.</figcaption>
  </figure>;
}
