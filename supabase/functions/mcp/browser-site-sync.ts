import {verifySiteGrant} from './browser-site-grant.ts';
import {isObject,type JsonObject} from './life-schema.ts';

/** A fresh signed full snapshot also transports grants approved locally before any MCP request. */
export async function verifySiteSnapshot(owner: string, authority: JsonObject, snapshot: JsonObject, completedAt: string) {
  const pin = authority.siteInventory;
  if (!isObject(authority.command) || !isObject(pin) || typeof pin.rulesKeyId !== 'string' ||
      !/^[0-9a-f]{64}$/.test(pin.rulesKeyId) || snapshot.defaults_revision !== pin.defaultsRevision ||
      !Array.isArray(snapshot.installed) || !Array.isArray(snapshot.grants)) return null;
  const grants: JsonObject[] = [];
  for (const grant of snapshot.grants) {
    if (!isObject(grant)) return null;
    const verified = await verifySiteGrant(owner,authority.command,grant,completedAt,authority.siteGrant,'snapshot');
    if (!verified || verified.rulesKeyId !== pin.rulesKeyId) return null;
    grants.push({...grant,_site_grant_authority:verified});
  }
  return {...snapshot,grants,_site_inventory_authority:pin};
}
