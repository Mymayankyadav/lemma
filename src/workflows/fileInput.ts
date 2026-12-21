import type {PlanPort, PlanResource} from '../contracts';

export type AccessState = 'Ready' | 'Waiting for manager' | 'Waiting for read access' |
  'Expired — choose again' | 'Replaced — review again';
export type FileChoice = {
  ref: string;
  version: number;
  name: string;
  mime: string;
  size: number;
  expires: string;
  admitted: boolean;
  manager: string;
};
export type InputBinding = {
  id: string; task: string; alias: string; port: string; version: string; expires: string;
  state: AccessState; reader: string; name: string; number: number;
};
export type ReviewPhase = 'preview' | 'launch' | 'resume' | 'read';
export interface AccessRequest {
  task: string;
  binding: string;
  version: string;
  phase: ReviewPhase;
  run?: string;
}
export const inputStates: readonly AccessState[] = [
  'Ready', 'Waiting for manager', 'Waiting for read access', 'Expired — choose again', 'Replaced — review again',
];

export function fileIssue(port: PlanPort, file: Pick<FileChoice,'mime' | 'size'>) {
  if (!Number.isSafeInteger(file.size) || file.size <= 0 || file.size > 20 * 1024 * 1024)
    return 'Choose a nonempty file up to 20 MB';
  if (port.value_type === 'capture') return /^image\/(jpeg|png|webp)$/.test(file.mime) ? '' : 'Needs an image';
  if (port.value_type === 'document') return ['application/pdf','text/plain'].includes(file.mime) ? '' : 'Needs a PDF or text file';
  return 'This input does not accept files';
}

export function fileAliases(port: PlanPort, resources: readonly PlanResource[]) {
  return resources.filter(r => r.kind === 'file' &&
    r.ports.some(p => p.value_type === port.value_type && p.unit === port.unit));
}

/** All four phases ask the server. A preview returns no readable object and
 * a second run cannot inherit the first run's approval. */
export async function inspectInput(
  row: InputBinding, request: AccessRequest,
  check: (request: AccessRequest) => Promise<InputBinding>, now: () => number = Date.now,
): Promise<AccessState> {
  if (request.task !== row.task || request.binding !== row.id || request.version !== row.version)
    return 'Replaced — review again';
  if (! (Date.parse(row.expires) > now()) || (request.phase !== 'preview' && !request.run))
    return 'Expired — choose again';
  const current = await check(request);
  if (current.task !== row.task || current.id !== row.id || current.version !== row.version ||
    current.alias !== row.alias || current.port !== row.port || current.reader !== row.reader)
    return 'Replaced — review again';
  if (!(Date.parse(current.expires) > now()) || !inputStates.includes(current.state)) return 'Expired — choose again';
  return current.state;
}
