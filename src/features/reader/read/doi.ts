const doi = String.raw`(?:https?://(?:dx\.)?doi\.org/|doi:\s*)?(10\.\d{4,9}/[-._;()/:a-z0-9]+)`;
const wholeDoi = new RegExp(`^${doi}$`, 'i');
const inlineDoi = new RegExp(String.raw`(?<![\p{L}\p{N}/])${doi}`, 'giu');

export function doiUrl(text: string): string | undefined {
  const id = wholeDoi.exec(text.trim())?.[1];
  if (id) return 'https://doi.org/' + id.split('/').map(encodeURIComponent).join('/');
}

/** Leave prose punctuation outside the link, including a closing parenthesis around the DOI. */
export function doiLinks(text: string) {
  const links: {index: number; label: string; url: string}[] = [];
  for (const match of text.matchAll(inlineDoi)) {
    let label = match[0].replace(/[.;:]+$/u, '');
    const opens = label.match(/\(/gu)?.length ?? 0;
    const closes = label.match(/\)/gu)?.length ?? 0;
    const tail = label.match(/\)+$/u)?.[0].length ?? 0;
    const extra = Math.min(tail, Math.max(0, closes - opens));
    if (extra) label = label.slice(0, -extra);
    const url = doiUrl(label);
    if (url) links.push({index: match.index, label, url});
  }
  return links;
}
