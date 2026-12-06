import {useEffect, useSyncExternalStore} from 'react';
import {useQueryClient} from '@tanstack/react-query';
import {useNavigate} from 'react-router';
import {getApi} from '../../../data';
import {authGeneration, authOwner, onAccountChange} from '../../../data/authBoundary';
import {getDeviceCommandApi} from '../../../data/device-commands';
import {getStudyApi} from '../../../data/study';
import {announceFocusChange} from '../../../app/v7/focus';
import {useOnline} from '../../../ui/v7/savedCopy';
import {isNative} from '../../../platform/native';
import {deviceKey, startDeviceCommandRunner} from '../../../platform/deviceCommands';
import {lifeWorkspaceBoot} from './lifeWorkspaceBoot';

/** The existing runner retains its claims, receipts, subscriptions and polling;
 * only the initial register/recover reads share Today's snapshot request. */
export function useLifeWorkspaceDeviceCommands(): void {
  const navigate = useNavigate(), online = useOnline(), client = useQueryClient();
  const generation = useSyncExternalStore(onAccountChange, authGeneration, authGeneration), owner = authOwner();
  useEffect(() => {
    if (!online) return;
    const api = getDeviceCommandApi();
    if (api.mode === 'demo' || !owner) return;
    const lemma = getApi(), boot = lifeWorkspaceBoot(client), native = isNative();
    return startDeviceCommandRunner(boot?.devices(api) ?? api, {
      navigate: to => navigate(to), study: getStudyApi(), changed: announceFocusChange,
      locate: {
        path: async id => {
          const hit = (await lemma.listProjects()).find(project => project.id === id);
          return hit ? '/p/' + hit.slug : null;
        },
        checkpoint: async id => {
          for (const project of await lemma.listProjects()) {
            const detail = await lemma.getProject(project.slug);
            const hit = detail.checkpoints.find(checkpoint => checkpoint.id === id);
            if (hit) return '/p/' + project.slug + '/cp/' + hit.code;
          }
          return null;
        },
      },
    }, boot?.info ?? {key: deviceKey(), label: native ? 'Android app' : 'Web browser', platform: native ? 'android' : 'web'});
  }, [client, navigate, online, owner, generation]);
}
