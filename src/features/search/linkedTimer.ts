import {onAccountChange} from '../../data/authBoundary';
import {recentSession} from '../../ui/v7/recentScope';
import type {StartedTimer} from './commands/startTimer';

let last:{session:string;timer:StartedTimer;announced:boolean}|undefined;
onAccountChange(()=>{last=undefined;});

/** A receipt is transient. It cannot confer permission after remount, sign-out or a version change. */
export function rememberLinked(timer:StartedTimer) {
  last={session:recentSession(),timer,announced:false};
}
export function linkedReceipt(checkpointId:string) {
  return last?.session===recentSession()&&last.timer.record.checkpointId===checkpointId?last:undefined;
}
