import {authOwner} from '../../../data/authBoundary';
import {getMode} from '../../../data/mode';
import {getQuickCaptureApi} from '../../../data/quick-captures';
import {QUICK_CAPTURE_BUCKET} from '../../../data/quick-captures/model';
import {recentSession} from '../../../ui/v7/recentScope';

/** A file can be read only through an open capture in the current owner's session. */
export async function readNoteFile(captureId:string,fileId:string,session=recentSession()):Promise<Blob>{
  const current=()=>{if(recentSession()!==session)throw Error('Reopen your notes.');};
  current();
  const capture=await getQuickCaptureApi().read?.(captureId);
  current();
  const file=capture?.status==='open'&&capture.attachments.find(item=>item.id===fileId);
  if(!file)throw Error('This file is no longer in the note.');
  if(getMode()!=='live')throw Error('This example has no stored file.');
  const owner=authOwner();
  if(!owner)throw Error('Sign in again to open this file.');
  const {liveClient}=await import('../../../data/live/client');
  current();
  const {data,error}=await liveClient().storage.from(QUICK_CAPTURE_BUCKET).download(owner+'/'+file.id);
  current();
  if(authOwner()!==owner||error||!data)throw Error('The file could not be opened. Try again.');
  if(data.size!==file.bytes)throw Error('This file changed. Open the note again.');
  return data;
}
