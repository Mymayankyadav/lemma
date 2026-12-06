import { getApi } from '../../../data';
import { LemmaError, type CreateNoteInput } from '../../../data/api';
import { authGeneration, authOwner, authSignedOut } from '../../../data/authBoundary';
import { readDeviceSession } from '../../../data/deviceSession';
import { getMode } from '../../../data/mode';

export async function savePassageCard(owner: string, input: CreateNoteInput) {
  const generation = authGeneration();
  function verifyOwner() {
    const current = authOwner() ?? readDeviceSession()?.ownerId;
    if (authSignedOut() || current !== owner || authGeneration() !== generation || getMode() !== 'live') {
      throw new LemmaError('auth', 'The signed-in account changed. Reopen this book to create a card.');
    }
  }
  verifyOwner();
  // Start the owner-checked adapter write immediately. A paused mutation can
  // outlive this Reader and run after a different account signs in.
  const result = await getApi().createNote(input);
  verifyOwner();
  return result;
}
