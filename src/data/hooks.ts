import {onAccountChange,authGeneration,authSignedOut} from './authBoundary';
import {readDeviceSession} from './deviceSession'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { subscribeOwnerChanges, clearOwnerChangesCursor } from './sync'
import {invalidateAfterWrite} from './sync/keys'
import {LemmaError,type LemmaApi,type NoteStatusGuard,type NoteCommentGuard} from './api'
import { getApi } from './index'
import {getMode} from './mode'
import {currentEffectiveShell,isFlagOn} from '../flags'
import type {HomeSummary,TranscribedSourcePage} from './types'
import {activeFocusKey} from './study/activeFocusKey'
import {authOwner} from './authBoundary'
import {isLifeWorkspaceLaunch,lifeWorkspaceBoot} from '../features/home/v7/lifeWorkspaceBoot'
const queryDefaults = { enabled:()=>!authSignedOut(), staleTime: 30_000, refetchOnWindowFocus: true }
export function useHome(...args: Parameters<LemmaApi['getHome']>) {
 const client = useQueryClient()
 const route = typeof location === 'undefined' ? '' : location.hash.slice(1).split('?',1)[0]
 const compact = (route === '/' || !route) && getMode() === 'live' && currentEffectiveShell() === 'v7' && isFlagOn('life')
 const generation = useSyncExternalStore(onAccountChange,authGeneration,authGeneration), owner = authOwner()
 useEffect(()=>{
  if(compact)return
  // Calendar edits refresh their own caches. Re-entry must also revalidate
  // Today's snapshot, without making late readers repeat the cold boot.
  const exact={queryKey:['home','workspace',owner,generation],exact:true}
  lifeWorkspaceBoot(client)?.leaveToday()
  void client.cancelQueries(exact)
  void client.invalidateQueries({...exact,refetchType:'none'})
 },[client,compact,owner,generation])
 const standard = useQuery({...queryDefaults,enabled:()=>!compact&&!authSignedOut(),
  queryKey:['home'],queryFn:()=>getApi().getHome()})
 const workspace = useQuery({
  ...queryDefaults,
  queryKey: ['home','workspace',owner,generation],
  enabled:()=>compact&&!authSignedOut()&&Boolean(authOwner()),
  placeholderData: standard.data,
  refetchInterval: compact ? 30_000 : false,
  queryFn: async ({signal}):Promise<HomeSummary> => {
   const stamp = Date.now()
   const home = await lifeWorkspaceBoot(client)?.takeHome() ??
    await (await import('../features/home/v7/readLifeTodayDay')).readLifeWorkspaceHome()
   if(signal.aborted)return home
   if (home.todayWorkspace) {
    const focusKey = activeFocusKey(false,owner,generation)
    if ((client.getQueryState(focusKey)?.dataUpdatedAt ?? 0) <= stamp) client.setQueryData(focusKey,home.todayWorkspace.active)
    client.setQueryData(['plan-release','live',generation],home.todayWorkspace.planReleased)
   }
   // Study can still reopen from its existing owner-scoped offline snapshot.
   const {todayWorkspace,...studyHome}=home
   if(!authSignedOut()&&authOwner()===owner&&authGeneration()===generation)
    client.setQueryData(['home'],studyHome)
   return home
  },
 })
 return compact ? workspace : standard
}
export function useProjects(...args: Parameters<LemmaApi['listProjects']>) {
 return useQuery({ ...queryDefaults, queryKey: ['projects'], queryFn: () => getApi().listProjects() })
}
/** N299: delete a path: preview, move to Deleted, restore, erase now, and erase those past their 7 days. */
export function useProjectDeletePreview(id: string | null) {
 return useQuery({ ...queryDefaults, queryKey: ['projects', 'delete-preview', id], queryFn: () => getApi().getProjectDeletePreview(id!), enabled: Boolean(id), staleTime: 0 })
}
const deletedPathKeys = ['projects', 'home', 'project', 'session', 'sessions', 'decks', 'cards', 'card', 'atlas', 'insights', 'today', 'calendar', 'tasks', 'proposals']
export function useTrashProject() {
 return useWrite((api, value: { id: string; confirmTitle: string }) => api.trashProject(value.id, value.confirmTitle), deletedPathKeys)
}
export function useRestoreDeletedProject() {
 return useWrite((api, id: string) => api.restoreDeletedProject(id), deletedPathKeys)
}
export function usePurgeProject() {
 return useWrite((api, id: string) => api.purgeProject(id), deletedPathKeys)
}
/** N299: archived paths for the Paths library; ['projects', …] so every project write refreshes it. */
export function useArchivedProjects(enabled = true) {
 return useQuery({ ...queryDefaults, queryKey: ['projects', 'archived'], queryFn: () => getApi().listArchivedProjects(), enabled })
}
export function usePlanRevisions(...args: Parameters<LemmaApi['listPlanRevisions']>) {
 return useQuery({ ...queryDefaults, queryKey: ['plan-revisions', args[0]], queryFn: () => getApi().listPlanRevisions(args[0]) })
}
export function projectQuery(slug:string) {
 return {...queryDefaults,queryKey:['project',slug],queryFn:()=>getApi().getProject(slug)}
}
export function useProject(slug:string) {
 return useQuery(projectQuery(slug))
}
export function checkpointQuery(slug:string,code:string) {
 return {...queryDefaults,queryKey:['checkpoint',slug,code],queryFn:()=>getApi().getCheckpoint(slug,code)}
}
export function useCheckpoint(slug:string,code:string) {
 return useQuery({...checkpointQuery(slug,code),enabled:!!slug&&!!code&&!authSignedOut()})
}
export function useSessions(...args: Parameters<LemmaApi['listSessions']>) {
 return useQuery({ ...queryDefaults, queryKey: ['sessions', args[0] ?? 'all'], queryFn: () => getApi().listSessions(args[0]) })
}
export function useSession(...args: Parameters<LemmaApi['getSession']>) {
 return useQuery({ ...queryDefaults, queryKey: ['session', args[0], args[1]], queryFn: () => getApi().getSession(args[0], args[1]) })
}
export function useProposals(...args: Parameters<LemmaApi['listProposals']>) {
 return useQuery({ ...queryDefaults, queryKey: ['proposals'], queryFn: () => getApi().listProposals() })
}
export function useProposal(...args: Parameters<LemmaApi['getProposal']>) {
 return useQuery({ ...queryDefaults, queryKey: ['proposal', args[0]], queryFn: () => getApi().getProposal(args[0]) })
}
export function useDeckTree(...args: Parameters<LemmaApi['getDeckTree']>) {
 return useQuery({ ...queryDefaults, queryKey: ['decks'], queryFn: () => getApi().getDeckTree() })
}
export function useReviewItems(...args: Parameters<LemmaApi['getReviewItems']>) {
 return useQuery({ ...queryDefaults, queryKey: ['review-items', args[0]], queryFn: () => getApi().getReviewItems(args[0]) })
}
export function useSearchCards(...args: Parameters<LemmaApi['searchCards']>) {
 return useQuery({ ...queryDefaults, queryKey: ['cards', args[0], args[1]], queryFn: () => getApi().searchCards(args[0], args[1]) })
}
export function useSearchCardsPage(...args: Parameters<LemmaApi['searchCardsPage']>) {
 return useQuery({ ...queryDefaults, queryKey: ['cards-page', args[0]], queryFn: () => getApi().searchCardsPage(args[0]) })
}
export function useCard(...args: Parameters<LemmaApi['getCard']>) {
 return useQuery({ ...queryDefaults, queryKey: ['card', args[0]], queryFn: () => getApi().getCard(args[0]) })
}
export function useCardHistoryPage(...args: Parameters<LemmaApi['getCardHistoryPage']>) {
 return useQuery({ ...queryDefaults, queryKey: ['card-history-page', args[0], args[1] ?? null], queryFn: () => getApi().getCardHistoryPage(args[0], args[1]) })
}
export function useCardCommentsPage(...args: Parameters<LemmaApi['getCardCommentsPage']>) {
 return useQuery({ ...queryDefaults, queryKey: ['card-comments-page', args[0], args[1] ?? null], queryFn: () => getApi().getCardCommentsPage(args[0], args[1]) })
}
export function useAtlas(...args: Parameters<LemmaApi['getAtlas']>) {
 return useQuery({ ...queryDefaults, queryKey: ['atlas'], queryFn: () => getApi().getAtlas() })
}
export function insightQuery(days:Parameters<LemmaApi['getInsightData']>[0]) {
 return {...queryDefaults,queryKey:['insights',days],queryFn:()=>getApi().getInsightData(days)}
}
export function useInsightData(...args: Parameters<LemmaApi['getInsightData']>) {
 return useQuery(insightQuery(args[0]))
}
export function useSettings(...args: Parameters<LemmaApi['getSettings']>) {
 const client = useQueryClient()
 useSyncExternalStore(onAccountChange,authGeneration,authGeneration)
 return useQuery({ ...queryDefaults, enabled:()=>!authSignedOut()&&(!isLifeWorkspaceLaunch()||Boolean(authOwner())),
  queryKey: ['settings'], queryFn: async () =>
  await lifeWorkspaceBoot(client)?.takeSettings() ?? await getApi().getSettings() })
}
export function useStyles(...args: Parameters<LemmaApi['listStyles']>) {
 return useQuery({ ...queryDefaults, queryKey: ['styles'], queryFn: () => getApi().listStyles() })
}
export function useSubjects(enabled = true) {
 return useQuery({ ...queryDefaults, enabled: ()=>enabled&&!authSignedOut(), queryKey: ['subjects'], queryFn: () => getApi().listSubjects() })
}
function useOwnerFeed(owner: string | null | undefined) {
 const client = useQueryClient()
 useEffect(() => {
  if (owner === undefined) return
  if (owner === null) { clearOwnerChangesCursor(); return }
  return subscribeOwnerChanges(owner, client, lifeWorkspaceBoot(client)?.changes)
 }, [owner, client])
}
export function useAuth(...args: Parameters<LemmaApi['getAuth']>) {
 const client=useQueryClient()
 const [savedOwner]=useState(()=>readDeviceSession()?.ownerId)
 useEffect(()=>onAccountChange(user=>{
  if (!user || authGeneration()!==1 || user.id!==savedOwner) {
   void client.cancelQueries();client.removeQueries({predicate:query=>query.queryKey[0]!=='auth'});clearOwnerChangesCursor();
  }
  client.setQueryData(['auth'],user?.email?{id:user.id,email:user.email}:null);
 }),[client,savedOwner]);
 const auth = useQuery({ ...queryDefaults, enabled:true,queryKey: ['auth'], queryFn: () => getApi().getAuth() })
 useOwnerFeed(auth.isSuccess ? auth.data?.id ?? null : undefined)
 return auth
}
export function useReviewLog(...args: Parameters<LemmaApi['getReviewLog']>) {
 return useQuery({ ...queryDefaults, queryKey: ['review-log'], queryFn: () => getApi().getReviewLog() })
}

