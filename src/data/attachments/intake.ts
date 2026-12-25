import {authGeneration,onAccountChange} from '../authBoundary';
import {recentSessionForMountedView} from '../../ui/v7/recentScope';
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
export type FileNext=Readonly<{kept:number;count:number;resume:(from:number)=>void}>;
type Resource = {stopped?:FileNext;read: () => Promise<File>; release?: (used: boolean) => void; localPhoto?: File};
export type Input = Omit<Item, 'ref'> & Resource;
type State = Readonly<{items: readonly Item[]; revision: number; notice: string; incoming: boolean}>;
export const image = (item: Item) => /^image\/(?:jpeg|png|webp)$/i.test(item.declaredType) ||
  /\.(?:png|jpe?g|webp)$/i.test(item.displayName);
const study = (item: Item) => isSharedStudyFile(item.displayName, item.declaredType);
const money = (item: Item) => isSharedMoneyFile(item.displayName, item.declaredType);
function problem(item: Omit<Item, 'ref'>) {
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
  /** How many files this draft holds. Its destination decides, not the picker or share that delivers them. */
  limit = fileLimit;
  private readonly resources = new Map<string, Resource & {pending?: Promise<File>}>();
  private readonly listeners = new Set<()=>void>();
  private incoming: Input[] = [];
  private state: State = {items:[], revision:0, notice:'', incoming:false};
  private active = true;
  constructor(private readonly session = recentSessionForMountedView(), private readonly owner = recentSessionForMountedView) {}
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
  add(inputs: readonly Input[], replace?: string, limit = this.limit) {
    if (!inputs.length) return;
    if (!this.current()) {inputs.forEach(input=>input.release?.(false)); return;}
    const items = [...this.state.items];
    let index = replace ? items.findIndex(item=>item.ref===replace) : items.length;
    if (index < 0) {inputs.forEach(input=>input.release?.(false));return;}
    // A replacement adds no file, so a full draft takes it too.
    const most = replace ? Math.max(limit,items.length) : limit;
    if (replace) {
      const refused = items[index].reason ? undefined : problem(inputs[0]);
      if (refused && inputs.every(problem)) {
        inputs.forEach(input=>input.release?.(false));
        this.publish(items,quickCaptureName(inputs[0].displayName,inputs[0].declaredType) + ' · ' + refused);
        return;
      }
      this.removeResource(replace);items.splice(index,1);
    }
    let limited = false;
    for (const input of inputs) {
      if (items.length >= most) {limited = true;input.release?.(false);continue;}
      const item = {ref:quickCaptureId(), displayName:quickCaptureName(input.displayName,input.declaredType),
        declaredType:input.declaredType, size:input.size, source:input.source, reason:problem(input)};
      if (item.reason) input.release?.(false);
      else this.resources.set(item.ref, {read:input.read, release:input.release, localPhoto:input.localPhoto});
      items.splice(index++,0,item);
    }
    this.publish(items, !limited ? '' : limit === fileLimit ? 'Only the first five files were kept.' :
      'A quick capture keeps up to ' + limit + ' photos or files.');
  }
  /** Android hands over five files at a time, also to a draft that holds more. */
  reportDropped(count?: number) {
    if (this.current() && count !== undefined && Number.isSafeInteger(count) && count > 0) {
      if (this.limit === fileLimit) this.publish(this.state.items,'Only the first five files were kept.');
      else if (!this.state.notice) this.publish(this.state.items,'Only five files can be added at a time.');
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
  /** A reader can report only committed pages, scoped to the selected
   * resource. Replacing, locking or signing out releases the continuation. */
  pausePages(ref:string,revision:number,progress:FileNext) {
    const resource=this.resources.get(ref);
    if (!this.current()||this.state.revision!==revision||!resource||
        !Number.isSafeInteger(progress.kept)||!Number.isSafeInteger(progress.count)||
        progress.kept<0||progress.kept>=progress.count) return;
    resource.stopped={...progress};
    this.publish(this.state.items,this.state.notice);
  }
  pausedPages(revision=this.state.revision) {
    const paused=new Map<string,FileNext>();
    if (revision===this.state.revision&&this.current()) for (const [key,value] of this.resources) {
      if (value.stopped) paused.set(key,value.stopped);
    }
    return paused;
  }
  resumePages(ref:string,revision:number) {
    const resource=this.resources.get(ref);
    const stopped=resource?.stopped;
    if (!this.current()||this.state.revision!==revision||!resource||!stopped) return;
    delete resource.stopped;
    this.publish(this.state.items,this.state.notice);
    if (this.current()&&this.resources.get(ref)===resource) stopped.resume(stopped.kept+1);
  }
  async resolve(destination: Destination, revision: number, refs: readonly string[]) {
    const proposal = propose(this.state.items,destination);
    if (!this.current() || revision !== this.state.revision || !refs.length ||
      refs.length !== proposal.acceptedRefs.length || !refs.every((ref,i)=>proposal.acceptedRefs[i] === ref)) {
      throw Error('Pick again');
    }
    return this.readFiles(revision,refs);
  }
  /** The owner chose one eligible file. Never resolve a neighbour, or a file
   * outside the proposal for this exact revision and destination. */
  async resolveOne(destination: Destination, revision: number, ref: string) {
    if (!this.current() || revision!==this.state.revision ||
        !propose(this.state.items,destination).acceptedRefs.includes(ref)) throw Error('Pick again');
    return (await this.readFiles(revision,[ref]))[0];
  }
  private async readFiles(revision:number, refs:readonly string[]) {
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
// Selections of unsaved drafts. They stay until their draft is saved or discarded.
let pinned: ReadonlySet<Intake> = new Set();
export function retainForBack(draft:Intake) {
  if(draft.current()) retained.add(draft);
}
export function pinIntakes(drafts: readonly Intake[]) {
  const before = pinned;
  pinned = new Set(drafts);
  before.forEach(forgetUnused);
}
/** A sheet can remount in the same render, including a development StrictMode replay. */
function forgetUnused(draft: Intake) {
  queueMicrotask(()=>{
    if (!intakeMounted(draft) && !retained.has(draft) && !pinned.has(draft) && waiting!==draft) forgetIntake(draft);
  });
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
    forgetUnused(draft);
  };
}
// A missing draft must never acquire a waiting share or another selection.
export function retainedIntake(id:string) {
  const draft=drafts.get(id);
  return draft?.current()&&draft.get().items.length?draft:undefined;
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
    const oldest = [...drafts.values()].find(draft=>draft!==intake && !pinned.has(draft));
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
function openDrafts() {
  const active = new Set([...drafts.values(),...pinned]);
  if (waiting) active.add(waiting);
  for (const {draft} of mounted) active.add(draft);
  return active;
}
// The first confirmation of the sign-in this device already had is not a change of owner. Its files stay.
onAccountChange(()=>openDrafts().forEach(item=>{if (authGeneration() > 1 || !item.current()) forgetIntake(item);}));
if (typeof window !== 'undefined') {
  // The Money lock sends this when a lock the owner set engages. Time away alone never drops a file.
  window.addEventListener('lemma:locked',()=>openDrafts().forEach(item=>item.lock()));
  document.addEventListener('visibilitychange',()=>{
    if (document.visibilityState === 'hidden' && (mounted.size || drafts.size)) {
      document.documentElement.dataset.selectionHidden = '';
    } else delete document.documentElement.dataset.selectionHidden;
  });
  // A page kept for Back comes back with its draft, so it keeps its files too.
  window.addEventListener('pagehide',event=>{if (!event.persisted) clearIntakes();});
}
