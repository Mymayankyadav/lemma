import {isNative} from '../../platform/native';
import {authOwner,onAccountChange} from '../authBoundary';
import type {LemmaNativePlugin, SharedItem, SharedReference} from '../../platform/bridge';
import {byteLimit, type Input, type Intake} from './intake';
import {quickCaptureName} from '../quick-captures/model';
import {bindShareSession} from '../../platform/share';
import {readDeviceSession} from '../deviceSession';
import {getMode} from '../mode';

const seen = new Set<string>();
onAccountChange(()=>seen.clear());
async function readLocal(descriptor: SharedReference) {
  if (!isNative() || location.origin !== 'https://localhost' || descriptor.size > byteLimit) throw Error('Pick again');
  const response = await fetch('/_lemma/selection', {
    headers:{'X-Lemma-Attachment':descriptor.transientRef}, cache:'no-store', credentials:'omit',
    mode:'same-origin', redirect:'error', signal:AbortSignal.timeout(30_000),
  });
  if (response.status !== 200 || !response.body) throw Error('Pick again');
  const reader = response.body.getReader(), parts: BlobPart[] = [];
  let total = 0;
  try {
    while (true) {
      const {done,value} = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > descriptor.size || total > byteLimit) throw Error('Pick again');
      parts.push(new Uint8Array(value));
    }
  } finally {await reader.cancel().catch(()=>undefined);}
  if (total !== descriptor.size) throw Error('Pick again');
  return new File(parts,quickCaptureName(descriptor.displayName,descriptor.declaredType),{type:descriptor.declaredType});
}

export function stageNative(intake: Intake, item: SharedItem, native: Pick<LemmaNativePlugin,'shareAck'>,
  session: string, current: ()=>boolean, picker=false, replace?: string) {
  const id = item.id;
  if (!current() || !id || !item.references?.length || seen.has(id)) return false;
  const refs = new Set<string>();
  const inputs: Input[] = [];
  for (const descriptor of item.references) {
    const transientRef = descriptor?.transientRef;
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(transientRef ?? '') || refs.has(transientRef) ||
        typeof descriptor.displayName !== 'string' || typeof descriptor.declaredType !== 'string') continue;
    refs.add(transientRef);
    inputs.push({
      displayName:descriptor.displayName, declaredType:descriptor.declaredType, size:descriptor.size,
      source:picker ? 'picker' : 'share',
      reason:descriptor.reason === 'too_large' ? 'Too large (over 50 MB)' :
        descriptor.reason === 'unsupported_type' ? 'Lemma cannot open this type' :
        descriptor.reason === 'unreadable' ? 'Could not read the file — pick again' :
        descriptor.accessState === 'ready' ? undefined :
        descriptor.accessState === 'expired' ? 'Pick again' : 'Could not read the file — pick again',
      read:async()=>{if (!current()) throw Error('Pick again'); return readLocal(descriptor);},
      release(used) {
        if (!current()) return;
        void native.shareAck({session,id,references:[{transientRef,disposition:used?'consumed':'discarded'}]})
          .catch(()=>seen.delete(id));
      },
    });
  }
  if (!inputs.length) return false;
  seen.add(id);
  if (picker) intake.add(inputs,replace); else intake.receive(inputs);
  intake.reportDropped(item.droppedCount);
  return true;
}
export async function pickNative(intake: Intake, replace?: string) {
  const saved = readDeviceSession();
  if (getMode()!=='live' || !saved || saved.ownerId!==authOwner()) throw Error('Sign in to choose files.');
  const current = bindShareSession();
  const {platformPort} = await import('../../platform/port');
  const native = await platformPort.native();
  const session = JSON.stringify([saved.ownerId,saved.sessionId]);
  if (!current() || !intake.current()) return;
  const {items} = await native.shareTake({session,fileIntake:true,picker:true});
  for (const item of items) if (current()) stageNative(intake,item,native,session,current,true,replace);
}
