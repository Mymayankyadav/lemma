import {useRef, useState} from 'react';
import {useQueryClient} from '@tanstack/react-query';
import type {ActivityItem, MailMessage} from '../../data/life/feed';
import {applyLifeRowAction, type LifeRowAction} from '../../data/life/rowActions';
import {authGeneration} from '../../data/authBoundary';
import {getDemoProfile, getMode} from '../../data/mode';
import {formatDateTime} from '../../lib/format';
import {useSnackbar, useUndo} from '../../ui/v8';
import {cancelLifeReads, hideLifeCachedRow, refreshLifeFeeds} from './LifeQueries';
import {useLifePendingWrites} from './pendingWrites';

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
  const pending = useLifePendingWrites(demo);
  const [sheet, setSheet] = useState<LifeSheetRequest | null>(null);

  function perform(item: LifeActionTarget, action: LifeRowAction) {
    if (navigator.onLine === false) {
      show({message: 'Connect to update this item'});
      return;
    }
    const {kind, row: {id}} = item;
    const key = kind + ':' + id;
    if (writing.current.has(key) || pending.has(key)) return;
    const generation = authGeneration(), profile = getDemoProfile();
    const sameOwner = () => demo ? getMode() === 'demo' && getDemoProfile() === profile :
      getMode() === 'live' && authGeneration() === generation;
    const message = action.type === 'done' ? 'Marked done' : action.type === 'dismiss' ? 'Dismissed' :
      `Snoozed until ${formatDateTime(action.until, {zone})}`;
    // This closure contains only the original data command, never a stale sheet.
    const write = () => applyLifeRowAction(demo, {kind, id}, action);
    writing.current.add(key);
    const restore = hideLifeCachedRow(client, demo, kind, id);
    setSheet(current => current?.item.kind === kind && current.item.row.id === id ? null : current);
    onHidden?.(item);
    void write().then(receipt => {
      if (!sameOwner()) return;
      runUndo({
        message,
        apply: () => {},
        revert: async () => {
          if (!sameOwner()) return;
          await cancelLifeReads(client, demo, kind);
          if (!sameOwner()) return;
          await receipt.undo();
          if (sameOwner()) {
            restore();
            await refreshLifeFeeds(client, demo);
          }
        },
        onError: error => {if (sameOwner()) show({message: error instanceof Error ? error.message : 'Could not undo this item'});},
      });
    }).catch(error => {
      if (!sameOwner()) return;
      restore();
      if (!pending.remember(error, key, message, write)) {
        show({message: error instanceof Error ? error.message : 'Could not update this item'});
      }
    }).finally(() => {
      writing.current.delete(key);
      if (sameOwner()) void refreshLifeFeeds(client, demo);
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
