import {useState} from 'react';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import {formatDateTime} from '../../lib/format';
import {Banner, Skeleton} from '../../ui/v8';
import {ConsentDetails} from '../oauth-consent/ConsentDetails';
import {archivedExamRevokeReason, revokeScopedTutorGrantIfUnchanged, scopedTutorGrantsQuery, scopedTutorGrantSettingId,
  type ScopedTutorGrant} from './tutorGrants';
import type {DeferredRevocations} from './useDeferredRevocations';

const grantName = (grant: ScopedTutorGrant) => grant.kind === 'exam' ? 'Exam tutor grant' : 'Checkpoint tutor grant';
const revokeError = 'Could not confirm revocation. Check the grant’s current status and try again.';

export function TutorGrants({generation, demo, revocations}: {generation: number; demo: boolean; revocations: DeferredRevocations}) {
  const cache = useQueryClient();
  const [failures, setFailures] = useState<string[]>([]);
  const options = scopedTutorGrantsQuery(generation, demo), {queryKey} = options;
  const grants = useQuery(options);

  function schedule(grant: ScopedTutorGrant) {
    if (demo || !revocations.ready || grant.archivedExamPath) return;
    const {kind, id, turnId, version, targetId, pathSlug, expiresAt} = grant;
    const key = scopedTutorGrantSettingId(grant);
    setFailures(current => current.filter(failure => failure !== key));
    revocations.schedule({
      key,
      operation: {kind: 'tutor-grant', grant: {kind, id, turnId, version, targetId, pathSlug, expiresAt}},
      commit: () => revokeScopedTutorGrantIfUnchanged(generation, grant),
      revokedMessage: 'Tutor grant revoked',
      changedMessage: 'Tutor grant changed. Review the current grant before revoking.',
      errorMessage: revokeError,
      settled(outcome) {
        if (outcome === 'revoked') {
          void cache.cancelQueries({queryKey}, {revert: false});
          cache.setQueryData<ScopedTutorGrant[]>(queryKey, rows => rows?.filter(row => scopedTutorGrantSettingId(row) !== key));
        }
        if (outcome === 'failed') setFailures(current => [...current, key]);
        void cache.invalidateQueries({queryKey});
      },
    });
  }

  return <section className="v8-security-panel" aria-labelledby="security-tutor-grants" data-setting-id="tutor-grants">
    <h2 id="security-tutor-grants">Scoped tutor grants</h2>
    {grants.isPending && <Skeleton label="Loading tutor grants…" rows={2}/>}
    {grants.isError && <Banner kind="error" title="Could not load tutor grants" onRetry={() => void grants.refetch()}/>}
    {grants.data?.length === 0 && <p>No unexpired checkpoint or exam tutor grants.</p>}
    {grants.data?.map(grant => {
      const key = scopedTutorGrantSettingId(grant);
      const pending = revocations.status(key);
      return <article className="v8-security-card" key={key} data-setting-id={key}>
        <div className="v8-security-row">
          <div><h3><bdi>{grant.title}</bdi></h3><p>{grantName(grant)} · <bdi>{grant.pathTitle}</bdi></p></div>
          <div className="v8-security-row">
            <button type="button" className="v8-control v8-action-button v8-security-danger"
              disabled={demo || !revocations.ready || !!pending || grant.archivedExamPath}
              aria-label={`${pending ? 'Revoking' : 'Revoke'} tutor grant for ${grant.title}`}
              onClick={() => schedule(grant)}>{pending ? 'Revoking…' : 'Revoke'}</button>
            {pending === 'waiting' && <button type="button" className="v8-control v8-action-button"
              aria-label={`Undo revoke tutor grant for ${grant.title}`} onClick={() => revocations.undo(key)}>Undo</button>}
          </div>
        </div>
        <ConsentDetails
          canRead={grant.kind === 'exam' ? 'The granted exam question and the study context shared with that question.' :
            'The granted checkpoint question and the study context shared with that question.'}
          canPropose="Send a tutor reply and supported study suggestions for that question."
          cannot="Use the grant to run the general workspace tools or approve study changes."
          expires={<time dateTime={grant.expiresAt}>{formatDateTime(grant.expiresAt)}</time>}
          revoke={grant.archivedExamPath ? archivedExamRevokeReason : 'Revoke ends this grant. Start a new tutor handoff to share access again.'}
        />
        {failures.includes(key) && <p role="alert">{revokeError}</p>}
      </article>;
    })}
  </section>;
}
