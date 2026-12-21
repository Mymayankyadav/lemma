import {expect,it,vi} from 'vitest';
import {routeShare} from '../../../src/platform/share';
import {Intake} from '../../../src/data/attachments/intake';
import {pickNative,stageNative} from '../../../src/data/attachments/android';
import type {SharedItem} from '../../../src/platform/bridge';

const item: SharedItem = {kind:'file',id:'delivery-1',references:[{transientRef:'attachment-1',
  displayName:'Chapter.pdf',declaredType:'application/pdf',size:2048,source:'share',accessState:'ready'}]};

it('keeps the old routes when off and negotiates metadata with A49 when on',()=>{
  expect(routeShare(item).kind).toBe('unsupported');
  expect(routeShare(item,{fileIntake:true})).toEqual({kind:'intake',item});
  const old:SharedItem={kind:'file',files:[{path:'local',name:'Chapter.pdf',mime:'application/pdf',size:10}]};
  expect(routeShare(old).kind).toBe('new-path');
  expect(routeShare(old,{money:true}).kind).toBe('money-share');
  expect(routeShare({kind:'text',text:'A note'},{fileIntake:true})).toEqual({kind:'capture',text:'A note'});
});
it('delivers once, never exposes native handles, discards without reading and rejects a wrong session',()=>{
  const intake=new Intake(), native={shareAck:vi.fn(async()=>{})};
  expect(stageNative(intake,item,native,'fixture',()=>false)).toBe(false);
  expect(stageNative(intake,item,native,'fixture',()=>true)).toBe(true);
  expect(stageNative(intake,item,native,'fixture',()=>true)).toBe(false);
  expect(intake.get().items).toHaveLength(1);
  expect(JSON.stringify(intake.get())).not.toContain('attachment-1');
  expect(native.shareAck).not.toHaveBeenCalled();
  intake.clear();
  expect(native.shareAck).toHaveBeenCalledWith({id:'delivery-1',session:'fixture',
    references:[{transientRef:'attachment-1',disposition:'discarded'}]});
});

it('reports the native five-file boundary and renders only registered rejection reasons',()=>{
  const intake = new Intake(),native={shareAck:vi.fn(async()=>{})};
  const rejection: SharedItem = {...item,id:'delivery-2',droppedCount:2,
    references:(['too_large','unsupported_type','unreadable'] as const).map((reason,i)=>({
      ...item.references![0],transientRef:'rejection-'+i,reason,accessState:'denied',
    }))};
  expect(stageNative(intake,rejection,native,'fixture',()=>true)).toBe(true);
  expect(intake.get().notice).toBe('Only the first five files were kept.');
  expect(intake.get().items.map(row=>row.reason)).toEqual(['Too large (over 50 MB)','Lemma cannot open this type','Could not read the file — pick again']);
  expect(native.shareAck).toHaveBeenCalledTimes(3);
});

it('never presents a demo profile as a signed-in native owner',async()=>{
  history.replaceState({},'','/?demo=1');
  try {await expect(pickNative(new Intake())).rejects.toThrow('Sign in to choose files.');}
  finally {history.replaceState({},'','/');}
});
