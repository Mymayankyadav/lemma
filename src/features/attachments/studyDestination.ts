import {authGeneration} from '../../data/authBoundary';
import {isFlagOn, type FlagName} from '../../flags';
import {bindShareSession} from '../../platform/share';
import {PathTransfer, type StudySelection} from '../new-project/pathTransfer';

// OS-L94 owns registration. Before that lower branch arrives a missing
// registration is inert, including when a URL asks for the flag.
export const studyIntakeOn = () => isFlagOn('fileIntake' as FlagName);

/** File picker and the existing one-shot share handoff enter the same
 * destination. Selection refs from intake can pass StudySelection directly. */
export function pickedStudySources(files: File[], actions: Pick<StudySelection, 'back' | 'open'>, name?: string) {
  const generation = authGeneration();
  const sameSession = bindShareSession();
  const current = () => generation === authGeneration() && sameSession();
  return new PathTransfer({
    ...actions, current,
    sources: files.map(file => ({
      name: file.name, size: file.size, type: file.type, current,
      resolve: async () => current() ? file : null
    }))
  }, name);
}

type SelectedReference = {
  transientRef: string;
  displayName: string;
  declaredType: string;
  size: number;
  source: 'picker' | 'share';
  accessState: 'ready' | 'expired' | 'denied';
};

/** OS-L94 owns native reads and acknowledgements. The destination reuses
 * the selected File on retry, never a second read of a one-use reference. */
export function selectedStudySources(
  items: readonly SelectedReference[],
  intake: Pick<StudySelection, 'back' | 'open' | 'current'> & {
    available: (ref: string) => boolean;
    resolve: (ref: string) => Promise<File | null>;
  },
) {
  return new PathTransfer({
    current: intake.current, back: intake.back, open: intake.open,
    sources: items.map(item => {
      const {transientRef, displayName: name, declaredType: type, size} = item;
      const current = () => item.accessState === 'ready' && intake.current() && intake.available(transientRef);
      let resolved: Promise<File | null> | undefined;
      return {
        name, type, size, current,
        resolve: async () => {
          if (!current()) return null;
          resolved ??= intake.resolve(transientRef).catch(() => null);
          const file = await resolved;
          return current() ? file : null;
        },
        release: () => { resolved = undefined; },
      };
    }),
  });
}
