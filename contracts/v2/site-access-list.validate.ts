/** Semantic wire constraints that JSON Schema cannot express by an array item's property. */
const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function unique(items: unknown[], key: string) {
  const values = new Set<string>();
  return items.every(item => {
    if (!object(item) || typeof item[key] !== 'string' || values.has(item[key])) return false;
    values.add(item[key]);
    return true;
  });
}

export function siteAccessListSemantics(value: unknown): boolean {
  return object(value) && Array.isArray(value.sites) && unique(value.sites, 'origin') &&
    value.sites.every(site => object(site) && (site.source !== 'installed' || site.grant_id === null));
}

export function siteAccessSnapshotSemantics(value: unknown): boolean {
  return object(value) && Array.isArray(value.installed) && Array.isArray(value.grants) &&
    unique(value.installed, 'origin') && unique(value.grants, 'grant_id');
}
