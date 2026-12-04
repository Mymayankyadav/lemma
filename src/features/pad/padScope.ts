export const PAD_DB_PREFIX = 'lemma-pad-drafts:';
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export const isPadUuid = (id: unknown): id is string => typeof id === 'string' && id.length === 36 && UUID.test(id);

/** The host supplies this only after verifying the active owner and the authorized CheckpointDetail.view.id. */
export interface AuthorizedPadScope {
  readonly ownerId: string;
  readonly checkpointId: string;
  readonly generation: number;
}
