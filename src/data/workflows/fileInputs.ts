import {isFlagOn} from '../../flags';
import {counter, type WorkflowRunView} from './controls';
import {authGeneration, authOwner} from '../authBoundary';
import {getMoneyOwnerSession} from '../money/session';
import {getMode} from '../mode';
import {sha256Hex} from '../live/source-backup';
import {inputStates, inspectInput, type FileChoice, type InputBinding, type ReviewPhase} from '../../workflows/fileInput';

export type InputContext = {task: string; draft: string; plan: string; revision: number; title: string};
export type RunKey = Pick<WorkflowRunView, 'run_id' | 'generation' | 'epoch' | 'version' | 'plan_id' | 'revision'>;
export type BoundInputs = {rows: readonly InputBinding[]; ready: boolean};
export type FileOptions = {files: FileChoice[]; manager: string | null; reader: string; until: string};
/** An input that still counts, whichever draft or run it belongs to. */
export type OpenInput = {
  id: string; port: string; name: string; number: number; reader: string;
  allowed: boolean; run: string | null; expires: string;
};
export type BindingRequest = {
  id: string; alias: string; port: string; kind: 'document' | 'capture';
  read: boolean; selection: FileChoice | File; current?: () => boolean;
};

export function taskFilesOn() {
  return isFlagOn('workflows') && isFlagOn('driveTasks') && isFlagOn('fileIntake');
}

const text = (x: unknown): x is string => typeof x === 'string' && x.length > 0;
function binding(row: InputBinding, task: string) {
  if (!row || row.task !== task || !inputStates.includes(row.state) || !Number.isFinite(Date.parse(row.expires)) ||
    !Number.isInteger(row.number) || ![row.port,row.alias,row.id,row.reader,row.version,row.name].every(text))
    throw new Error('Invalid task input');
  return row;
}

const runId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const identifier = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;
function runFields(task: string, run: RunKey) {
  if (!run || !text(run.run_id) || !runId.test(run.run_id) || !text(run.plan_id) || !identifier.test(run.plan_id) ||
    !counter(run.generation) || !counter(run.epoch) || !counter(run.version) || !counter(run.revision) || !run.revision)
    throw new Error('Refresh this run');
  return {p_task:task, p_run:run.run_id, p_generation:run.generation, p_epoch:run.epoch,
    p_version:run.version, p_plan:run.plan_id, p_revision:run.revision};
}

function boundInputs(raw: unknown, task: string): BoundInputs {
  if (!raw || typeof raw !== 'object' || Object.keys(raw).sort().join() !== 'ready,rows' ||
    !('rows' in raw) || !Array.isArray(raw.rows) || !('ready' in raw) || typeof raw.ready !== 'boolean')
    throw new Error('Run inputs unavailable');
  const seen = new Set<string>(), ids = new Set<string>();
  const rows = raw.rows.map((item: InputBinding) => {
    const row = binding(item,task);
    if (Object.keys(row).sort().join() !== 'alias,expires,id,name,number,port,reader,state,task,version' ||
      !runId.test(row.id) || !identifier.test(row.port) || !identifier.test(row.alias) ||
      row.number < 1 || seen.has(row.port) || ids.has(row.id)) throw new Error('Invalid run inputs');
    seen.add(row.port);
    ids.add(row.id);
    return row;
  });
  return {rows, ready:raw.ready && rows.length>0 && rows.every(row=>row.state==='Ready' && Date.parse(row.expires)>Date.now())};
}