export function usePushDevices() {
 return useQuery({ ...queryDefaults, queryKey:['push-devices'], queryFn:()=>getApi().listPushDevices() })
}
export function useRecentNotifications() {
 return useQuery({ ...queryDefaults, queryKey:['notifications-recent'], queryFn:()=>getApi().listRecentNotifications() })
}
export function useNotifyHolds() {
 return useQuery({ ...queryDefaults, queryKey:['notify-holds'], queryFn:()=>getApi().listNotifyHolds() })
}
export function useNotifyPreview() {
 return useQuery({ ...queryDefaults, queryKey:['notify-preview'], queryFn:()=>getApi().previewNotifications() })
}
/** Never invalidate review-items: the review runner owns its in-progress queue. */
function useWrite<TVariables, TResult>(write: (api: LemmaApi, variables: TVariables) => Promise<TResult>, prefixes: string[]) {
 const client = useQueryClient()
 return useMutation({
  mutationFn: (variables: TVariables) => write(getApi(), variables),
  onMutate:()=>authGeneration(),
  onSuccess: async (_data,_variables,generation) => {
   const current=()=>getMode()!=='live'||generation===authGeneration()
   if (prefixes.includes('*')) {
    if(!current()&&!authSignedOut())return
    void client.cancelQueries();client.removeQueries({predicate:query=>query.queryKey[0]!=='auth'});client.setQueryData(['auth'],null);return
   }
   await invalidateAfterWrite(client,prefixes,current)
  },
 })
}
export function useSignIn() {
 return useWrite((api, _value: void) => api.signIn(), ['auth'])
}
export function useSignOut() {
 return useWrite(async (api, _value: void) => {
  const generation=authGeneration()
  await api.signOut()
  if(authSignedOut()||generation===authGeneration())clearOwnerChangesCursor()
 }, ['*'])
}
export function useBootstrap() {
 return useWrite((api, _value: void) => api.bootstrap(), ['settings', 'styles', 'auth'])
}
export function useUpdateSettings() {
 return useWrite((api, value: Parameters<LemmaApi['updateSettings']>[0]) => api.updateSettings(value), ['settings','notify-preview','agenda','atlas-model','decks','home'])
}
export function useRotateConnectorSecret() {
 return useWrite((api, _value: void) => api.rotateConnectorSecret(), ['settings'])
}
export function useUpdateStyle() {
 return useWrite((api, value: { key: Parameters<LemmaApi['updateStyle']>[0]; patch: Parameters<LemmaApi['updateStyle']>[1] }) => api.updateStyle(value.key, value.patch), ['styles'])
}
export function useCreateSubject() {
 return useWrite((api, value: Parameters<LemmaApi['createSubject']>[0]) => api.createSubject(value), ['subjects'])
}
export function useUpdateSubject() {
 return useWrite((api, value: {id: string; patch: Parameters<LemmaApi['updateSubject']>[1]}) => api.updateSubject(value.id,value.patch), ['subjects','projects','atlas'])
}
export function useMergeSubjects() {
 return useWrite((api, value: {sourceId:string; targetId:string}) => api.mergeSubjects(value.sourceId,value.targetId), ['subjects','projects','project','home','atlas'])
}
export function useCreateProjectDraft() {
 return useWrite((api, value: Parameters<LemmaApi['createProjectDraft']>[0]) => api.createProjectDraft(value), ['projects','home'])
}
export function useUpdateSource() {
 return useWrite((api, value: {id:string; patch: Parameters<LemmaApi['updateSource']>[1]}) => api.updateSource(value.id,value.patch), ['project','projects','home','plan-revisions'])
}
export function useCreateProject() {
 return useWrite((api, value: Parameters<LemmaApi['createProject']>[0]) => api.createProject(value), ['projects', 'home'])
}
export function useUpdateProject() {
 return useWrite((api, value: { id: Parameters<LemmaApi['updateProject']>[0]; patch: Parameters<LemmaApi['updateProject']>[1] }) => api.updateProject(value.id, value.patch), ['projects', 'home', 'project','cards','decks'])
}
export function useAddSource() {
 return useWrite((api, value: { projectId: Parameters<LemmaApi['addSource']>[0]; file: Parameters<LemmaApi['addSource']>[1]; onProgress: Parameters<LemmaApi['addSource']>[2] }) => api.addSource(value.projectId, value.file, value.onProgress), ['project', 'projects', 'home'])
}
export function useDeleteSource() {
 return useWrite((api, value: Parameters<LemmaApi['deleteSource']>[0]) => api.deleteSource(value), ['project', 'projects', 'home'])
}
export function useApproveProposal() {
 return useWrite((api, value: { id: Parameters<LemmaApi['approveProposal']>[0]; edit?: Parameters<LemmaApi['approveProposal']>[1] }) => api.approveProposal(value.id, value.edit), ['card-ideas', 'proposals', 'proposal', 'home', 'decks', 'project', 'projects', 'session', 'sessions', 'atlas', 'cards', 'card'])
}
export function useRejectProposal() {
 return useWrite((api, value: Parameters<LemmaApi['rejectProposal']>[0]) => api.rejectProposal(value), ['card-ideas', 'proposals', 'proposal', 'home', 'project', 'session'])
}
export function useApproveAllCards() {
 return useWrite((api, _value: void) => api.approveAllCards(), ['card-ideas', 'proposals', 'proposal', 'home', 'decks', 'project', 'projects', 'session', 'sessions', 'atlas', 'cards', 'card'])
}
export function useRecordReview() {
 return useWrite((api, value: Parameters<LemmaApi['recordReview']>[0]) => api.recordReview(value), ['card', 'cards', 'card-history-page', 'decks', 'home', 'insights', 'review-log'])
}
export function useUndoReview() {
 return useWrite((api, value: Parameters<LemmaApi['undoReview']>[0]) => api.undoReview(value), ['card', 'cards', 'card-history-page', 'decks', 'home', 'insights', 'review-log'])
}
export function useCreateNote() {
 return useWrite((api, value: Parameters<LemmaApi['createNote']>[0]) => api.createNote(value), ['card', 'cards', 'decks', 'home', 'projects', 'project'])
}
export function useUpdateNote() {
 return useWrite((api, value: { noteNo: Parameters<LemmaApi['updateNote']>[0]; patch: Parameters<LemmaApi['updateNote']>[1]; expectedVersion?:number;expectedNoteId?:string }) => api.updateNote(value.noteNo, value.patch,value.expectedVersion,value.expectedNoteId), ['card', 'cards', 'decks', 'home'])
}
export function useSetNoteStatus() {
 return useWrite((api, value: {
  noteNo:number;status:Parameters<LemmaApi['setNoteStatus']>[1];scope?:{adapter:LemmaApi;guard:NoteStatusGuard}
 }) => {
  if (value.scope && value.scope.adapter!==api) throw new LemmaError('auth','The card account changed.')
  return api.setNoteStatus(value.noteNo,value.status,value.scope?.guard)
 }, ['card','cards','cards-page','v7-cards','decks','home','project','projects'])
}
export function useAddComment() {
 return useWrite((api, value: {
  noteNo:number;body:string;scope?:{adapter:LemmaApi;guard:NoteCommentGuard}
 }) => {
  if(value.scope&&(value.scope.adapter!==api||value.scope.guard.ownerId!==authOwner()||value.scope.guard.generation!==authGeneration()))
   throw new LemmaError('auth','The card account changed.')
  return value.scope?api.addComment(value.noteNo,value.body,value.scope.guard):api.addComment(value.noteNo,value.body)
 }, ['card', 'cards', 'card-comments-page'])
}
export function useDismissComment() {
 return useWrite((api, value: Parameters<LemmaApi['dismissComment']>[0]) => api.dismissComment(value), ['card', 'cards', 'card-comments-page'])
}
export function useResolveMisconception() {
 return useWrite((api, value: Parameters<LemmaApi['resolveMisconception']>[0]) => api.resolveMisconception(value), ['atlas', 'session', 'project'])
}
export function usePinConcept() {
 return useWrite((api, value: { id: Parameters<LemmaApi['pinConcept']>[0]; x: Parameters<LemmaApi['pinConcept']>[1]; y: Parameters<LemmaApi['pinConcept']>[2] }) => api.pinConcept(value.id, value.x, value.y), ['atlas'])
}


