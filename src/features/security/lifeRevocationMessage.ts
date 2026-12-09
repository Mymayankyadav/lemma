import type {LifeRevocationSession} from './lifeRevocationSession';

export type LifeRevocationRequest = LifeRevocationSession & {
  kind: 'revoke-life-connection';
  clientId: string;
  signature: string;
  accessToken: string;
};

export type LifeRevocationResult = 'revoked' | 'changed' | 'failed';

export const lifeRevocationRequestTimeout = 20_000;
