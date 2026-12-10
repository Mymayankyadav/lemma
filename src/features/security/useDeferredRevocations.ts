import {useCallback, useEffect, useRef, useState} from 'react';
import {useLocation} from 'react-router';
import {authGeneration, authOwner} from '../../data/authBoundary';
import {readDeviceSession} from '../../data/deviceSession';
import {useSnackbar} from '../../ui/v8/Snackbar';
import {canPrepareBackgroundRevocation, prepareRevocationWorker, sendBackgroundRevocation} from './revocationBackground';
import type {RevocationSession} from './revocationSession';
import type {RevocationWorkerResult, SecurityRevocationOperation} from './revocationWorkerMessage';

export const revokeUndoWindow = 5_000;

type Outcome = RevocationWorkerResult;
type Phase = 'waiting' | 'sending';
type Revocation = {
  key: string;
  operation?: SecurityRevocationOperation;
  commit: () => Promise<Exclude<Outcome, 'failed'>>;
  revokedMessage: string;
  changedMessage: string;
  errorMessage: string;
  settled?: (outcome: Outcome) => void;
};
type PendingRevocation = Revocation & {
  owner: string;
  generation: number;
  deadline: number;
  phase: Phase;
  timer: number;
  dismiss: () => boolean;
  background?: {worker: ServiceWorker | null; session: RevocationSession; operation: SecurityRevocationOperation};
};

function belongsToCurrentAccount(job: PendingRevocation) {
  return job.owner === authOwner() && job.generation === authGeneration();
}

/** Undo cancels a local intent. Once dispatch starts, the grant can only change through its existing command. */
export function useDeferredRevocations(generation: number, enableBackground = false) {
  const {show} = useSnackbar();
  const {pathname, search} = useLocation();
  const params = new URLSearchParams(search);
  const section = params.get('section');
  const view = params.get('view');
  const jobs = useRef(new Map<string, PendingRevocation>());
  const mounted = useRef(false);
  const [phases, setPhases] = useState(() => new Map<string, Phase>());
  const supportsBackground = enableBackground && !!authOwner() && canPrepareBackgroundRevocation();
  const [background, setBackground] = useState<{generation: number; worker: ServiceWorker | null}>();
  const ready = !supportsBackground || background?.generation === generation;

  useEffect(() => {
    if (!supportsBackground) return;
    let live = true;
    const loaded = (worker: ServiceWorker | null) => {
      clearTimeout(timeout);
      if (live) setBackground({generation, worker});
    };
    // Registration or opening device storage can stall on an unavailable service.
    // Keep the confirmed, foreground command available in that case.
    const timeout = window.setTimeout(() => {loaded(null); live = false;}, 4_000);
    void prepareRevocationWorker().then(loaded);
    return () => {live = false; clearTimeout(timeout);};
  }, [generation, supportsBackground]);

  const update = useCallback(() => {
    if (mounted.current) setPhases(new Map([...jobs.current].map(([key, job]) => [key, job.phase])));
  }, []);

  const send = useCallback(async (job: PendingRevocation) => {
    if (jobs.current.get(job.key) !== job || job.phase !== 'waiting') return;
    job.phase = 'sending';
    window.clearTimeout(job.timer);
    const hadNotice = job.dismiss();
    if (!belongsToCurrentAccount(job)) {
      jobs.current.delete(job.key);
      update();
      return;
    }

    update();
    const dismissSending = hadNotice ? show({message: 'Revoking…'}) : undefined;
    let outcome: Outcome;
    try {
      const handoff = job.background;
      outcome = handoff ? await sendBackgroundRevocation(handoff.worker, handoff.session, handoff.operation) : await job.commit();
    } catch {
      outcome = 'failed';
    }
    jobs.current.delete(job.key);
    update();

    const canAnnounce = dismissSending?.();
    if (!belongsToCurrentAccount(job)) return;
    if (canAnnounce) {
      const messages = {revoked: job.revokedMessage, changed: job.changedMessage, failed: job.errorMessage};
      show({message: messages[outcome]});
    }
    job.settled?.(outcome);
  }, [show, update]);

  function cancel(job: PendingRevocation) {
    window.clearTimeout(job.timer);
    jobs.current.delete(job.key);
    const hadNotice = job.dismiss();
    update();
    return hadNotice;
  }

  function undo(key: string, fromNotice = false) {
    const job = jobs.current.get(key);
    if (!job || job.phase !== 'waiting') return;
    if (performance.now() >= job.deadline) {
      void send(job);
      return;
    }
    const hadNotice = cancel(job);
    if ((hadNotice || fromNotice) && belongsToCurrentAccount(job)) show({message: 'Revocation canceled'});
  }

  function schedule(revocation: Revocation) {
    const owner = authOwner();
    if (!owner || generation !== authGeneration() || jobs.current.has(revocation.key) || (revocation.operation && !ready)) return;
    const worker = supportsBackground && background?.generation === generation ? background.worker : null;
    const job: PendingRevocation = {...revocation, generation, owner, phase: 'waiting',
      deadline: performance.now() + revokeUndoWindow, timer: 0, dismiss: () => false};
    if (supportsBackground && revocation.operation && (worker || revocation.operation.kind === 'life-connection')) {
      const session = readDeviceSession();
      if (session?.ownerId !== owner) return;
      job.background = {worker, session, operation: revocation.operation};
    }
    jobs.current.set(job.key, job);
    job.timer = window.setTimeout(() => {void send(job);}, revokeUndoWindow);
    job.dismiss = show({message: 'Revoking…', durationMs: revokeUndoWindow, action: {label: 'Undo', onClick: () => undo(job.key, true)}});
    update();
    if (document.visibilityState === 'hidden') void send(job);
  }

  function cancelWaiting() {
    for (const job of jobs.current.values()) {
      if (job.phase === 'waiting') cancel(job);
    }
  }

  useEffect(() => {
    mounted.current = true;
    update();
    const flush = () => {
      for (const job of jobs.current.values()) void send(job);
    };
    const visibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', flush);
    return () => {
      mounted.current = false;
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [generation, pathname, section, send, update, view]);

  return {schedule, status: (key: string) => phases.get(key), undo, cancelWaiting, ready};
}

export type DeferredRevocations = ReturnType<typeof useDeferredRevocations>;
