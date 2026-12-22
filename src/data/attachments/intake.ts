import {onAccountChange} from '../authBoundary';
import {recentSession} from '../../ui/v7/recentScope';
import {isSharedMoneyFile, isSharedStudyFile} from '../../platform/share';
import {quickCaptureId, quickCaptureName, QUICK_CAPTURE_FILE_BYTES} from '../quick-captures/model';

export const fileLimit = 5;
export const byteLimit = 50 * 1024 * 1024;
export type Destination = 'newPath' | 'workflowInput' | 'receipt' | 'payment' | 'balance' |
  'bankImport' | 'investmentImport' | 'capture' | 'localTab';
export type Item = Readonly<{
  ref: string; displayName: string; declaredType: string; size: number;
  source: 'share' | 'paste' | 'picker'; reason?: string;
}>;
type Resource = {read: () => Promise<File>; release?: (used: boolean) => void; localPhoto?: File};
export type Input = Omit<Item, 'ref'> & Resource;
type State = Readonly<{items: readonly Item[]; revision: number; notice: string; incoming: boolean}>;
export const image = (item: Item) => /^image\/(?:jpeg|png|webp)$/i.test(item.declaredType) ||
  /\.(?:png|jpe?g|webp)$/i.test(item.displayName);
const study = (item: Item) => isSharedStudyFile(item.displayName, item.declaredType);
const money = (item: Item) => isSharedMoneyFile(item.displayName, item.declaredType);
function problem(item: Item) {
  if (item.reason) return item.reason;
  if (item.size > byteLimit) return 'Too large (over 50 MB)';
  if (!Number.isSafeInteger(item.size) || item.size <= 0) return 'Could not read the file — pick again';
}
/** Quick capture keeps any type as it is, so an unknown type stays readable for it. */
export const unknownType = (item: Item) => !item.reason && !study(item) && !money(item) ? 'Lemma cannot open this type' : undefined;
export function propose(items: readonly Item[], destination: Destination) {
  const acceptedRefs: string[] = [], rejected: {item: Item; reason: string}[] = [];
  for (const item of items) {
    let reason = item.reason ?? (destination === 'capture' ? undefined :
      unknownType(item) ?? (acceptedRefs.length >= fileLimit ? 'Choose up to five files' : undefined));
    if (!reason) switch (destination) {
      case 'newPath':
        if (!study(item)) reason = 'PDF, TeX or Markdown only';
        break;
      case 'receipt': case 'payment': case 'balance':
        if (!image(item)) reason = 'Choose an image';
        break;
      case 'bankImport': case 'investmentImport':
        if (!money(item) || image(item)) reason = 'Choose a statement or spreadsheet';
        break;
      case 'capture':
        if (item.size > QUICK_CAPTURE_FILE_BYTES) reason = 'Quick capture accepts up to 25 MB per file';
        break;
      case 'workflowInput': case 'localTab': break;
      default: reason = 'Lemma cannot do that yet.';
    }
    if (reason) rejected.push({item, reason});
    else acceptedRefs.push(item.ref);
  }
  return {destination, acceptedRefs, rejected};
}
export function webInputs(files: readonly File[], source: 'picker' | 'paste' = 'picker'): Input[] {
  return files.map(file => ({
    displayName:file.name, declaredType:file.type, size:file.size, source, read:async()=>file,
    localPhoto:/^image\/(png|jpeg|webp)$/i.test(file.type) && file.size<=QUICK_CAPTURE_FILE_BYTES ? file : undefined,
  }));
}

/** Only this in-memory vault can resolve a selection. Snapshots contain display data and
 * random local references. A replaced or removed item invalidates any outstanding preview. */
