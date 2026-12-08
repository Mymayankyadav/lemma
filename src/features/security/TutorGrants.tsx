import {useState} from 'react';
import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {authGeneration} from '../../data/authBoundary';
import {formatDateTime} from '../../lib/format';
import {Banner, Sheet, Skeleton, useSnackbar} from '../../ui/v8';
import {ConsentDetails} from '../oauth-consent/ConsentDetails';
import {archivedExamRevokeReason, revokeScopedTutorGrant, scopedTutorGrantsQuery, scopedTutorGrantSettingId, type ScopedTutorGrant} from './tutorGrants';

const grantName = (grant: ScopedTutorGrant) => grant.kind === 'exam' ? 'Exam tutor grant' : 'Checkpoint tutor grant';

export function TutorGrants({generation, demo}: {generation: number; demo: boolean}) {
  const cache = useQueryClient();
  const {show} = useSnackbar();
  const [target, setTarget] = useState<ScopedTutorGrant | null>(null);
  const options = scopedTutorGrantsQuery(generation, demo), {queryKey} = options;
  const grants = useQuery(options);
  const revoke = useMutation({
    networkMode: 'always',
    mutationFn: (grant: ScopedTutorGrant) => revokeScopedTutorGrant(generation, grant),
    async onSuccess(_, grant) {
      if (generation !== authGeneration()) return;
      await cache.cancelQueries({queryKey});
      if (generation !== authGeneration()) return;
      cache.setQueryData<ScopedTutorGrant[]>(queryKey, previous => previous?.filter(row => row.id !== grant.id || row.kind !== grant.kind));
      setTarget(null);
      show({message: 'Tutor grant revoked'});
      void cache.invalidateQueries({queryKey});
    },
    onError: () => {if (generation === authGeneration()) void cache.invalidateQueries({queryKey});},
  });

  function open(grant: ScopedTutorGrant | null) {
    if (revoke.isPending) return;
    revoke.reset();
    setTarget(grant);
  }

  // Use the latest owner read when a claim or reply has advanced the turn
  // while the confirmation is open.
  const current = target && grants.data?.find(grant => grant.id === target.id && grant.kind === target.kind);
  const revocable = current?.archivedExamPath ? undefined : current;
  return <section className="v8-security-panel" aria-labelledby="security-tutor-grants" data-setting-id="tutor-grants">
    <h2 id="security-tutor-grants">Scoped tutor grants</h2>
    {grants.isPending && <Skeleton label="Loading tutor grants…" rows={2}/>}
    {grants.isError && <Banner kind="error" title="Could not load tutor grants" onRetry={() => void grants.refetch()}/>}
    {grants.data?.length === 0 && <p>No unexpired checkpoint or exam tutor grants.</p>}
    {grants.data?.map(grant => <article className="v8-security-card" key={`${grant.kind}:${grant.id}`} data-setting-id={scopedTutorGrantSettingId(grant)}>
      <div className="v8-security-row">
        <div><h3><bdi>{grant.title}</bdi></h3><p>{grantName(grant)} · <bdi>{grant.pathTitle}</bdi></p></div>
        <button type="button" className="v8-control v8-action-button v8-security-danger" disabled={revoke.isPending || grant.archivedExamPath}
          aria-label={`Revoke tutor grant for ${grant.title}`} onClick={() => open(grant)}>Revoke</button>
      </div>
      <ConsentDetails
        canRead={grant.kind === 'exam' ? 'The granted exam question and the study context shared with that question.' :
          'The granted checkpoint question and the study context shared with that question.'}
        canPropose="Send a tutor reply and supported study suggestions for that question."
        cannot="Use the grant to run the general workspace tools or approve study changes."
        expires={<time dateTime={grant.expiresAt}>{formatDateTime(grant.expiresAt)}</time>}
        revoke={grant.archivedExamPath ? archivedExamRevokeReason : 'Revoke ends this grant. Start a new tutor handoff to share access again.'}
      />
    </article>)}
    {target && <Sheet open title="Revoke tutor grant?" onClose={() => open(null)}
      primary={{label: revoke.isPending ? 'Revoking…' : 'Revoke tutor grant', disabled: revoke.isPending || !revocable,
        onClick: () => {if (revocable) revoke.mutate(revocable);}}}>
      <p>End this tutor’s access to the handoff for <strong><bdi>{target.title}</bdi></strong>.</p>
      {revoke.isError && <p role="alert">Could not confirm revocation. Check the grant’s current status and try again.</p>}
      {current?.archivedExamPath && <p role="status">{archivedExamRevokeReason}</p>}
      {!current && !grants.isFetching && <p role="status">This grant is no longer listed.</p>}
    </Sheet>}
  </section>;
}
