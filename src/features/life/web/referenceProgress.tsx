import {useMutation, useQueryClient} from '@tanstack/react-query';
import {BookOpenCheck, Check, Circle} from 'lucide-react';
import {useSnackbar} from '../../../ui/v8';
import {LifeStatus} from '../LifeStates';
import {setCollectionReferenceStatus, type CollectionRow, type ReferenceStatus} from './collections';

export function useReferenceProgress(demo: boolean, offline: boolean) {
  const cache = useQueryClient();
  const snackbar = useSnackbar();
  const progress = useMutation({
    networkMode: demo ? 'always' : 'online',
    mutationFn: ({collection, reference, status, value}: {
      collection: string; reference: string; status: ReferenceStatus; value: boolean;
    }) => setCollectionReferenceStatus(demo, collection, reference, status, value),
    onError: () => {snackbar.show({message: 'Reference status could not be saved.'});},
    onSettled: () => cache.invalidateQueries({queryKey: ['life-collections', demo]}),
  });

  function change(collection: string, row: CollectionRow, status: ReferenceStatus, value: boolean) {
    if (offline || !row.reference_id || Boolean(status === 'read' ? row.read_at : row.prepared_at) === value) return;
    progress.mutate({collection, reference: row.reference_id, status, value});
  }

  return {change, isPending: progress.isPending};
}

export function ReferenceStatuses({row}: {row: CollectionRow}) {
  return <span className="life-collection-statuses">
    {row.prepared_at && <LifeStatus icon={BookOpenCheck} tone="positive">Prepared</LifeStatus>}
    {row.read_at ? <LifeStatus icon={Check}>Read</LifeStatus> : <LifeStatus icon={Circle} tone="attention">Unread</LifeStatus>}
  </span>;
}
