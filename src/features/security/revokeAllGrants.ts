import {currentSecurityOwner} from './queries';

export const revokeAllGrantsLabel = 'Revoke all Life, Tutor and Money grants';

export async function revokeAllMoneyGrants(generation: number): Promise<void> {
  const [{getMoneyApi, makeMoneyCommand}, {commandApplied}] = await Promise.all([
    import('../../data/money'), import('../money/actions'),
  ]);
  currentSecurityOwner(generation);
  const api = getMoneyApi();
  if (api.mode !== 'live') throw new Error('Sign in to manage Money chat grants.');
  const command = makeMoneyCommand('money_grants', 'revoke_all', {});
  const receipt = await api.command(command);
  currentSecurityOwner(generation);
  if (receipt?.operationId !== command.operationId || !commandApplied(receipt)) {
    throw new Error('Could not confirm revocation of Money chat grants.');
  }
}