export function useSourceTranscriptionStats(projectId:string){
 return useQuery({...queryDefaults,queryKey:['source-transcript-stats',projectId],
  queryFn:()=>getApi().getSourceTranscriptionStats(projectId),enabled:!!projectId})
}
export function useSourcePage(sourceId:string,page:number){
 return useQuery({...queryDefaults,queryKey:['source-transcript-page',sourceId,page],
  queryFn:()=>getApi().getSourcePage(sourceId,page),enabled:!!sourceId&&page>=1})
}
export function useSourcePdfUrl(sourceId:string){
 return useQuery({...queryDefaults,queryKey:['source-pdf-url',sourceId],
  queryFn:()=>getApi().getSourcePdfUrl(sourceId),enabled:!!sourceId,
  staleTime:240_000})
}
export function useUpdateSourcePage(){
 const client=useQueryClient()
 return useWrite(async(api,value:{sourceId:string;page:number;patch:{body?:string;confidence?:'high'|'check'|null};expected?:Pick<TranscribedSourcePage,'version'>})=>{
  const generation=authGeneration(),key=['source-transcript-page',value.sourceId,value.page]
  const previousBody=client.getQueryData<TranscribedSourcePage>(key)?.body
  const saved=value.expected
   ?await api.updateSourcePage(value.sourceId,value.page,value.patch,value.expected)
   :await api.updateSourcePage(value.sourceId,value.page,value.patch)
  // Apply the receipt through failed or paused refreshes, but retain a different
  // page read while the write was pending so the editor can ask about that conflict.
  if(authGeneration()===generation)
   client.setQueryData<TranscribedSourcePage>(key,current=>
    current&&current.body!==previousBody&&current.body!==saved.body?current:saved)
  return saved
 },['source-transcript-page','source-transcript-stats'])
}

export function useAddPushDevice() {
 return useWrite((api,value:Parameters<LemmaApi['addPushDevice']>[0])=>api.addPushDevice(value),['push-devices','notify-preview'])
}
export function useRenamePushDevice() {
 return useWrite((api,value:{id:string;label:string})=>api.renamePushDevice(value.id,value.label),['push-devices'])
}
export function useRemovePushDevice() {
 return useWrite((api,id:string)=>api.removePushDevice(id),['push-devices','notify-preview'])
}
export function useRestorePushDevice() {
 return useWrite((api,id:string)=>api.restorePushDevice(id),['push-devices','notify-preview'])
}
export function useTouchPushDevice() {
 return useWrite((api,endpoint:string)=>api.touchPushDevice(endpoint),['push-devices'])
}
export function useClearNotifyHold() {
 return useWrite((api,scope:string)=>api.clearNotifyHold(scope),['notify-holds','notify-preview'])
}
export function useSendTestNotification() {
 return useWrite((api,deviceId:string)=>api.sendTestNotification(deviceId),['notifications-recent'])
}
