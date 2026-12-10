import { useMemo, useRef, useState, type RefObject } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  askClaudeLink, canHighlightPassage, groupTurns, newAsk, passageKey, POLL_MS, QUESTION_LIMIT,
  type AskCommand, type AskIntent, type Passage, type PassageTurn,
} from './model';
import { restorePassageText } from './anchors';
import { askTurn, readerIdentity, readThread } from './readerApi';
import {useFloatingPoll, useFloatingWindow} from '../../popout/floatingWindow';

type Pending = { command: AskCommand; intent: AskIntent; key: string };

export function usePassageAsk(owner: string, book: string, title: string, section: string, shown: boolean, attached: boolean,
  root?: RefObject<HTMLElement | null>, pdf?: {loadUrl: () => Promise<string | null>; version?: number}) {
  const client = useQueryClient();
  const key = ['reader-thread', owner, book, section];
  const popup = useFloatingWindow('Reader Ask');
  const query = useQuery({
    queryKey: key, enabled: shown,
    queryFn: ({ signal }) => readThread(owner, book, section, signal),
    refetchInterval: shown && !popup ? POLL_MS : false,
  });
  useFloatingPoll(popup, shown && POLL_MS, query.refetch);
  const threads = useMemo(() => groupTurns(query.data ?? []), [query.data]);
  const [pinned, setPinned] = useState<Passage | null>(null);
  const legacyPdf = pinned?.layer === 'original' && pinned.anchor.page && !pinned.text && !canHighlightPassage(pinned)
    ? pinned : null;
  const restored = useQuery({
    queryKey: ['reader-saved-pdf-passage', owner, book, pdf?.version, legacyPdf && passageKey(legacyPdf)],
    enabled: shown && !!pdf && !!legacyPdf,
    queryFn: async ({signal}) => {
      if (!pdf || !legacyPdf) return null;
      const identity = readerIdentity(owner);
      identity.verify();
      const mounted = root?.current && restorePassageText(root.current, legacyPdf);
      if (mounted) return mounted;
      const {readPdfPassage} = await import('../read/PdfOriginal');
      const text = await readPdfPassage(pdf.loadUrl, legacyPdf, signal);
      identity.verify();
      return text;
    },
    retry: false, staleTime: Infinity,
  });
  const selectedPassage = pinned && restored.data ? {...pinned, text: restored.data} : pinned;
  const [fallback, setFallback] = useState<{ key: string; href: string } | null>(null);
  const [error, setError] = useState<{ key: string; message: string } | null>(null);
  const [sending, setSending] = useState(false);
  const inFlight = useRef(false);
  const last = useRef<Pending | null>(null);

  async function send(passage: Passage, input: string, intent: AskIntent = 'question', sourceWindow?: Window | null) {
    const question = input.trim();
    if (inFlight.current || !question || Array.from(question).length > QUESTION_LIMIT) return false;
    const anchorKey = passageKey(passage);
    setError(null);
    if (!passage.text && !canHighlightPassage(passage)) {
      const text = root?.current && restorePassageText(root.current, passage);
      if (text) passage = {...passage, text};
      else if (!attached) {
        setError({key: anchorKey, message: 'Open the original selection in its reading layer to send the full passage.'});
        return false;
      }
    }
    if (!attached) {
      const href = askClaudeLink(title, passage, question);
      setFallback({ key: anchorKey, href });
      (sourceWindow ?? window).open(href, '_blank', 'noopener,noreferrer');
      return true;
    }
    setFallback(null);
    const retryKey = JSON.stringify([anchorKey, question, intent]);
    const command = last.current?.key === retryKey ? last.current.command : newAsk(book, passage, question);
    inFlight.current = true;
    setSending(true);
    last.current = { command, key: retryKey, intent };
    try {
      const version = await askTurn(owner, command, intent);
      const id = command.operationId;
      const optimistic: PassageTurn = {
        id, source_id: book, version, ...command.patch,
        state: 'waiting', answer: null, answer_refs: [], figure_id: null, check_id: null,
        requested_at: new Date().toISOString(),
      };
      await client.cancelQueries({ queryKey: key, exact: true });
      client.setQueryData<PassageTurn[]>(key, previous => previous?.some(turn => turn.id === id)
        ? previous : [...previous ?? [], optimistic]);
      void client.invalidateQueries({ queryKey: key, exact: true });
      last.current = null;
      return true;
    } catch {
      setError({ key: anchorKey, message: 'Could not send this question. Try again.' });
      return false;
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  }

  function retry() {
    if (!pinned || !last.current) return;
    const { command, intent } = last.current;
    void send(pinned, command.patch.question, intent);
  }

  function pinAndSend(passage: Passage, question: string, intent: AskIntent) {
    if (inFlight.current) return false;
    setPinned(passage);
    void send(passage, question, intent);
    return true;
  }

  const selected = pinned ? passageKey(pinned) : null;
  return {
    pinned: selectedPassage, pin: setPinned, threads, send, pinAndSend, sending, retry,
    restoringPassage: restored.isLoading, loading: query.isPending, unavailable: query.isError,
    fallback: fallback && fallback.key === selected ? fallback.href : null,
    error: error && error.key === selected ? error.message : null,
  };
}

export type PassageAsk = ReturnType<typeof usePassageAsk>;
