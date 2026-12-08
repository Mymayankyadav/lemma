import {researchEnabled, researchHref} from '../../research/links';

/** OS-L44's command provider can add this row and navigate to its to/state on selection. */
export function researchCommand(query: string) {
  if (!researchEnabled()) return null;
  const match = /^\/research(?:\s+(.*))?$/is.exec(query.trim());
  if (!match) return null;
  const question = (match[1] ?? '').trim().slice(0, 1000);
  return {
    id: 'research',
    title: question ? `Research “${question}” with Claude` : 'New research with Claude',
    to: researchHref({setup: true}),
    state: {question},
  } as const;
}
