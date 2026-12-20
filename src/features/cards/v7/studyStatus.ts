/** A settled read owns its data, even during a refresh or a failed refresh.
 * Do not turn the absence of a response into a successful empty list. */
export type StudyStatus='loading'|'empty'|'ready'|'error';
type ReadState={data?:unknown;isPending?:boolean;isError?:boolean};
export const queryWaiting=(query:ReadState)=>query.data===undefined&&!!query.isPending;
export const queryFailed=(query:ReadState)=>query.data===undefined&&!!query.isError;
export function studyStatus({pending,failed,empty}:{pending:boolean;failed:boolean;empty:boolean}):StudyStatus{
 return failed?'error':pending?'loading':empty?'empty':'ready';
}
