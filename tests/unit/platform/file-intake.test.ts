import {expect,it,vi} from 'vitest';
import {routeShare} from '../../../src/platform/share';
import {Intake} from '../../../src/data/attachments/intake';
import {stageNative} from '../../../src/data/attachments/android';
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
