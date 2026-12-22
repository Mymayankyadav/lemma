import {LemmaError} from '../../data/api';
import type {ProjectDetail, ProjectSummary} from '../../data/types';
import {isFlagOn} from '../../flags';
import {resolveSearchIntent} from './engine';
import type {SearchOptions} from './types';

export const actionBarEnabled = () => isFlagOn('universalSearch') && isFlagOn('actionBar');

export type Effect = 'none' | 'local write' | 'outbound request';
export type Receipt = {
  invocationId: string; resultRef: string; revision: number; retryState: 'checking' | 'done' | 'retry opening';
  returnTarget: 'search' | 'capture';
};
type Definition = {
  label: string; effect: Effect; preview: string; grants: readonly string[];
  failure: string; compensation: string; receipt: 'destination' | 'timer' | 'capture' | 'proposal';
};
export const actions = {
  openPath: {label: 'Open path', effect: 'none', preview: 'Path', grants: ['path.read'],
    failure: 'Refresh results', compensation: 'Back', receipt: 'destination'},
  openCheckpoint: {label: 'Open checkpoint', effect: 'none', preview: 'Current checkpoint', grants: ['path.read'],
    failure: 'Open path', compensation: 'Back', receipt: 'destination'},
  startFocus: {label: 'Start & open', effect: 'local write', preview: 'Start linked timer', grants: ['path.read', 'study.write'],
    failure: 'Check active timer', compensation: 'Undo timer', receipt: 'timer'},
  saveNote: {label: 'Save note', effect: 'local write', preview: 'Note', grants: ['capture.write'],
    failure: 'Check saved item', compensation: 'Undo', receipt: 'capture'},
  saveTask: {label: 'Save task', effect: 'local write', preview: 'Task', grants: ['task.write'],
    failure: 'Check saved item', compensation: 'Undo', receipt: 'capture'},
  reviewPlan: {label: 'Review plan', effect: 'none', preview: 'Workflow', grants: ['workflow.read'],
    failure: 'Refresh plan', compensation: 'Back', receipt: 'proposal'},
  requestPlan: {label: 'Send request', effect: 'outbound request', preview: 'Review request', grants: ['workspace.binding', 'request.send'],
    failure: 'Check request', compensation: 'Stop', receipt: 'proposal'},
} as const satisfies Record<string, Definition>;
export type ActionId = keyof typeof actions;
export function isActionId(id: unknown): id is ActionId {
  return typeof id === 'string' && Object.hasOwn(actions, id);
}
export const canOpenOnEnter = (id: unknown) => isActionId(id) && actions[id].effect === 'none';

const clarifyCopy = {
  ambiguous_target: 'Which one?', missing_input: 'Input source: choose a file',
  out_of_range: 'Timers run from 1 to 480 minutes.',
} as const;
const unavailableCopy = {
  stale_target: 'That path was renamed or removed', no_checkpoint: 'This path has no checkpoint yet',
  no_active_checkpoint: 'This path has no active checkpoint', locked: 'Unlock Money to see results',
  offline: 'This needs a connection.', no_binding: 'Connect a workspace',
  not_supported: 'Lemma cannot do that yet.', unknown_kind: 'Lemma cannot do that yet.',
} as const;
export type Choice = {candidateRef: string; title: string; subtitle: string};
export type Result = {schemaVersion: 1} & (
  | {kind: 'Navigate'; destinationKind: 'path' | 'checkpoint'; candidateRef: string}
  | {kind: 'Preview'; invocationId: string; effectSummary: Effect; orderedActions: readonly [
      {id: 'startFocus'; minutes: number; candidateRef: string}, {id: 'openCheckpoint'; candidateRef: string}]}
  | {kind: 'CaptureDraft'; captureKind: 'note' | 'task'; editableText: string; attachmentRefs?: readonly string[]}
  | {kind: 'View'; packageRef: string; version: number; allowedMeasureAliases: readonly string[]; placement: 'inline' | 'sheet'}
  | {kind: 'Workflow'; taskRef?: string; planRef?: string; draftRef?: string; revision?: number; limits: readonly string[]}
  | {kind: 'Clarify'; reasonCode: keyof typeof clarifyCopy; prompt: string; authorizedChoices: readonly Choice[]}
  | {kind: 'Unavailable'; reasonCode: keyof typeof unavailableCopy; message: string; safeAlternatives: readonly ActionId[]}
);
export function unavailable(reasonCode: keyof typeof unavailableCopy, safeAlternatives: readonly ActionId[] = []): Extract<Result,{kind:'Unavailable'}> {
  return {schemaVersion: 1, kind: 'Unavailable', reasonCode, message: unavailableCopy[reasonCode], safeAlternatives};
}
export function clarify(reasonCode: keyof typeof clarifyCopy, authorizedChoices: readonly Choice[] = []): Extract<Result,{kind:'Clarify'}> {
  return {schemaVersion: 1, kind: 'Clarify', reasonCode, prompt: clarifyCopy[reasonCode], authorizedChoices};
}
/** An adapter may echo a proposal. Never take its arguments, links or labels as authority. */
export function readResult(wire: unknown, issued: Result): Result {
  if (!wire || typeof wire !== 'object' || !('schemaVersion' in wire) || wire.schemaVersion !== 1 ||
      !('kind' in wire) || !['Navigate','Preview','CaptureDraft','View','Workflow','Clarify','Unavailable'].includes(String(wire.kind))) {
    return unavailable('unknown_kind');
  }
  return JSON.stringify(wire) === JSON.stringify(issued) ? issued : unavailable('not_supported');
}

