import {onAccountChange} from '../../data/authBoundary';
import {useSyncExternalStore, type ReactNode} from 'react';

export type DoneCard = {
  title: ReactNode;
  detail?: ReactNode;
  onUndo?: () => void;
  onChange?: () => void;
  undoLabel?: string;
  /** Receipt expiry is independent of the time the card remains visible. */
  undoUntil?: number;
  onOpen?: () => void;
  onGone?: () => void;
  fault?: boolean;
  /** Set by a host with spoken feedback. Time alone must not dismiss its actions. */
  untilTouch?: boolean;
};

type ActiveCard = DoneCard & {id: number};
let nextId = 0;
let current: ActiveCard | undefined;
let expiry: ReturnType<typeof setTimeout> | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
const subscribe = (callback: () => void) => {
  listeners.add(callback);
  return () => { listeners.delete(callback); };
};
function publish() {
  for (const listener of listeners) listener();
}
onAccountChange(() => {
  if (!current) return;
  clear();
  publish();
});
function away() {
  if (current) dismiss(current);
}
function touched(event: Event) {
  if (event.target instanceof Element && event.target.closest('[data-part="bar-result"]')) return;
  away();
}
function clear() {
  clearTimeout(timer);
  clearTimeout(expiry);
  document.removeEventListener('pointerdown', touched, true);
  document.removeEventListener('keydown', touched, true);
  current = undefined;
}

function expired(card: ActiveCard) {
  return card.undoUntil !== undefined && Date.now() >= card.undoUntil;
}
function dismiss(card: ActiveCard, undo = false) {
  if (card.id !== current?.id) return;
  clear();
  publish();
  if (undo && !expired(card)) card.onUndo?.();
  else {
    card.onGone?.();
    if (undo) card.onOpen?.();
  }
}

/** A single pending action per frame. Complete a held change once, even if another page replaces the card. */
export function done(options: DoneCard) {
  const previous = current;
  clear();
  const card: ActiveCard = {...options, id: ++nextId};
  current = card;
  if (card.undoUntil !== undefined && !expired(card)) {
    expiry = setTimeout(() => {
      if (current?.id !== card.id) return;
      current = {...card};
      publish();
    }, card.undoUntil - Date.now());
  }
  if (options.untilTouch || document.documentElement.hasAttribute('data-screen-reader')) {
    document.addEventListener('pointerdown', touched, true);
    document.addEventListener('keydown', touched, true);
  } else timer = setTimeout(() => dismiss(card), 8000);
  publish();
  previous?.onGone?.();
  return () => dismiss(card);
}

export function useDoneCard() {
  const card = useSyncExternalStore(subscribe, () => current, () => undefined);
  if (!card) return undefined;
  const ended = expired(card);
  return {
    id: card.id, title: card.title, detail: card.detail, fault: card.fault, undoLabel: ended ? 'Open' : card.undoLabel,
    undo: (ended ? card.onOpen : card.onUndo) && (() => dismiss(card, true)),
    change: card.onChange && (() => {
      if (current !== card) return;
      dismiss(card);
      card.onChange?.();
    }),
  };
}
