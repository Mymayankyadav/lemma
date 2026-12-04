export type MoneySharePurpose = 'study' | 'bank' | 'investment' | 'receipt' | 'unknown';

/** A local routing hint only; the import still validates every financial fact. */
export function inferMoneySharePurpose(name: string, mime: string, firstPage = ''): MoneySharePurpose {
  if (/^image\/(jpeg|png|webp)$/.test(mime) || /\.(jpe?g|png|webp)$/i.test(name)) return 'receipt';
  const text = firstPage.slice(0, 50_000).normalize('NFKC');
  if (/\b(?:consolidated account statement|mutual fund|folio number|folio no|EPF passbook|depository statement|CAMS|KFintech|NSDL|CDSL)\b/i.test(text)) return 'investment';
  if (/\b(?:account statement|credit card statement|statement of account|opening balance|closing balance|transaction date)\b/i.test(text)) return 'bank';
  if (/\b(?:theorem|chapter|bibliography|abstract|exercises|references)\b/i.test(text)) return 'study';
  if (/\.(csv|tsv)$/i.test(name) || /^(text\/(csv|tab-separated-values)|application\/csv)$/.test(mime)) return 'bank';
  return 'unknown';
}