export class Intake {
  readonly draftId = quickCaptureId();
  private readonly resources = new Map<string, Resource & {pending?: Promise<File>}>();
  private readonly listeners = new Set<()=>void>();
  private incoming: Input[] = [];
  private state: State = {items:[], revision:0, notice:'', incoming:false};
  private active = true;
  constructor(private readonly session = recentSession(), private readonly owner = recentSession) {}
  current = () => this.active && this.owner() === this.session;
  // Native picker references also say "picker". Never resolve one for a thumbnail.
  createPhotoPreview(ref: string) {
    const photo = this.current() && this.resources.get(ref)?.localPhoto;
    if (photo && typeof URL.createObjectURL === 'function') return URL.createObjectURL(photo);
  }
  get = () => this.state;
  subscribe = (listener:()=>void) => {this.listeners.add(listener); return () => {this.listeners.delete(listener);};};
  private publish(items: readonly Item[], notice = '') {
    this.state = {items, notice, incoming:this.incoming.length > 0, revision:this.state.revision + 1};
    this.listeners.forEach(callback=>callback());
  }
  private removeResource(ref: string) {
    const resource = this.resources.get(ref);
    this.resources.delete(ref);
    resource?.release?.(false);
  }
  /** Files added in Quick capture follow its own limit and type rules, not the share rules. */
  add(inputs: readonly Input[], replace?: string, limit = fileLimit) {
    if (!inputs.length) return;
    if (!this.current()) {inputs.forEach(input=>input.release?.(false)); return;}
    const items = [...this.state.items];
    let index = replace ? items.findIndex(item=>item.ref===replace) : -1;
    if (replace && index < 0) {inputs.forEach(input=>input.release?.(false));return;}
    if (replace) {this.removeResource(replace);items.splice(index,1);}
    else index = items.length;
    let limited = false;
    for (const input of inputs) {
      if (items.length >= limit) {limited = true;input.release?.(false);continue;}
      const item = {ref:quickCaptureId(), displayName:quickCaptureName(input.displayName,input.declaredType),
        declaredType:input.declaredType, size:input.size, source:input.source, reason:input.reason};
      item.reason = problem(item);
      if (item.reason) input.release?.(false);
      else this.resources.set(item.ref, {read:input.read, release:input.release, localPhoto:input.localPhoto});
      items.splice(index++,0,item);
    }
    this.publish(items, !limited ? '' : limit === fileLimit ? 'Only the first five files were kept.' :
      'A quick capture keeps up to ' + limit + ' photos or files.');
  }
  reportDropped(count?: number) {
    if (this.current() && count !== undefined && Number.isSafeInteger(count) && count > 0) {
      this.publish(this.state.items,'Only the first five files were kept.');
    }
  }
  receive(inputs: Input[]) {
    if (!this.current() || !this.state.items.length) {this.add(inputs);return;}
    this.incoming.push(...inputs);
    this.publish(this.state.items);
  }
  acceptIncoming(replace: boolean) {
    const inputs = this.incoming.splice(0);
    if (replace) this.clear();
    this.add(inputs);
  }
  remove(ref: string) {
    this.removeResource(ref);
    this.publish(this.state.items.filter(item=>item.ref !== ref));
  }
  move(ref: string, delta: 1 | -1) {
    const items = [...this.state.items];
    const index = items.findIndex(item=>item.ref === ref);
    if (index < 0 || !items[index + delta]) return;
    [items[index],items[index+delta]] = [items[index+delta],items[index]];
    this.publish(items);
  }
  clear() {
    this.incoming.splice(0).forEach(item=>item.release?.(false));
    for (const ref of this.resources.keys()) this.removeResource(ref);
    this.publish([]);
  }
  revoke() {this.active=false;this.clear();}
  /** The Money lock engaged. Drop the files and their names, keep the draft and say what happened. */
  lock() {
    if (!this.state.items.length && !this.incoming.length) return;
    this.clear();
    this.publish([],'Files were cleared when Money locked. Pick again.');
  }
  async resolve(destination: Destination, revision: number, refs: readonly string[]) {
    const proposal = propose(this.state.items,destination);
    if (!this.current() || revision !== this.state.revision || !refs.length ||
      refs.length !== proposal.acceptedRefs.length || !refs.every((ref,i)=>proposal.acceptedRefs[i] === ref)) {
      throw Error('Pick again');
    }
    const files: File[] = [];
    for (const ref of refs) {
      const resource = this.resources.get(ref), item = this.state.items.find(i=>i.ref===ref);
      if (!this.current() || !resource || !item || revision !== this.state.revision) throw Error('Pick again');
      try {
        const file = await (resource.pending ??= resource.read());
        if (!this.current() || revision !== this.state.revision || file.size !== item.size) throw Error();
        resource.release?.(true);
        resource.release = undefined;
        files.push(file);
      } catch {
        if (this.current() && this.resources.get(ref) === resource) {
          this.removeResource(ref);
          this.publish(this.state.items.map(i=>i.ref === ref ? {...i,reason:'Pick again'} : i));
        }
        throw Error('Pick again');
      }
    }
    return files;
  }
}

