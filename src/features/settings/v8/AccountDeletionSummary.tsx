import {useQuery} from '@tanstack/react-query';
import {authGeneration, authOwner} from '../../../data/authBoundary';
import {getApi} from '../../../data';
import {liveClient} from '../../../data/live/client';
import {owner} from '../../../data/live/helpers';
import {getDemoProfile} from '../../../data/mode';
import {Skeleton} from '../../../ui/v8';

const accountAreas = [
  {label: 'Study paths', tables: ['projects']},
  {label: 'Cards', tables: ['cards']},
  {label: 'Recorded reviews', tables: ['reviews']},
  {label: 'Source records', tables: ['sources']},
  {label: 'Money entries', tables: ['money_entries']},
  {label: 'Life Mail messages', tables: ['life_mail_messages']},
  {label: 'Saved sites', tables: ['life_sites']},
  {label: 'Access grants', tables: ['life_grants', 'money_grants', 'tutor_grants', 'life_site_grants']},
] as const;

async function countLiveAccountData(generation: number) {
  const db = liveClient();
  const userId = await owner(db);
  if (generation !== authGeneration() || userId !== authOwner()) throw new Error('Account changed');
  const counts = await Promise.all(accountAreas.map(async ({label, tables}) => {
    const counts = await Promise.all(tables.map(async table => {
      const result = await db.from(table).select('*', {head: true, count: 'exact'}).eq('user_id', userId);
      return result.error ? null : result.count;
    }));
    return {label, count: counts.every(count => typeof count === 'number') ? counts.reduce((sum, count) => sum + count, 0) : null};
  }));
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
  const counts = useQuery<Array<{label: string; count: number | null}>>({
    queryKey: ['account-deletion-counts', demo ? getDemoProfile() : generation],
    queryFn: demo ? countDemoData : () => countLiveAccountData(generation),
    retry: false,
  });
  if (counts.isPending) return <Skeleton rows={3} label="Counting account data"/>;
  if (counts.isError) return <p role="status">Data counts are unavailable. Deletion still removes the entire account.</p>;
  return <dl className="v8-settings-counts" aria-label="Data that will be deleted">
    {counts.data.map(({label, count}) => <div key={label}><dt>{label}</dt><dd>{count?.toLocaleString() ?? 'Unavailable'}</dd></div>)}
  </dl>;
}