type Find = {kind: 'find'; target: string; explicit: boolean};
type Focus = {kind: 'focus'; target: string; minutes?: number};
type Capture = {kind: 'capture'; captureKind: 'note' | 'task'; text: string};
export type LocalIntent = Find | Focus | Capture;
export function matchAction(raw: string, options: SearchOptions): LocalIntent | null {
  if (!actionBarEnabled()) return null;
  const intent = resolveSearchIntent(raw, options);
  if (intent.kind !== 'text' || intent.privateMoney || intent.prefix || intent.scope !== 'all') return null;
  const capture = /^(note|task)(?:[ \t:]|$)([\s\S]*)$/i.exec(raw.trimStart());
  if (capture) return {kind:'capture', captureKind: capture[1].toLowerCase() === 'task' ? 'task' : 'note', text: capture[2]};
  const focus = /^(?:focus|start)(?:\s+for)?(?:\s+([+-]?\d+(?:\.\d+)?)\s*(?:minutes?|mins?|m)\b)?(?:\s+timer)?\s+(?:on|and\s+(?:let['’]s\s+)?study)\s+(.+)$/i.exec(intent.query);
  if (focus) return {kind:'focus', target:focus[2].trim(), minutes:focus[1] === undefined ? undefined : Number(focus[1])};
  const open = /^open\s+(.+)$/i.exec(intent.query);
  return {kind:'find', target:open?.[1] ?? intent.query, explicit:!!open};
}

type Path = Pick<ProjectSummary,'id'|'slug'|'title'|'status'|'deletion'|'system'|'current'|'subject'>;
export type StudyTarget = {
  projectId: string; subjectId: string | null; title: string; slug: string; path: string;
  checkpoint?: {id: string; code: string; title: string; to: string};
};
type Binding = {
  session: string; revision: number; scope: SearchOptions['scope'];
  current: () => {session: string; revision: number; scope: SearchOptions['scope']};
};
type Resources = {
  paths: readonly Path[];
  read: (slug: string) => Promise<ProjectDetail>;
  defaultMinutes?: number;
  attachmentRefs?: readonly string[];
};
const same = (left: string, right: string) => left.normalize('NFC').toLowerCase() === right.normalize('NFC').toLowerCase();
const safePart = (value: string) => !!value && value !== '.' && value !== '..' && !/[/\\\u0000-\u001f]/.test(value);
/** The path list calls a missing subject 'unassigned'. The path itself has an empty one. */
const subjectOf = (id: string) => id && id !== 'unassigned' ? id : null;
const validMinutes = (n: number) => Number.isInteger(n) && n >= 1 && n <= 480;

/** One instance per owner generation, request, query revision and scope. References are only
 * meaningful inside this instance. Resolve from authorized Search data and re-read on use. */
export function createActionRequest(intent: LocalIntent, binding: Binding, resources: Resources) {
  const invocationId = crypto.randomUUID();
  const expires = Date.now() + 5 * 60_000;
  const bound = () => {
    const value = binding.current();
    return actionBarEnabled() && !!binding.session && value.session === binding.session &&
      value.revision === binding.revision && value.scope === binding.scope && binding.scope === 'all';
  };
  const current = () => bound() && Date.now() < expires;
  // A local draft can remain visible for review. This never authorizes activation.
  const expiredCapture = () => intent.kind === 'capture' && bound() && Date.now() >= expires;
  const choices = new Map<string, {path: Path; checkpoint?: {id: string; title: string; position: number}}>();
  const issued = new Map<string, StudyTarget>();
  // What the last read confirmed for a candidate: its path, then its checkpoint. A refusal can still offer the path.
  const verified = new Map<string, StudyTarget>();
  const refusals = new WeakMap<Result, string>();
  function refuse(ref: string, reasonCode: keyof typeof unavailableCopy, alternative: ActionId = 'openPath') {
    const result = unavailable(reasonCode, [alternative]);
    refusals.set(result, ref);
    return result;
  }
  if (current() && intent.kind !== 'capture') {
    const paths = resources.paths.filter(p => !p.system && !p.deletion && p.status !== 'archived' && safePart(p.slug));
    const exact = paths.filter(p => same(p.title, intent.target));
    const matches = exact.length ? exact : paths.filter(p => p.current && same(p.current.title, intent.target));
    for (const path of matches) choices.set(crypto.randomUUID(), {path});
  }
  function options(): Choice[] {
    if (!current()) return [];
    return [...choices].map(([candidateRef, {path, checkpoint}]) => ({
      candidateRef, title: checkpoint?.title ?? path.title,
      subtitle: [path.subject.name, checkpoint ? path.title + " · " + (checkpoint.position + 1) : path.current?.title].filter(Boolean).join(' · '),
    }));
  }
  async function resolve(candidateRef?: string): Promise<Result | null> {
    if (!current()) return unavailable('stale_target');
    if (intent.kind === 'capture') return {schemaVersion:1, kind:'CaptureDraft', captureKind:intent.captureKind,
      editableText:intent.text, attachmentRefs:resources.attachmentRefs};
    const minutes = intent.kind === 'focus' ? intent.minutes ?? resources.defaultMinutes : undefined;
    if (minutes !== undefined && !validMinutes(minutes)) return clarify('out_of_range');
    if (!candidateRef && choices.size > 1) return clarify('ambiguous_target', options());
    const ref = candidateRef ?? choices.keys().next().value;
    // No path has this name, so it is ordinary text and the search answers it.
    if (!ref) return intent.kind === 'find' || navigator.onLine ? null : unavailable('offline');
    const found = choices.get(ref);
    if (!found) return unavailable('stale_target');
    const {path} = found;
    let detail: ProjectDetail;
    try { detail = await resources.read(path.slug); }
    catch (error) { return unavailable(error instanceof LemmaError && error.code === 'not_found' ? 'stale_target' : 'offline'); }
    const p = detail.project;
    if (!current() || p.id !== path.id || p.slug !== path.slug || p.title !== path.title ||
        subjectOf(p.subjectId) !== subjectOf(path.subject.id) || p.system || p.status === 'archived') return unavailable('stale_target');
    const pathRoute = '/p/' + encodeURIComponent(p.slug);
    const target: StudyTarget = {projectId:p.id, subjectId:subjectOf(p.subjectId), title:p.title, slug:p.slug, path:pathRoute};
    verified.set(ref, {...target});
    const valid = detail.checkpoints.filter(cp => (!cp.planState || cp.planState === 'active') && safePart(cp.code));
    const candidates = ['now','revisit','next'].map(state => valid.filter(cp => cp.ui === state)).find(group => group.length) ?? [];
    if (candidates.length > 1 && !found.checkpoint) {
      choices.clear();
      for (const cp of candidates) choices.set(crypto.randomUUID(), {path, checkpoint:{id:cp.id, title:cp.title, position:cp.position}});
      return clarify('ambiguous_target', options());
    }
    const cp = found.checkpoint ? candidates.find(c => c.id === found.checkpoint?.id) : candidates[0];
    if ((found.checkpoint && !cp) || (!same(path.title, intent.target) && (!cp || !same(cp.title, intent.target)))) {
      return refuse(ref, 'stale_target');
    }
    if (cp) target.checkpoint = {id:cp.id, code:cp.code, title:cp.title, to:pathRoute + '/cp/' + encodeURIComponent(cp.code)};
    const original = issued.get(ref);
    if (original && JSON.stringify(original) !== JSON.stringify(target)) return refuse(ref, 'stale_target');
    issued.set(ref, target);
    verified.set(ref, target);
    if (intent.kind === 'focus') {
      if (!cp) return refuse(ref, valid.length ? 'no_active_checkpoint' : 'no_checkpoint');
      if (minutes === undefined) return refuse(ref, 'not_supported', 'openCheckpoint');
      return {schemaVersion:1, kind:'Preview', invocationId, effectSummary:actions.startFocus.effect,
        orderedActions:[{id:'startFocus', minutes, candidateRef:ref}, {id:'openCheckpoint', candidateRef:ref}]};
    }
    return {schemaVersion:1, kind:'Navigate', destinationKind:cp ? 'checkpoint' : 'path', candidateRef:ref};
  }
  /** The paths this card stands for. Every other match stays in the results. */
  const projects = () => [...choices.values()].map(choice => choice.path.id);
  function target(ref: string) { return current() ? issued.get(ref) : undefined; }
  async function activate(id: unknown, ref: string) {
    if (!isActionId(id) || !['openPath','openCheckpoint','startFocus'].includes(id) ||
        (id === 'startFocus' && intent.kind !== 'focus') || !choices.has(ref)) return null;
    verified.delete(ref);
    const result = await resolve(ref);
    const fresh = current() ? verified.get(ref) : undefined;
    if (!fresh || (id === 'startFocus' && result?.kind !== 'Preview')) return null;
    if (id === 'openPath') return {target:fresh, invocationId, to:fresh.path};
    return fresh.checkpoint ? {target:fresh, invocationId, to:fresh.checkpoint.to} : null;
  }
  /** The candidate that a refusal can still open. */
  const refused = (result: Result) => refusals.get(result);
  return {invocationId, current, expiredCapture, resolve, target, projects, activate, refused};
}
export type ActionRequest = ReturnType<typeof createActionRequest>;
