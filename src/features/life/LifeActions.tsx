import {useRef, useState} from 'react';
import {useQueryClient} from '@tanstack/react-query';
import type {ActivityItem, MailMessage} from '../../data/life/feed';
import {applyLifeRowAction, type LifeRowAction} from '../../data/life/rowActions';
import {authGeneration} from '../../data/authBoundary';
import {getDemoProfile, getMode} from '../../data/mode';
import {formatDateTime} from '../../lib/format';
import {useSnackbar, useUndo} from '../../ui/v8';
import {cancelLifeReads, hideLifeCachedRow, refreshLifeFeeds} from './LifeQueries';

export type LifeActionTarget = {kind: 'activity'; row: ActivityItem} | {kind: 'mail'; row: MailMessage};
type LifeSheetKind = 'snooze' | 'task' | 'calendar';
export type LifeSheetRequest = {type: LifeSheetKind; item: LifeActionTarget} | {
  type: 'activity';
  item: Extract<LifeActionTarget, {kind: 'activity'}>;
};

export function useLifeActions(demo: boolean, zone: string, onHidden?: (item: LifeActionTarget) => void) {
  const client = useQueryClient();
  const runUndo = useUndo();
  const {show} = useSnackbar();
  const writing = useRef(new Set<string>());
  const latest = useRef(0);
  const [sheet, setSheet] = useState<LifeSheetRequest | null>(null);

  function perform(item: LifeActionTarget, action: LifeRowAction) {
    if (navigator.onLine === false) {
      show({message: 'Connect to update this item'});
      return;
    }
    const {kind, row: {id}} = item;
    const key = kind + ':' + id;
    if (writing.current.has(key)) return;
    const generation = authGeneration(), profile = getDemoProfile();
    const sameOwner = () => demo ? getMode() === 'demo' && getDemoProfile() === profile :
      getMode() === 'live' && authGeneration() === generation;
    const sequence = ++latest.current;
    let restore: (() => void) | undefined;
    let undoWrite: (() => Promise<void>) | undefined;
    const message = action.type === 'done' ? 'Marked done' : action.type === 'dismiss' ? 'Dismissed' :
      `Snoozed until ${formatDateTime(action.until, {zone})}`;
    runUndo({
      message,
      apply: async () => {
        writing.current.add(key);
        try {
          restore = hideLifeCachedRow(client, demo, kind, id);
          setSheet(current => current?.item.kind === kind && current.item.row.id === id ? null : current);
          onHidden?.(item);
          undoWrite = (await applyLifeRowAction(demo, {kind, id}, action)).undo;
        } catch (error) {
          if (sameOwner()) restore?.();
          throw error;
        } finally {
          writing.current.delete(key);
          if (sameOwner()) void refreshLifeFeeds(client, demo);
        }
      },
      revert: async () => {
        if (!undoWrite || !sameOwner() || writing.current.has(key)) return;
        writing.current.add(key);
        try {
          // Cancel the refresh that may still hold the hidden state.
          await cancelLifeReads(client, demo, kind);
          if (!sameOwner()) return;
          restore?.();
          await undoWrite();
        } catch (error) {
          if (sameOwner()) hideLifeCachedRow(client, demo, kind, id);
          throw error;
        } finally {
          writing.current.delete(key);
          if (sameOwner()) void refreshLifeFeeds(client, demo);
        }
      },
      onError: error => {
        if (sameOwner() && latest.current === sequence) {
          show({message: error instanceof Error ? error.message : 'Could not update this item'});
        }
      },
    });
  }

  function choose(item: LifeActionTarget, type: LifeSheetKind) {
    setSheet({type, item});
  }

  function openActivity(row: ActivityItem) {
    setSheet({type: 'activity', item: {kind: 'activity', row}});
  }

  function close(request: LifeSheetRequest) {
    setSheet(current => current === request ? null : current);
  }

  return {sheet, choose, close, openActivity, perform};
}

export type LifeActions = ReturnType<typeof useLifeActions>;
