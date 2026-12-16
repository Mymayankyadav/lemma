import type {readCaptureCounts} from '../../data/ai-inbox';

export type CaptureCounts=Awaited<ReturnType<typeof readCaptureCounts>>;

export function CaptureOutcome({counts}:{counts:CaptureCounts}){
 const {total,applied}=counts;
 if(!total)return null;
 return <small> · {total} {total===1?'request':'requests'} · {applied} applied</small>;
}
