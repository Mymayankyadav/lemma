import type {TutorComposerDraft,TutorContextSelection,TutorTurn} from './turn-model'
import type {QuestionnaireAnswers,TutorQuestionnaire} from '../../../supabase/functions/_shared/tutor-questionnaire'
import type {TutorAnswerAid} from '../../../supabase/functions/_shared/tutor-answer-aids'
import type {TutorAcceptedSpan} from '../../../supabase/functions/_shared/tutor-answer'

type PendingTurn=Extract<TutorTurn,{status:'awaiting-tutor'}>
type CompletedTurn=Extract<TutorTurn,{status:'completed'}>
type SavedReply=Omit<CompletedTurn['finalReply'],'suggestions'> & {nextQuestion?:string;suggestions:readonly {
  intentId:string;summary:string;status:string;proposalId?:string;kind?:string
}[]}

export type SavedTutorTurn=(
 | (PendingTurn & {claimExpiresAt?:string})
 | (Omit<PendingTurn,'status'> & {status:'cancelled'})
 | (Omit<CompletedTurn,'finalReply'> & {finalReply:SavedReply})
) & {questionDeleted?:true;replyDeleted?:true}

export type ConnectorDelivery={turnId:string;grantId:string;expiresAt:string;reference:string}

export type ConnectorSubmission=
 | {kind:'submitted';turnId:string;delivery?:ConnectorDelivery}
 | {kind:'turn-pending'}

export type TutorMessageRef={id:string;kind:'question'|'reply'|'followup'}
export const tutorMessageKey=({kind,id}:TutorMessageRef)=>kind+':'+id
export function withTutorMessageDeletions(turns:readonly SavedTutorTurn[],removed:ReadonlySet<string>):readonly SavedTutorTurn[] {
 if(!removed.size)return turns
 return turns.map(turn=>{
  const questionDeleted=turn.questionDeleted||removed.has(tutorMessageKey({kind:'question',id:turn.id}))||undefined
  const replyDeleted=turn.replyDeleted||(turn.status==='completed'&&removed.has(tutorMessageKey({kind:'reply',id:turn.finalReply.messageId})))||undefined
  return {...turn,questionDeleted,replyDeleted}
 })
}

export type TutorThreadView={
 head:{threadId:string|null;lastSequence:number;pendingTurnId:string|null}
 turns:readonly SavedTutorTurn[]
 recoveredDrafts:readonly {turnId:string;messageId:string;body:string;draftId?:string}[]
 offline?:boolean
 listenerSeenAt?:string | null
 confirmedAt?:string
 readAt?:string
 before?:number|null
 canSubmit?:boolean
 canConnect?:boolean
 connectorDelivery?:ConnectorDelivery
 reconciled?:readonly {operationId:string;operation:string;status:string;text:string;turnId?:string;localExcerpt?:string;source?:TutorContextSelection;acceptedSpans?:readonly TutorAcceptedSpan[];attachments?:TutorComposerDraft['attachments']}[]
 /** Durable image acknowledgements must not replay ordinary composer-draft cleanup. */
 imageReceipts?:TutorThreadView['reconciled']
 outbox?:readonly {operationId:string;operation:string;text:string;turnId?:string;localExcerpt?:string;source?:TutorContextSelection;acceptedSpans?:readonly TutorAcceptedSpan[];attachments?:TutorComposerDraft['attachments']}[]
}
export type ManualTutor={
 close:()=>void
 /** The last confirmed page for this account and checkpoint, for display while resume runs. */
 readSaved?:()=>TutorThreadView|undefined
 /** Retire a durable start receipt only after its local image cleanup commits. */
 acknowledgeImages?:(operationId:string)=>void
 resume:(before?:number,reconcile?:boolean,connectorUrl?:string)=>Promise<TutorThreadView>
 submit:(id:string,draft:TutorComposerDraft,sequence:number)=>Promise<{kind:string}>
 submitToConnector?:(id:string,draft:TutorComposerDraft,sequence:number,connectorUrl:string)=>Promise<ConnectorSubmission>
 connectTurn?:(turnId:string,version:number,connectorUrl:string)=>Promise<ConnectorDelivery>
 confirmImport:(turnId:string,version:number,messageId:string,body:string)=>Promise<{kind:string}>
 previewSource?:(page:number)=>Promise<TutorContextSelection>
 retry?:(operationId:string)=>Promise<string>
 issueGrant?:(turnId:string,version:number)=>Promise<{token:string;endpoint:string;grantId:string}>
 revokeGrant?:(turnId:string,version:number,grantId:string)=>Promise<void>
 stopGrants?:(turnId:string,version:number)=>Promise<void>
 cancel?:(turnId:string,version:number)=>Promise<void>
 proposeCard?:(turnId:string,version:number,front:string,back:string)=>Promise<void>
 deleteMessages?:(messages:readonly TutorMessageRef[])=>Promise<void>
 /** N228: the tutor's quick questionnaires on this thread, and the learner's answers to them. */
 questionnaires?:TutorQuestionnaireApi
 /** N228: more messages on the turn that is waiting for the tutor. */
 followups?:TutorFollowUpApi
 /** N234: the answer aids the tutor set on its replies (wording, terms, symbols, withheld terms). */
 answerAids?:TutorAnswerAidApi
}
export type TutorAnswerAidApi={list:()=>Promise<readonly TutorAnswerAid[]>}
export type TutorFollowUp={id:string;turnId:string;body:string;createdAt:string;seen:boolean}
export type TutorFollowUpApi={
 list:()=>Promise<readonly TutorFollowUp[]>
 /** messageId is the message's own id: a retry is the same message. */
 add:(turnId:string,messageId:string,body:string)=>Promise<TutorFollowUp>
}
export type QuestionnaireSave={status:'saved'|'submitted'|'conflict';questionnaire:TutorQuestionnaire}
export type TutorQuestionnaireApi={
 list:()=>Promise<readonly TutorQuestionnaire[]>
 /** answers null only marks it opened. expectedVersion is the version the answers were based on (0 before any save). */
 save:(id:string,expectedVersion:number,answers:QuestionnaireAnswers|null,submit:boolean)=>Promise<QuestionnaireSave>
}
