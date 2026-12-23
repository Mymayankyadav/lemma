import type { Settings, Style, Subject, HomeSummary, ProjectSummary, ProjectDetail, Project, ProjectDeletion, ProjectDeletePreview, NewProjectInput, CheckpointDetail, IngestProgress, Source, TranscribedSourcePage, SourceTranscriptionStat, SessionSummary, SessionDetail, Proposal, DeckNode, QueueFilter, ReviewItem, RecordReviewInput, CardState, CardRow, CardSearchFilters, CardSearchPage, CardDetail, CardHistoryPage, CardCommentsPage, NoteType, NoteKind, NoteStatus, CardComment, AtlasGraph, InsightData, Rating, PlanRevision, NewProjectDraftInput, PushDevice, SentNotification, NotifyHold, NotifyPreviewRow } from './types'

export type LemmaErrorCode = 'not_found' | 'invalid' | 'conflict' | 'offline' | 'auth' | 'server' | 'not_implemented'
export class LemmaError extends Error {
 readonly code: LemmaErrorCode
 constructor(code: LemmaErrorCode, message: string) { super(message); this.name = 'LemmaError'; this.code = code }
}
export class BackupTooLargeError extends Error {
 constructor() { super('The backup exceeds the requested size limit'); this.name = 'BackupTooLargeError' }
}
export function notImplemented(name: string): LemmaError { return new LemmaError('not_implemented', `${name} is not implemented yet`) }
export type SettingsPatch = Partial<Omit<Settings, 'connectorUrl' | 'connectorLastSeenAt' | 'connectorLastClient'>>
export type StylePatch = Partial<Pick<Style, 'name' | 'instructions'>>
export type CreateSubjectInput = Pick<Subject, 'name' | 'glyph' | 'hue'>
export type ProjectPatch = Partial<Pick<Project, 'title' | 'goal' | 'style' | 'status' | 'subjectId' | 'pinned' | 'deadlineAt' | 'lastStudyOn' | 'timeConfirmed'>>
export type SubjectPatch = Partial<Pick<Subject, 'name' | 'glyph' | 'position'>>
export type SourcePatch = Partial<Pick<Source, 'title' | 'kind'>>
export interface ProposalEdit { front?: string; back?: string; type?: NoteType; kind?: NoteKind }
export interface CreateNoteInput { projectSlug: string; front: string; back: string; type: NoteType; kind: NoteKind; checkpointCode?: string; operationId?:string }
export type NotePatch = Partial<Pick<CardDetail['note'], 'front' | 'back' | 'type' | 'kind' | 'tags'>>
export interface NoteStatusGuard {
 noteId:string
 ownerId:string|null
 generation:number
 expectedStatus:NoteStatus
 expectedVersion?:number
}
export type NoteCommentGuard=Pick<NoteStatusGuard,'noteId'|'ownerId'|'generation'>
/** N223: Today is one study day (Progress fetched seven and showed a week's tutor sessions as today's). */
export type InsightDays = 1 | 7 | 30 | 90
export interface ReviewLogEntry { cardId: string; reviewedAt: string; rating: Rating }
/** N105.2: only the audited owner command changes the concept graph. */
export type ConceptLinkKind = 'prereq' | 'related'
/** Alias used by the v6 Atlas editor and demo command helper. */
export type AtlasLinkKind = ConceptLinkKind
export interface NewAtlasConcept {
 subjectId:string;name:string;blurb?:string|null;parentId?:string|null;slug?:string
}
export interface AtlasConceptPatch {name?:string;blurb?:string|null}
export interface AtlasMergeImpact {
 childConcepts:number;incomingPrerequisites:number;outgoingPrerequisites:number;
 relatedConcepts:number;notesAndCards:number;checkpointRefs:number;
 misconceptions?:number;practiceTopics?:number
}
export interface AtlasMutationResult {
 status:'ok';actionNo:number|null;
 changed:{resource:string;id:string;version?:number}[];
 concept:{id:string;version:number;name?:string;slug?:string};
 impact?:AtlasMergeImpact;mergedId?:string
}
export interface AtlasMergePreview {
 status:'ok';actionNo:null;changed:[];
 sourceVersion:number;keepVersion:number;impact:AtlasMergeImpact;
 mergeAllowed?:boolean;protectedDependencies?:Record<string,number>
}
export interface LemmaApi {
 getNextStudyDue?():Promise<{day:string;count:number}|null>
 getStudyTargetDue?(target:import('./review-target').ReviewDomainTarget):Promise<number>
 getReviewTargetItems?(target:import('./review-target').ReviewDomainTarget):Promise<ReviewItem[]>
 getReviewTargetLabel?(target:import('./review-target').ReviewDomainTarget):Promise<string|undefined>
 createFirstCard?(input:import('./types').FirstStudyCardInput):Promise<import('./types').FirstStudyCardReceipt>
 getAdaptiveData(now?:Date): Promise<import('./adaptive/contract').AdaptiveData>
 readonly mode: 'live' | 'demo'
 /** Read the signed-in owner, or null. */
 getAuth(): Promise<{ id: string; email: string } | null>
 /** Start Google OAuth. */
 signIn(): Promise<void>
 /** End the owner session. */
 signOut(): Promise<void>
 /** Initialize owner settings and styles idempotently. */
 bootstrap(): Promise<Settings>
 /** Read owner settings. */
 getSettings(): Promise<Settings>
 /** Update editable settings only. */
 updateSettings(patch: SettingsPatch): Promise<Settings>
 /** List the owner's registered and removed push devices. */
 listPushDevices(): Promise<PushDevice[]>
 /** Register or re-enable a subscription, preserving its row identity. */
 addPushDevice(input:{endpoint:string;p256dh:string;auth:string;label:string;platform:PushDevice['platform']}):Promise<PushDevice>
 /** Rename one registered device. */
 renamePushDevice(id:string,label:string):Promise<PushDevice>
 /** Soft-disable one registered device. */
 removePushDevice(id:string):Promise<PushDevice>
 /** Re-enable the same device row, subject to the 10-device cap. */
 restorePushDevice(id:string):Promise<PushDevice>
 /** Presence ping, at most once a minute from the UI. */
 touchPushDevice(endpoint:string):Promise<void>
 /** Read the 20 most recent notification records. */
 listRecentNotifications():Promise<SentNotification[]>
 /** Read active holds for the owner. */
 listNotifyHolds():Promise<NotifyHold[]>
 /** Clear a single reminder hold. */
 clearNotifyHold(scope:string):Promise<void>
 /** Send a test notification to an owner's device. */
 sendTestNotification(deviceId:string):Promise<void>
 /** Preview upcoming reminders without sending or writing. */
 previewNotifications():Promise<NotifyPreviewRow[]>
 /** Rotate the connector secret and invalidate its previous URL. */
 rotateConnectorSecret(): Promise<Settings>
 /** List teaching styles. */
 listStyles(): Promise<Style[]>
 /** Edit teaching style name or instructions. */
 updateStyle(key: string, patch: StylePatch): Promise<Style>
 /** Read the resume target, due counts and projects. */
 getHome(): Promise<HomeSummary>
 /** Count scheduled active cards by study day, today through six days ahead. */
 getReviewForecast(): Promise<{day: string; due: number}[]>
 /** Review hub only: fourteen study days split by path, without changing Today's RPC. */
 getPathReviewForecast(): Promise<import('./path-review-forecast').PathReviewForecastDay[]>
 /** List subjects in position order. */
 listSubjects(): Promise<Subject[]>
 /** Create a subject. */
 createSubject(input: CreateSubjectInput): Promise<Subject>
 /** v3: rename, change glyph, or reorder an owner's subject. */
 updateSubject(id: string, patch: SubjectPatch): Promise<Subject>
 /** v3: merge one owner subject into another, preserving references and audit. */
 mergeSubjects(sourceId: string, targetId: string): Promise<void>
 /** List projects by latest activity. */
 listProjects(): Promise<ProjectSummary[]>
 /** N299: the owner's archived paths and paths in Deleted (with `deletion`), for the Paths library's filters. */
 listArchivedProjects(): Promise<ProjectSummary[]>
 /** N299: what deleting a path removes, for its confirmation. */
 getProjectDeletePreview(id: string): Promise<ProjectDeletePreview>
 /** N299: move a path to Deleted for 7 days; `confirmTitle` must be its exact title. */
 trashProject(id: string, confirmTitle: string): Promise<ProjectDeletion>
 /** N299: bring a path back from Deleted with the status it had. */
 restoreDeletedProject(id: string): Promise<Project>
 /** N299: erase a path in Deleted now: every row about it and its concepts; then remove its files. `filesPending`
  *  counts the owner's files Storage has not yet confirmed removed (they are retried by removeDeletedPathFiles). */
 purgeProject(id: string): Promise<{ filesPending: number }>
 /** N299: erase up to one batch of the owner's paths whose 7 days in Deleted are over; `remaining` are still due. */
 purgeExpiredProjects(): Promise<{ purged: number; remaining: number }>
 /** N299: remove purged paths' files with Storage and acknowledge each removal; returns how many are still pending. */
 removeDeletedPathFiles(): Promise<number>
 /** Read a project including proposed checkpoints. */
 getProject(slug: string): Promise<ProjectDetail>
 /** Create a project with a collision-safe slug. */
 createProject(input: NewProjectInput): Promise<Project>
 /** v3: create a project with only a title; sources may be appended afterward. */
 createProjectDraft(input: NewProjectDraftInput): Promise<Project>
 /** Edit a project. */
 updateProject(id: string, patch: ProjectPatch): Promise<Project>
 /** v3: list approved plan revisions newest-first. */
 listPlanRevisions(slug: string): Promise<PlanRevision[]>
 /** Read checkpoint details and recent events. */
 getCheckpoint(slug: string, code: string): Promise<CheckpointDetail>
 /** Extract and upload a PDF source with progress. */
 addSource(projectId: string, file: File, onProgress: (progress: IngestProgress) => void): Promise<Source>
 /** v3: rename or reclassify one source with owner-scoped auditing. */
 updateSource(id: string, patch: SourcePatch): Promise<Source>
 /** Delete a source, its extracted pages and stored PDF. */
 deleteSource(id: string): Promise<void>
 /** Get transcription counts without loading whole page text. */
 getSourceTranscriptionStats(projectId:string):Promise<SourceTranscriptionStat[]>
 /** A bounded title, short-name or filename search across the owner's active paths. */
 searchSources(query:string):Promise<import('./source-search').SourceSearchRow[]>
 /** Load exactly one PDF page rather than all pages of a long scan. */
 getSourcePage(sourceId:string,page:number):Promise<TranscribedSourcePage|null>
 /** Export reads all transcribed pages only when the owner explicitly requests a download. */
 getTranscribedPagesForExport(sourceId:string):Promise<TranscribedSourcePage[]>
 /** Owner edits or verifies a transcribed page (changes are logged for undo). */
 updateSourcePage(sourceId:string,page:number,patch:{body?:string;confidence?:'high'|'check'}):Promise<TranscribedSourcePage>
 /** Short-lived URL for the owner's original PDF, when present. */
 getSourcePdfUrl(sourceId:string):Promise<string|null>
 /** List sessions, optionally for one project. */
 listSessions(slug?: string): Promise<SessionSummary[]>
 /** Read a session record. */
 getSession(slug: string, number: number): Promise<SessionDetail>
 /** List pending proposals oldest first. */
 listProposals(): Promise<Proposal[]>
 /** Read a proposal of any status. */
 getProposal(id: string): Promise<Proposal>
 /** Apply a pending proposal atomically. */
 approveProposal(id: string, edit?: ProposalEdit): Promise<void>
 /** Reject a pending proposal. */
 rejectProposal(id: string): Promise<void>
 /** Approve pending card proposals in order. */
 approveAllCards(): Promise<number>
 /** Read the deck tree with daily-limit due counts. */
 getDeckTree(): Promise<DeckNode[]>
 /** Read the filtered due set with daily limits applied. */
 getReviewItems(filter: QueueFilter): Promise<ReviewItem[]>
 /** Record a review and its browser-computed next state. */
 recordReview(input: RecordReviewInput): Promise<{ reviewId: number }>
 /** Undo the newest answer for a card. */
 undoReview(reviewId: number): Promise<CardState>
 /** Change the next review instant of one note variant without changing FSRS history. */
 rescheduleCard(noteNo:number,ordinal:number,due:string):Promise<void>
 /** Return one note variant to the new-card state without deleting review history. */
 resetCard(noteNo:number,ordinal:number):Promise<void>
 /** Search up to 100 cards by front or back. */
 searchCards(query: string, slug?: string): Promise<CardRow[]>
 /** Search a single 50-row page with server-side filters and a continuation offset. */
 searchCardsPage(filter: CardSearchFilters): Promise<CardSearchPage>
 /** Read one saved review card. Live admission stays in the run-start command. */
 getExactReviewCard?(cardId:string, demoAdmission?:boolean): Promise<ReviewItem|null>
 /** Read note content, scheduling, history and comments. */
 getCard(noteNo: number): Promise<CardDetail>
 /** Read the next 20 owner-scoped reviews of one note, newest first. */
 getCardHistoryPage(noteNo: number, cursor?: string): Promise<CardHistoryPage>
 /** Read the next 20 owner-scoped comments of one note, newest first. */
 getCardCommentsPage(noteNo: number, cursor?: string): Promise<CardCommentsPage>
 /** Create an owner-authored note without approval. */
 createNote(input: CreateNoteInput): Promise<{ noteNo: number }>
 /** Edit the version actually opened in the editor and reconcile card ordinals. Live writes require that snapshot. */
 updateNote(noteNo: number, patch: NotePatch, expectedVersion?:number, expectedNoteId?:string): Promise<void>
 /** Activate, suspend or soft-delete a note. */
 setNoteStatus(noteNo: number, status: NoteStatus, guard?: NoteStatusGuard): Promise<void>
 /** Leave a note for the tutor. */
 addComment(noteNo: number, body: string, guard?: NoteCommentGuard): Promise<CardComment>
 /** Dismiss a tutor comment. */
 dismissComment(no: number): Promise<void>
 /** Mark a misconception resolved. */
 resolveMisconception(id: string): Promise<void>
 /** Read concepts and their knowledge links. */
 getAtlas(): Promise<AtlasGraph>
 /** Save a concept position in the Atlas. */
 pinConcept(id: string, x: number | null, y: number | null): Promise<void>
 /** Server-owned version for the exact concept; never guess from an old render. */
 getConceptVersion(id:string):Promise<number>
 createConcept(input:NewAtlasConcept):Promise<AtlasMutationResult>
 updateConcept(id:string,expectedVersion:number,patch:AtlasConceptPatch):Promise<AtlasMutationResult>
 reparentConcept(id:string,expectedVersion:number,parentId:string|null):Promise<AtlasMutationResult>
 linkConcept(id:string,expectedVersion:number,otherId:string,kind:ConceptLinkKind):Promise<AtlasMutationResult>
 unlinkConcept(id:string,expectedVersion:number,otherId:string,kind:ConceptLinkKind):Promise<AtlasMutationResult>
 previewConceptMerge(id:string,keepId:string):Promise<AtlasMergePreview>
 mergeConcept(id:string,expectedVersion:number,keepId:string,keepVersion:number):Promise<AtlasMutationResult>
 /** Read non-undone reviews for the FSRS optimizer. */
 getReviewLog(): Promise<ReviewLogEntry[]>
 /** Only the live, non-undone grade receipts linked to a durable run. */
 getRunReviewGrades(ids: readonly number[]): Promise<Pick<InsightData['reviews'][number], 'rating' | 'durationMs'>[]>
 /** Median of positive answer times up to ten minutes in the owner's study window. */
 getMedianAnswerMs(start: string, end: string): Promise<number | null>
 /** Exact count of non-undone reviews from start (inclusive) to end (exclusive). */
 getReviewCountInRange(start:string,end:string): Promise<number>
 /** Read raw insight rows for the selected period. */
 getInsightData(days: InsightDays): Promise<InsightData>
 /** Export every owner record from registered undo tables, with a count and schema manifest.
  * Fails closed when the owner-authorized registry read endpoint is unavailable. */
 exportAll(options?: {maxBytes:number}): Promise<Blob>
}
