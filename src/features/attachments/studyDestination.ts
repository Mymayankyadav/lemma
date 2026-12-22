import {isFlagOn} from '../../flags';
import type {SharedReference} from '../../platform/bridge';
import {bindShareSession} from '../../platform/share';
import {PathTransfer, type StudySelection, type StudySource} from '../new-project/pathTransfer';

export const studyIntakeOn = () => isFlagOn('fileIntake');

/** File picker and the existing one-shot share handoff enter the same
 * destination. Selection refs from intake can pass StudySelection directly. */
export function pickedStudySources(files: readonly File[], actions: Pick<StudySelection, 'back' | 'open'>, name?: string, release?: (file: File) => void) {
  return new PathTransfer({...actions, current: bindShareSession(), sources: studySources(files, release)}, name);
}
export function studySources(files: readonly File[], release?: (file: File) => void): StudySource[] {
  const current = bindShareSession();
  return files.map(file => ({
    name: file.name, size: file.size, type: file.type, current,
    resolve: async () => current() ? file : null, release: () => release?.(file),
  }));
}

/** OS-L94 owns native reads and acknowledgements. The destination reuses
 * the selected File on retry, never a second read of a one-use reference. */
export function selectedStudySources(
  items: readonly SharedReference[],
  intake: Pick<StudySelection, 'back' | 'open' | 'current'> & {
    available: (ref: string) => boolean;
    resolve: (ref: string) => Promise<File | null>;
  },
) {
  return new PathTransfer({
    current: intake.current, back: intake.back, open: intake.open,
    sources: items.map(item => {
      const {transientRef, displayName: name, declaredType: type, size} = item;
      const current = () => item.accessState === 'ready' && !item.reason && intake.current() && intake.available(transientRef);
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
