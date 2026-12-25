// N303 (Owner): quick captures. Text, photos and files saved as they are; an agent sorts them later through the MCP.
export type QuickCaptureStatus='open'|'done'|'dismissed';
export interface QuickCaptureFile{id:string;name:string;mime:string;bytes:number}
export interface QuickCapture{
 id:string;body:string;attachments:QuickCaptureFile[];status:QuickCaptureStatus;outcome:string|null;
 resolvedAt:string|null;version:number;createdAt:string;
}
/** A file chosen in the drawer, before it is uploaded. */
export interface QuickCaptureDraftFile{id:string;file:Blob;name:string}
export type CreateReceipt = Pick<QuickCapture,'id'|'version'|'createdAt'>;
export type CaptureStatusReceipt=Pick<QuickCapture,'id'|'version'|'resolvedAt'>&{status:'open'|'dismissed'};
export type CaptureUndo = 'removed'|'changed'|'cleanup';
export type QuickCapturePageQuery=import('../notePaging').NotePageQuery;
export type QuickCapturePage={items:QuickCapture[];total:number;nextCursor:string|null};
export interface QuickCaptureApi{
 readonly mode:'demo'|'live';
 /** Upload the files, then save the capture. Retrying with the same id and files is safe. */
 save(input:{id:string;body:string;files:readonly QuickCaptureDraftFile[]}):Promise<QuickCapture>;
 /** The newest captures still waiting to be sorted. */
 listOpen(limit?:number):Promise<{items:QuickCapture[];total:number}>;
 /** Newest open notes by createdAt then id, both descending. The cursor belongs to one owner and search. */
 listOpenPage?(query?:QuickCapturePageQuery):Promise<QuickCapturePage>;
 /** Keep the body and all file claims. Reopen uses exactly the version returned by dismissal. */
 setDismissed?(id:string,expectedVersion:number,dismissed:boolean,operationId:string):Promise<CaptureStatusReceipt>;
 /** On opening Notes, discard only dismissals older than thirty days. */
 purgeDismissed?():Promise<number>;
 /** One capture in any state, or null once it is gone. */
 read?(id:string):Promise<QuickCapture|null>;
 /** Remove a capture and its files. Rejects if a file could not be removed yet; it stays pending for retryCleanup. */
 discard(id:string):Promise<void>;
 /** Conditional Undo is separate from the explicit discard action. Missing support fails closed. */
 undoCreate?(receipt:CreateReceipt):Promise<CaptureUndo>;
 /** Remove files left by an earlier discard whose Storage removal failed or whose reply was lost. Resolves to how many
  *  are still pending. */
 retryCleanup():Promise<number>;
}
export class QuickCaptureError extends Error{
 constructor(public readonly code:'invalid'|'unavailable',message:string){super(message);this.name='QuickCaptureError';}
}
