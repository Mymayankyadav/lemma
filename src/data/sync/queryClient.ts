import {QueryClient} from '@tanstack/react-query'
import {authOwner,authSignedOut} from '../authBoundary'
import {readDeviceSession} from '../deviceSession'
import {getMode} from '../mode'
import {isFlagOn} from '../../flags'
import {isOfflineKey,OFFLINE_MAX_AGE_MS} from '../../lib/offline-cache'
import {ownerChangePrefixes,RESOURCE_KEYS} from './keys'

const journalled=ownerChangePrefixes(Object.keys(RESOURCE_KEYS))!
/** Apply at the query-client boundary so explicit screen-level 30-second
 * defaults and always-refetch-on-mount options cannot defeat delta sync.
 * Demo, legacy, nonjournalled reads and Life/Money keep their old policy. */
export class NotebookQueryClient extends QueryClient{
 override defaultQueryOptions:QueryClient['defaultQueryOptions']=options=>{
  const result=super.defaultQueryOptions(options)
  if(getMode()!=='live'||!isFlagOn('v6Shell')||authSignedOut())return result
  const owner=authOwner()??readDeviceSession()?.ownerId
  if(!owner||!isOfflineKey(result.queryKey,owner))return result
  const gcTime=Math.max(result.gcTime??0,OFFLINE_MAX_AGE_MS)
  // The review runner owns its in-progress queue. It isn't a feed-driven query.
  if(!journalled.has(String(result.queryKey[0])))return {...result,gcTime}
  return {...result,gcTime,staleTime:OFFLINE_MAX_AGE_MS,refetchOnWindowFocus:false,refetchOnMount:true,refetchInterval:false}
 }
}
