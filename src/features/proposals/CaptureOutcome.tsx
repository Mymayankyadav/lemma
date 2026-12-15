import {useCaptureCounts} from './useAiInbox';

export function CaptureOutcome({id}:{id:string}){
 const query=useCaptureCounts(id);
 if(!query.isSuccess||!query.data.total)return null;
 const {total,applied}=query.data;
 return <small> · {total} {total===1?'request':'requests'} · {applied} applied</small>;
}
