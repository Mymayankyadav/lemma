import {isFlagOn} from '../../flags';
import {authGeneration, authOwner} from '../authBoundary';
import {getMoneyOwnerSession} from '../money/session';
import {getMode} from '../mode';
import {sha256Hex} from '../live/source-backup';
import {inputStates, inspectInput, type FileChoice, type InputBinding, type ReviewPhase} from '../../workflows/fileInput';

export type InputContext = {task: string; draft: string; plan: string; revision: number; title: string};
export type FileOptions = {files: FileChoice[]; manager: string | null; reader: string; until: string};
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

  return {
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
    revoke: (row: InputBinding) => access(row.id,'revoke'),
    check: (row: InputBinding, phase: ReviewPhase, run?: string) =>
      inspectInput(row,{task,binding:row.id,version:row.version,phase,run}, () => access(row.id,phase,run)),
  };
}