/** An input reference never replaces the task's own admission or read grant. */
export function fileInputStore(task: string) {
  const owner = authOwner(), generation = authGeneration();
  async function session(withdraw = false) {
    const valid = () => owner && owner === authOwner() && generation === authGeneration() &&
      (withdraw || taskFilesOn()) && getMode() === 'live';
    if (!valid()) throw new Error('Task unavailable');
    const session = await getMoneyOwnerSession();
    if (!valid() || session.owner !== owner || !session.sessionId) throw new Error('Account changed');
    session.assertCurrent();
    return session;
  }

  async function access(id: string, phase: ReviewPhase | 'revoke', run?: string) {
    const auth = await session(phase === 'revoke');
    const {error, data} = await auth.client.rpc('workflow_input_access', {
      p_task:task, p_id:id, p_phase:phase, p_run:run ?? null,
    });
    auth.assertCurrent();
    if (error || data?.id !== id) throw new Error('Input unavailable');
    return binding(data, task);
  }

  async function runCall(name: 'workflow_input_bound' | 'workflow_input_resume', run: RunKey) {
    const fields = runFields(task,run);
    const auth = await session();
    const {data,error} = await auth.client.rpc(name,fields);
    auth.assertCurrent();
    if (error || owner!==authOwner() || generation!==authGeneration() || !taskFilesOn() || getMode()!=='live')
      throw new Error('Refresh this run');
    return data as unknown;
  }

  return {
    /** Metadata only. Read access still requires check(row,'read',runId) and Drive. */
    async bound(run: RunKey): Promise<BoundInputs> {
      return boundInputs(await runCall('workflow_input_bound',run),task);
    },
    /** Call once on explicit Resume. A missing receipt needs reconciliation, never automatic replay. */
    async resumeBound(run: RunKey): Promise<void> {
      if (await runCall('workflow_input_resume',run)!==true) throw new Error('Resume not confirmed');
    },
    async options(): Promise<FileOptions | null> {
      const auth = await session();
      const {data, error} = await auth.client.rpc('workflow_input_options',{p_task:task});
      auth.assertCurrent();
      if (error || !data || !Array.isArray(data.files) || !text(data.reader) ||
        !(Date.parse(data.until) > Date.now()) ||
        !data.files.every((item: FileChoice) => text(item?.ref) && text(item.name) && text(item.manager) &&
          Number.isInteger(item.version) && text(item.mime) && Number.isSafeInteger(item.size) &&
          typeof item.admitted === 'boolean' && Number.isFinite(Date.parse(item.expires)))) return null;
      return data;
    },
    async draft(context: InputContext): Promise<InputBinding[]> {
      const auth = await session();
      const {data, error} = await auth.client.rpc('workflow_input_draft', {
        p_task:task,p_draft:context.draft,p_plan:context.plan,p_revision:context.revision
      });
      auth.assertCurrent();
      if (error || !Array.isArray(data)) throw new Error('Missing draft');
      return data.map(row => binding(row,task));
    },
    async bind(context: InputContext, request: BindingRequest): Promise<InputBinding> {
      if (task !== context.task) throw new Error('Task changed');
      const auth = await session();
      const valid=()=>{
        auth.assertCurrent();
        if(!taskFilesOn() || request.current && !request.current()) throw new Error('Pick again');
      };
      valid();
      const file = request.selection;
      const offer = file instanceof File ? {
        name: file.name, size: file.size, mime: file.type, sha256: await sha256Hex(await file.arrayBuffer()),
      } : null;
      valid();
      const {data,error} = await auth.client.rpc('workflow_input_bind',{
        p_task:task, p_id:request.id, p_draft:context.draft, p_read:request.read,
        p_mapping:{plan:context.plan, revision:context.revision, port:request.port, alias:request.alias, kind:request.kind},
        p_version:'ref' in file ? file.ref : null, p_offer:offer,
      });
      valid();
      if (error || data?.binding?.id !== request.id) throw new Error('Input refused');
      const row = binding(data.binding,task);
      if (data.staging !== null) {
        const target = data.staging;
        if (!(file instanceof File) || !text(target) || !/^staging\/[A-Za-z0-9_-]+\/[a-f0-9]{32}\/[a-f0-9]{32}$/.test(target)
          || target.split('/')[1] !== task || row.state !== 'Waiting for manager') throw new Error('Unconfirmed offer');
        valid();
        const upload = await auth.client.storage.from('drive-workspace').upload(target,file,{upsert:false,contentType:file.type});
        valid();
        if (upload.error) throw new Error('Unconfirmed upload');
      }
      return row;
    },
    async open(): Promise<OpenInput[]> {
      const auth = await session(true);
      const {data, error} = await auth.client.rpc('workflow_input_open',{p_task:task});
      auth.assertCurrent();
      if (error || !Array.isArray(data) || !data.every((row: OpenInput) => row &&
        [row.id,row.port,row.name,row.reader].every(text) && Number.isInteger(row.number) &&
        typeof row.allowed === 'boolean' && (row.run === null || text(row.run)) &&
        Number.isFinite(Date.parse(row.expires)))) throw new Error('Inputs unavailable');
      return data;
    },
    /** Resolves only after the server confirms that the input and its read grants ended. */
    async revoke(row: Pick<InputBinding,'id'>): Promise<InputBinding> {
      const ended = await access(row.id,'revoke');
      if (ended.state !== 'Expired — choose again' && ended.state !== 'Replaced — review again')
        throw new Error('Revoke not confirmed');
      return ended;
    },
    check: (row: InputBinding, phase: ReviewPhase, run?: string) =>
      inspectInput(row,{task,binding:row.id,version:row.version,phase,run}, () => access(row.id,phase,run)),
  };
}
