import {Buffer} from 'node:buffer';

// Auth adapters in these tests decide which synthetic bearers are verified.
export function edgeUserToken(owner: string, claims: Record<string, unknown> = {}): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({alg:'HS256',typ:'JWT'})}.${encode({sub:owner,role:'authenticated',...claims})}.fixture`;
}
