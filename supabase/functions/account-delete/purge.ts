// Only the authenticated account-delete handler supplies the owner.
// The RPC returns authoritative task roots; the Storage API removes bytes.
type Result<T>={data:T|null;error:unknown};
type StorageEntry={id:string|null;name:string};
type OwnerDeleteAdmin={
 rpc(name:string,args:{p_owner:string}):PromiseLike<Result<unknown>>;
 storage:{
  listBuckets():PromiseLike<Result<{id:string}[]>>;
  from(bucket:string):{
   list(path:string,options:{limit:number;offset:number;sortBy:{column:string;order:'asc'}}):PromiseLike<Result<StorageEntry[]>>;
   remove(paths:string[]):PromiseLike<{error:unknown}>;
  };
 };
 auth:{admin:{deleteUser(owner:string,soft:boolean):PromiseLike<{error:unknown}>}};
};

function safeName(value:string):boolean{
 return !!value&&value!=='.'&&value!=='..'&&!value.includes('/')&&
  !value.includes('\\')&&!value.includes('\u0000');
}
/** Exact Auth UUID prefixes and service-discovered Drive task roots only. */
async function purgeOwnerStorage(admin:OwnerDeleteAdmin,owner:string,roots:string[],buckets:{id:string}[]){
 if(roots.length&&!buckets.some(bucket=>bucket.id==='drive-workspace'))
  throw Error('Drive workspace bucket is unavailable');
 let requests=0;
 for(const bucket of buckets){
  const storage=admin.storage.from(bucket.id);
  const folders=bucket.id==='drive-workspace'?[owner,...roots]:[owner];
  async function drain(parent:string){
   const completed=new Set<string>();
   let offset=0;
   for(;;){
    if(++requests>1500)throw Error('Storage cleanup exceeded bounded listing');
    const result=await storage.list(parent,{limit:100,offset,
     sortBy:{column:'name',order:'asc'}});
    if(result.error||!result.data)throw Error('Owner Storage listing failed');
    const paths:string[]=[],folders:string[]=[];
    let retained=0;
    for(const item of result.data){
     if(!safeName(item.name))throw Error('Invalid owner Storage path');
     if(item.id!==null)paths.push(parent+'/'+item.name);
     else if(completed.has(item.name))retained++;
     else folders.push(item.name);
    }
    // Delete this bounded page before spending more of the listing budget.
    // A failed attempt leaves durable progress for the next account retry.
    for(let i=0;i<paths.length;i+=100){
     const removed=await storage.remove(paths.slice(i,i+100));
     if(removed.error)throw Error('Owner Storage cleanup failed');
    }
    for(const name of folders){
     await drain(parent+'/'+name);
     completed.add(name);
    }
    if(result.data.length<100)return;
    // Removed objects and virtual folders disappear from the sorted listing.
    // Skip only already-drained directory entries observed to remain there.
    offset+=retained;
   }
  }
  while(folders.length)await drain(folders.pop()!);
 }
}

export async function deleteOwnerAccount(admin:OwnerDeleteAdmin,userId:string){
  const started=await admin.rpc('lemma_begin_account_delete',{p_owner:userId});
  if(started.error)throw Error('Deletion request could not be secured');
  const buckets=await admin.storage.listBuckets();
  if(buckets.error||!buckets.data)throw Error('Cannot list Storage buckets');
  let roots:string[]=[];
  // An older deployment can have no Drive bucket or roots RPC at all.
  // Its legacy UUID storage must still be deleted; a deployed workspace
  // always has the private bucket, so discover and verify its owner roots.
  if(buckets.data.some(bucket=>bucket.id==='drive-workspace')){
   const discovered=await admin.rpc('lemma_account_drive_storage_roots',{p_owner:userId});
   if(discovered.error||!Array.isArray(discovered.data)||
    !discovered.data.every(root=>typeof root==='string'&&
     /^(?:staging|admitted)\/[A-Za-z0-9_-]{8,96}$/.test(root)&&
     safeName(root.split('/')[1])&&!/[\r\n]/.test(root)))
    throw Error('Cannot resolve Drive workspace roots');
   roots=[...new Set<string>(discovered.data)];
  }
  await purgeOwnerStorage(admin,userId,roots,buckets.data);
  // Auth FKs include non-cascading audit rows. Remove only this owner's
  // records while the deletion marker still prevents new Storage writes.
  // A write that was already in flight when the marker committed can land
  // after the purge and block the Auth FK. New writes are refused by the
  // marker, so purge again and retry Auth deletion a bounded number of times.
  let deletedAuth=false;
  for(let attempt=0;attempt<3&&!deletedAuth;attempt++){
   const cleanup=await admin.rpc('lemma_purge_account_rows',{p_owner:userId});
   if(cleanup.error||!cleanup.data||typeof cleanup.data!=='object'||!('status' in cleanup.data)||cleanup.data.status!=='purged')
    throw Error('Owner database cleanup did not complete');
   const deleted=await admin.auth.admin.deleteUser(userId,false);
   deletedAuth=!deleted.error;
  }
  if(!deletedAuth)throw Error('Auth deletion failed');
}
