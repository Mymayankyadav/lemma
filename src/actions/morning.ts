/** These words belong to one page. A task containing the same words elsewhere
 * must continue through the usual local reader. */
export function morningView(page: string) {
  const [path,query] = page.split('?');
  if (path !== '/') return null;
  const view = new URLSearchParams(query).get('view');
  return view === 'morning' || view === 'aim' ? view : null;
}

export function readBriefLength(line: string, page: string): boolean | null {
  if (morningView(page) !== 'morning') return null;
  const words = line.trim().toLowerCase().replace(/\s+/g,' ').replace(/[.!]$/,'')
    .replace(/^please,? /,'').replace(/,? please$/,'');
  if (['shorter tomorrow','three lines','3 lines','teen lines','kal chhota'].includes(words)) return true;
  if (['longer again','phir lamba','phir se lamba'].includes(words)) return false;
  return null;
}

export function readAim(line: string, page: string) {
  if (morningView(page) !== 'aim') return null;
  const text = line.trim();
  return text ? {text, valid: Array.from(text).length <= 200} : null;
}
