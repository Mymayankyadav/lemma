import {useSyncExternalStore} from 'react';
import {useQuery} from '@tanstack/react-query';
import {authGeneration, authOwner, onAccountChange} from '../../../data/authBoundary';
import {integrationQueryKey, readIntegrations} from '../../../data/life/integrations';
import {getMode} from '../../../data/mode';

export function useIntegrationSession() {
  const generation = useSyncExternalStore(onAccountChange, authGeneration, authGeneration);
  const owner = authOwner(), mode = getMode(), demo = mode === 'demo';
  return {demo, generation, owner, isCurrent: () => generation === authGeneration() && owner === authOwner() && mode === getMode()};
}

export function useOwnerIntegrations(enabled = true) {
  const {demo, generation, owner, isCurrent} = useIntegrationSession();
  return useQuery({queryKey: [...integrationQueryKey(demo), generation, owner], enabled: enabled && (demo || !!owner),
    queryFn: async () => {
      if (!isCurrent()) throw new Error('Account changed');
      const rows = await readIntegrations(demo);
      if (!isCurrent()) throw new Error('Account changed');
      return rows;
    },
  });
}
