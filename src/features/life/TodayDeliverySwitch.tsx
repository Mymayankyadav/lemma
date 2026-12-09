import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {authGeneration, authOwner} from '../../data/authBoundary';
import type {LifeRowRef} from '../../data/life/rowActions';
import {readTodayDeliveryPin, setTodayDeliveryPin} from '../../data/life/todayDelivery';
import {getDemoProfile, getMode} from '../../data/mode';
import {Switch} from '../../ui/v8';

export function TodayDeliverySwitch({row, offline}: {row: LifeRowRef; offline: boolean}) {
  const demo = getMode() === 'demo';
  const client = useQueryClient();
  const account = demo ? getDemoProfile() : [authOwner(), authGeneration()];
  const queryKey = ['life-today-delivery-pin', demo, account, row.kind, row.id];
  const selection = useQuery({queryKey, queryFn: () => readTodayDeliveryPin(demo, row)});
  const save = useMutation({
    mutationFn: (enabled: boolean) => setTodayDeliveryPin(demo, row, enabled),
    onSuccess: enabled => {
      client.setQueryData(queryKey, enabled);
      void client.invalidateQueries({queryKey: ['home']});
    },
    onError: () => {
      void client.invalidateQueries({queryKey});
      void client.invalidateQueries({queryKey: ['home']});
    },
  });

  if (selection.data === null) return null;
  return <>
    <Switch label="Add to Today until delivered" checked={selection.data === true}
      disabled={offline || selection.data === undefined || save.isPending} onChange={enabled => save.mutate(enabled)}/>
    {(selection.isError || save.isError) && <p role="alert">{(save.error ?? selection.error)?.message}</p>}
  </>;
}
