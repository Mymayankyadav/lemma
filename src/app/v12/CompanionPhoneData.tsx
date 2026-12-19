import {useEffect, useRef, useState} from 'react';
import {useLocation} from 'react-router';
import {openPhoneData, phoneDataEntryAvailable} from '../../platform/phoneData';
import {toast} from '../../ui/Toast';

/** The native Phone data entry from More now lives under Life's Companion detail. */
export function CompanionPhoneData() {
  const {key} = useLocation();
  const [available, setAvailable] = useState(false);
  const visit = useRef<object | null>(null), opening = useRef(false);
  useEffect(() => {
    const current = {};
    visit.current = current;
    setAvailable(false);
    void phoneDataEntryAvailable().then(value => {
      if (visit.current === current) setAvailable(value);
    });
    return () => { if (visit.current === current) visit.current = null; };
  }, [key]);
  if (!available) return null;
  function open() {
    const current = visit.current;
    if (!current || opening.current) return;
    opening.current = true;
    void openPhoneData().then(result => {
      if (visit.current === current && result === 'failed') toast('Could not open Phone data. Try again.', {tone: 'danger'});
    }).finally(() => { opening.current = false; });
  }
  return <button type="button" className="v12-row" aria-label="Phone data" onClick={open}>
    <span className="v12-row-copy"><span className="v12-row-title">Phone data</span>
      <span className="v12-row-sub">Health Connect, screen time and mail on this phone</span></span>
  </button>;
}
