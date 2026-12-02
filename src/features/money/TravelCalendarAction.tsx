import { useRef, useState } from 'react';
import { CalendarClock } from 'lucide-react';
import { useSettings } from '../../data/hooks';
import { authGeneration } from '../../data/authBoundary';
import type { MoneySnapshot, ProofCard } from '../../data/money/contract';
import { addTravelCalendarBlock, travelCalendarSlot, useTravelCalendarLink, type TravelCalendarLink } from '../../data/money/travelCalendar';
import { getStudyApi } from '../../data/study';
import { useCalendarIdentity, useCalendarRangeCache } from '../../data/study/calendarRange';
import { Button } from '../../ui/v7/components';
import { useOnline } from '../../ui/v7/savedCopy';
import { useToast } from '../../ui/Toast';
import { localWallParts } from '../time-log/local-time';
import { MoneyError, MoneyLink } from './components';
import { moneyDate } from './format';

export function TravelCalendarAction({ proof, snapshot }: { proof: ProofCard; snapshot: MoneySnapshot }) {
  const online = useOnline(), toast = useToast();
  const settings = useSettings();
  const range = useCalendarRangeCache(useCalendarIdentity());
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [created, setCreated] = useState<TravelCalendarLink | null>(null);
  const saving = useRef(false);
  const read = useTravelCalendarLink({ decisionId: proof.id });
  const link = created ?? read.data;
  const zone = snapshot.settings.timeZone;
  const slot = travelCalendarSlot(proof, zone);
  const current = slot && Date.parse(slot.startsAt) > Date.now() && Date.parse(proof.expiresAt) > Date.now() && proof.watermark === snapshot.watermark;
  if (!current && !link) return null;

  async function save() {
    if (!current || saving.current || !online) return;
    const generation = authGeneration();
    saving.current = true; setBusy(true); setError('');
    try {
      const block = await addTravelCalendarBlock(proof, zone);
      if (generation !== authGeneration()) return;
      setCreated(block);
      await range.refresh();
      if (generation !== authGeneration()) return;
      toast('Leave block added', { tone: 'success', action: { label: 'Undo', onClick: async () => {
        if (generation !== authGeneration()) return;
        try {
          await getStudyApi().deleteCalendarBlock(block.blockId, block.version);
          if (generation === authGeneration()) { setCreated(null); await Promise.all([range.refresh(), read.refetch()]); }
        } catch { if (generation === authGeneration()) toast('Calendar could not remove the block.', { tone: 'danger' }); }
      } } });
    } catch { if (generation === authGeneration()) setError('The proof expired or Calendar already has a block at that time. Check the trip details and try again.'); }
    finally { saving.current = false; setBusy(false); }
  }

  if (link) {
    const calendarDay = localWallParts(link.startsAt, settings.data?.timeZone ?? zone).day;
    const url = `/calendar?${new URLSearchParams({ view: 'day', date: calendarDay, edit: link.blockId })}`;
    return <MoneyLink to={url}><CalendarClock aria-hidden="true"/>Open Leave block in Calendar</MoneyLink>;
  }
  const at = slot ? localWallParts(slot.startsAt, zone) : null;
  return <div className="money-stack">
    {at && <p className="money-meta">Leave {moneyDate(at.day)} at {at.clock}</p>}
    <Button variant="primary" disabled={!online} loading={busy} onClick={() => { void save(); }}><CalendarClock aria-hidden="true"/>Add Leave block</Button>
    {error && <MoneyError>{error}</MoneyError>}
  </div>;
}
