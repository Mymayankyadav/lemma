import {useLayoutEffect, useState} from 'react';
import {lineOn} from '../../ui/line/flag';
import {recentSession} from '../../ui/v7/recentScope';
import {morningPrompt} from './barText';
import type {Connection} from './useCall';

type Page = {pathname: string; search: string; subject?: string; web?: boolean};
type Submitted = {owner: string; call: string; draft: string; words: string};

/** Preserve the visible draft when the pending server line includes its context.
 * Joining, holding, copying, research and pages other than Morning never read it. */
export function useMorningLine(source: Connection, page: Page) {
  const query = new URLSearchParams(page.search);
  const active = !!source.joined && !!source.call.id && !page.subject && !page.web &&
    page.pathname === '/' && query.get('view') === 'morning' && !query.has('section') && lineOn();
  const owner = active ? recentSession() : undefined;
  const [submitted, remember] = useState<Submitted>();
  const {call} = source, line = call.line;
  const matching = submitted && owner === submitted.owner && call.id === submitted.call;
  const pending = matching && line?.place === 'today' && !line.taken && line.words === submitted.words;

  useLayoutEffect(() => {
    if (submitted && (!matching || (!source.changing && !pending))) remember(undefined);
  }, [submitted, matching, source.changing, pending]);

  if (!owner || !call.id) return {line: source, morningBubble: false};
  const id = call.id;
  const view: Connection = {
    ...source,
    call: pending ? {...call, line: {...line, words: submitted.draft}} : call,
    send(draft) {
      if (source.disconnected) return source.send(draft);
      if (source.changing || !draft.trim() ||
          (pending && submitted.draft === draft) || owner !== recentSession()) return;
      const prefix = morningPrompt(owner);
      if (!prefix) return source.send(draft);
      const words = prefix + '\n\n' + draft;
      remember({owner, call:id, draft, words});
      return source.send(words);
    },
  };
  return {line: view, morningBubble: true};
}
