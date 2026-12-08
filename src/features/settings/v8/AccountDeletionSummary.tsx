import {useQuery} from '@tanstack/react-query';
import {authGeneration, authOwner} from '../../../data/authBoundary';
import {getApi} from '../../../data';
import {liveClient} from '../../../data/live/client';
import {owner} from '../../../data/live/helpers';
import {getDemoProfile} from '../../../data/mode';
import {Skeleton} from '../../../ui/v8';
import {readTutorGrantCounts} from '../../security/tutorGrants';

const accountAreas = [
  {label: 'Study paths', table: 'projects'},
  {label: 'Cards', table: 'cards'},
  {label: 'Recorded reviews', table: 'reviews'},
  {label: 'Source records', table: 'sources'},
  {label: 'Money entries', table: 'money_entries'},
  {label: 'Life Mail messages', table: 'life_mail_messages'},
  {label: 'Saved sites', table: 'life_sites'},
  {label: 'Life chat grants', table: 'life_grants'},
  {label: 'Site access grants', table: 'life_site_grants'},
] as const;

type DataCount = {label: string; count: number | null; atLeast?: boolean};

async function moneyChatGrantCount(db: ReturnType<typeof liveClient>, signal: AbortSignal): Promise<DataCount> {
  const label = 'Money chat grants';
  const {data, error} = await db.rpc('money_snapshot').abortSignal(signal);
  if (error || !Array.isArray(data?.connections)) return {label, count: null};
  // The owner snapshot includes the newest 50 connection records.
  return {label, count: data.connections.length, atLeast: data.connections.length >= 50};
}

async function tutorGrantCount(generation: number, signal: AbortSignal): Promise<DataCount> {
  const label = 'Tutor grants';
  try {
    const {checkpointRecords, examRecords} = await readTutorGrantCounts(generation, signal);
    return {label, count: checkpointRecords + examRecords};
  } catch {return {label, count: null};}
}

async function countLiveAccountData(generation: number, signal: AbortSignal) {
  const db = liveClient();
  const userId = await owner(db);
  if (generation !== authGeneration() || userId !== authOwner()) throw new Error('Account changed');
  const counts = await Promise.all([
    ...accountAreas.map(async ({label, table}) => {
      const result = await db.from(table).select('*', {head: true, count: 'exact'}).eq('user_id', userId).abortSignal(signal);
      return {label, count: result.error ? null : result.count};
    }),
    moneyChatGrantCount(db, signal),
    tutorGrantCount(generation, signal),
  ]);
  if (generation !== authGeneration() || userId !== authOwner()) throw new Error('Account changed');
  return counts;
}

async function countDemoData() {
  const api = getApi();
  const [projects, archived] = await Promise.all([api.listProjects(), api.listArchivedProjects()]);
  const paths = Array.from(new Map([...projects, ...archived].map(path => [path.id, path])).values());
  return [
    {label: 'Study paths', count: paths.length},
    {label: 'Cards in these paths', count: paths.reduce((sum, path) => sum + path.cardsCount, 0)},
    {label: 'Source records', count: paths.reduce((sum, path) => sum + path.sourcesCount, 0)},
  ];
}

export function AccountDeletionSummary({demo, generation}: {demo: boolean; generation: number}) {
  const counts = useQuery<DataCount[]>({
    queryKey: ['account-deletion-counts', demo ? getDemoProfile() : generation],
    queryFn: demo ? countDemoData : ({signal}) => countLiveAccountData(generation, signal),
    retry: false,
  });
  if (counts.isPending) return <Skeleton rows={3} label="Counting account data"/>;
  if (counts.isError) return <p role="status">Data counts are unavailable. Deletion still removes the entire account.</p>;
  return <dl className="v8-settings-counts" aria-label="Data that will be deleted">
    {counts.data.map(({label, count, atLeast}) => <div key={label}><dt>{label}</dt>
      <dd>{count === null ? 'Unavailable' : `${atLeast ? 'At least ' : ''}${count.toLocaleString()}`}</dd></div>)}
  </dl>;
}
