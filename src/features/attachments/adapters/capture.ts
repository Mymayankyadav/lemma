import type {Intake} from '../../../data/attachments/intake';
import {propose} from '../../../data/attachments/intake';
import {quickCaptureName} from '../../../data/quick-captures/model';
import type {QuickCaptureDraftFile} from '../../../data/quick-captures/contract';

/** The only conversion of selection references into Quick Capture files. */
export async function captureFiles(draft:Intake,revision:number,ids:readonly string[]):Promise<QuickCaptureDraftFile[]> {
  const {acceptedRefs,rejected}=propose(draft.get().items,'capture');
  if(rejected.length||ids.length!==acceptedRefs.length||draft.get().revision!==revision||!draft.current())throw Error('Check the selected files.');
  if(!ids.length)return [];
  const files=await draft.resolve('capture',revision,acceptedRefs);
  if(!draft.current()||draft.get().revision!==revision)throw Error('Pick again');
  return files.map((file,index)=>({file,id:ids[index],name:quickCaptureName(file.name,file.type)}));
}