// Draft IDs can be carried in an in-memory Search snapshot. Do not persist vaults or IDs.
const drafts = new Map<string,Intake>();
let waiting: Intake | undefined;
// A nested editor can share its parent’s selection. Each mount owns only its own registration.
const mounted = new Set<{draft: Intake}>();
const retained = new WeakSet<Intake>();
export function retainForBack(draft:Intake) {
  if(draft.current()) retained.add(draft);
}
export function intakeMounted(draft:Intake) {
  return [...mounted].some(entry=>entry.draft===draft);
}
export function mountIntake(draft: Intake) {
  retained.delete(draft);
  const registration = {draft};
  mounted.add(registration);
  return ()=>{
    mounted.delete(registration);
    // A sheet can remount in the same render, including a development StrictMode replay.
    queueMicrotask(()=>{
      if (!intakeMounted(draft) && !retained.has(draft) && waiting!==draft) forgetIntake(draft);
    });
  };
}
export function getIntake(draftId?: string) {
  const draft = (draftId ? drafts.get(draftId) : undefined) ?? waiting;
  if (draft?.current()) return draft;
  const created = new Intake();
  return created;
}
export function rememberIntake(intake: Intake) {
  if (!intake.current()) return;
  if (waiting === intake) waiting = undefined;
  drafts.set(intake.draftId,intake);
  if (drafts.size > 10) {
    const oldest = drafts.values().next().value;
    if (oldest) forgetIntake(oldest);
  }
}
export function forgetIntake(intake: Intake) {
  if (waiting === intake) waiting = undefined;
  drafts.delete(intake.draftId);
  intake.revoke();
}
export function incomingIntake() {
  const draft = [...mounted].reverse().find(entry=>entry.draft.current())?.draft;
  waiting = draft ?? getIntake();
  return waiting;
}
export const shareWaiting = () => !!waiting?.current();
export function clearIntakes() {
  const active = new Set(drafts.values());
  if (waiting) active.add(waiting);
  waiting = undefined;
  drafts.clear();
  mounted.clear();
  active.forEach(item=>item.revoke());
}
function lockIntakes() {
  const active = new Set(drafts.values());
  if (waiting) active.add(waiting);
  for (const {draft} of mounted) active.add(draft);
  active.forEach(item=>item.lock());
}
onAccountChange(clearIntakes);
if (typeof window !== 'undefined') {
  // The Money lock sends this when a lock the owner set engages. Time away alone never drops a file.
  window.addEventListener('lemma:locked',lockIntakes);
  document.addEventListener('visibilitychange',()=>{
    if (document.visibilityState === 'hidden' && (mounted.size || drafts.size)) {
      document.documentElement.dataset.selectionHidden = '';
    } else delete document.documentElement.dataset.selectionHidden;
  });
  // A page kept for Back comes back with its draft, so it keeps its files too.
  window.addEventListener('pagehide',event=>{if (!event.persisted) clearIntakes();});
}
