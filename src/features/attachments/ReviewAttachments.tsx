import {useLayoutEffect,useRef,useState,type ComponentProps} from 'react';
import type {Intake} from '../../data/attachments/intake';
import {stageReview} from '../../data/attachments/fileReview';
import {evidenceOn,imageAllowed,stageScreenshot} from '../../data/money/evidence';
import {taskFilesOn} from '../../data/workflows/fileInputs';
import {isFlagOn} from '../../flags';
import {holdMoneyShare} from '../../platform/share';
import {AttachmentRow,registerFileDestination,type DestinationHandler} from './AttachmentRow';

type Props=ComponentProps<typeof AttachmentRow>;
type Target='newPath'|'workflowInput'|'payment'|'balance';
const owners=new Map<Intake,()=>Props>();
const handlers=new Map<Target,()=>void>();
function review(target:Target):DestinationHandler {
  return async(draft,refs,revision)=>{
    const owner=owners.get(draft);
    const allowed=()=>owner && owners.get(draft)===owner && !owner().disabled && owner().onNavigate &&
      draft.current() && draft.get().revision===revision && isFlagOn('fileIntake') &&
      (target==='newPath' || (target==='workflowInput'?taskFilesOn():evidenceOn()&&!owner().locked));
    if (!owner || !allowed()) return;
    const files=await draft.resolve(target,revision,refs);
    if (!allowed()) return;
    let path:string;
    if (target==='newPath'||target==='workflowInput') {
      stageReview(target,draft,revision,files);
      path=target==='newPath'?'/projects/new':'/life?section=workflows';
    } else if (files.length===1 && imageAllowed(files[0])) {
      path=stageScreenshot(files[0],target,'/money/share',()=>holdMoneyShare(files),
        ()=>draft.current() && draft.get().revision===revision);
    } else {
      // Keep the batch intact. Money asks which image to review.
      holdMoneyShare(files);
      path='/money/share';
    }
    owner().onNavigate?.(path);
  };
}

/** One registration per destination. StrictMode and a second open surface
 * use the actual draft to select the right owner and Search snapshot. */
export function ReviewAttachments(props:Props) {
  const latest=useRef(props);
  latest.current=props;
  const [,refresh]=useState(0);
  useLayoutEffect(()=>{
    const owner=()=>latest.current;
    owners.set(props.draft,owner);
    const active:Target[]=['newPath'];
    if (taskFilesOn()) active.push('workflowInput');
    if (evidenceOn()) active.push('payment','balance');
    for (const target of active) {
      if (!handlers.has(target)) handlers.set(target,registerFileDestination(target,review(target)));
    }
    refresh(n=>n+1);
    return ()=>{
      if (owners.get(props.draft)===owner) owners.delete(props.draft);
      if (!owners.size) {handlers.forEach(unregister=>unregister());handlers.clear();}
    };
  },[props.draft]);
  return <AttachmentRow {...props}/>;
}
