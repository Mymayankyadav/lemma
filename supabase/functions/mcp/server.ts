import { McpServer, z } from './deps.ts';
import { Context, scoped, commitBatch } from './db.ts';
import {setPrompt,history,undo,edit,add,remove,review,grade} from './tools/control.ts';
import {cut, MAX_PAGE_LABEL_LENGTH} from './text.ts';
import {isMachineRead} from './machine-reads.ts';
import { INSTRUCTIONS, READER_RULES } from './rules.ts';
import { prune } from './schema-prune.ts';
import { packet } from './packet.ts';
import { get, readPages, search } from './tools/read.ts';
import { study } from './tools/study.ts';
import { quickCaptureFile } from './tools/quick-captures.ts';
import type {TutorConnector} from './tutor-connector.ts';
import type {ReaderConnector} from './reader-connector.ts';
import {isReaderRead} from './reader-read.ts';
import {registeredResources} from './tools/registry.ts';
import { savePages } from './tools/transcribe.ts';
import { startSession, saveProgress, endSession, proposeCards, proposeCardEdits, proposePlan, proposePlanChange, createProject, proposals, decide } from './tools/write.ts';
const S=z.string;
const name=S().min(1).max(60);
const cp=S().max(20);
const optProject=name.optional();
const noop={readOnlyHint:true};
const write={readOnlyHint:false,destructiveHint:false,openWorldHint:false};
export const TOOL_NAMES=['resume','get','read_pages','search','save_pages','start_session','save_progress','end_session','propose_cards','propose_card_edits','propose_plan','propose_plan_change','create_project','proposals','decide','set_prompt','history','undo','edit','add','delete','review','grade','study'];
// tools/list is sent with every chat turn (budget 15,000 chars). Advertise
// the same zod schema without the per-tool "$schema" dialect line (2020-12 is
// the MCP default) and without the ±2^53-1 bounds zod adds to plain integers.
// Validation still runs through zod's own ~standard.validate.
export function lean(schema:any):any{
  const std=schema['~standard'];
  return {'~standard':{...std,jsonSchema:{
    input:(o:any)=>prune(std.jsonSchema.input(o)),
    output:(o:any)=>prune(std.jsonSchema.output(o))
  }}};
}
export function buildServer(c:Context,tutor?:TutorConnector,reader?:ReaderConnector):McpServer{
  const m=new McpServer({name:'lemma',version:'1.0.0'}, {instructions:INSTRUCTIONS +
    ' For a learner answer sent from Lemma, use get(what=tutor_turn, id=<handoff ID if provided>) and follow the claim and reply instructions to send one next question back to Lemma.'+
    (reader?' '+READER_RULES:'')});
  const register=(n:string,description:string,schema:any,readOnly:boolean,fn:(a:any,ctx:Context)=>Promise<string>)=>{
    m.registerTool(n,{description,inputSchema:lean(schema),annotations:readOnly?noop:write},async(a:any,toolContext)=>{
      try{
        if(n==='get'&&(isReaderRead(a.what)||a.what==='reader_next')){
          if(!reader)throw Error('Reader is unavailable.');
          const result=a.what==='reader_next'
            ? await reader.next(a.id,a.cursor,toolContext.mcpReq.signal) : await reader.read(a);
          await c.db.rpc('mcp_seen',{p_user:c.userId});
          return {content:[{type:'text' as const,text:result}]};
        }
        if(n==='read_pages'&&a.images){
          if(!reader)throw Error('Reader is unavailable.');
          await reader.authorize();
          const {readerPageImages}=await import('./reader-pdf.ts');
          const content=await readerPageImages(c,a);
          await c.db.rpc('mcp_seen',{p_user:c.userId});
          return {content};
        }
        if(n==='get'&&(a.what==='tutor_turn'||a.what==='tutor_next'||a.what==='tutor_attachment'||a.what==='tutor_questionnaires'||a.what==='tutor_followups'||a.what==='tutor_answer_aids')){
          if(!tutor)throw Error('Tutor connector unavailable.');
          if(a.what==='tutor_followups')return {content:[{type:'text' as const,text:await tutor.followups(a.id)}]};
          if(a.what==='tutor_questionnaires')return {content:[{type:'text' as const,text:await tutor.questionnaires(a.id)}]};
          if(a.what==='tutor_answer_aids')return {content:[{type:'text' as const,text:await tutor.answerAidList(a.id)}]};
          if(a.what==='tutor_attachment')return {content:await tutor.attachment(a.id)};
          if(a.what==='tutor_turn')return {content:await tutor.content(a.id,a.cursor)};
          return {content:[{type:'text' as const,text:await tutor.next(a.id,toolContext.mcpReq.signal)}]};
        }
        // N303: a quick capture's photo comes back as an image block, like a tutor attachment.
        if(n==='get'&&a.what==='quick_capture_file')return {content:await quickCaptureFile(c,a.id)};
        const ctx:Context=readOnly?c:{...c,batch:[]};
        let result=await fn(a,ctx);
        let action:number|null=null;
        if(ctx.batch?.length){
          const data=await commitBatch(ctx,n,a,result);
          action=data?.action;
          if(n==='save_pages'&&!a.source){
            const sourceId=ctx.batch.find(change=>change.op==='insert'&&change.table==='sources')?.values.id;
            if(sourceId){
              // The DB may allocate a different short from the title. Keep the save receipt on read failure.
              try{
                const saved=await scoped(ctx,'sources','short').eq('id',sourceId).maybeSingle();
                if(saved.data?.short)result='Source: '+saved.data.short+'. '+result;
              }catch{/* pages are already committed */}
            }
          }
          if(n==='save_progress'&&data?.result){
            const {step,events}=data.result;
            result=`saved ${String(a.session).toUpperCase()}: step ${step??0}, ${events??0} events`;
          }
          if(n==='undo')result+=' (as A'+action+')';
          if(n==='add')result+=' '+(data.created||[]).filter((x:any)=>x.table==='notes'||x.table==='checkpoints').map((x:any)=>x.code||'N'+x.no).join(', ');
          if(n==='grade'){
            try{
              result+='; '+(await review(c,{count:1})).split('\n')[0]+' still';
            }catch{
              ctx.notices=[...(ctx.notices??[]),'Grade saved; next-card lookup unavailable.'];
            }
          }
        }
        if(!action)await c.db.rpc('mcp_seen',{p_user:c.userId});
        const next=ctx.next?ctx.next:n==='resume'?'start_session, then WARM questions':n==='start_session'?'pretest or continue; save_progress at each step':n==='save_progress'?(a.next_question||'continue; save again within ~6 messages'):n.startsWith('propose_')?'tell the user it waits for approval':n==='end_session'?'stop':n==='review'?'show only the first front':n==='grade'?'next card or review again':n==='delete'&&!a.confirm?'ask the user to confirm the listed deletion':'continue with the user';
        const suffix=isMachineRead(n,a)?'':'\nNEXT: '+next.slice(0,100)+(action?'\nUndo: A'+action:'');
        if(!readOnly&&!(n==='delete'&&!a.confirm))result=cut(result,Math.max(20,160-suffix.length));
        result+=(ctx.notices?.length?'\n'+ctx.notices.slice(0,3).join('\n'):'')+suffix;
        return {content:[{type:'text' as const,text:result}]};
      }catch(err){return {isError:true,content:[{type:'text' as const,text:err instanceof Error?err.message:'Request failed'}]}}
    });
  };
  // Study commands are already journalled in study_command. Return the exact
  // receipt, not the legacy 160-char write summary or a second mcp_commit.
  const studyEnvelope=z.object({
    operationId:S().uuid(),schemaVersion:z.literal(1),
    resource:z.enum(['study_entries','study_intervals','calendar_blocks','tasks'])
      .or(S().regex(/^[a-z][a-z0-9_]{0,60}$/)),
    operation:z.enum(['create','update','delete','start','pause','resume','break','save','discard'])
      .or(S().regex(/^[a-z][a-z0-9_]{0,60}$/)),
    target:z.object({id:S().min(1).max(120)}).strict().optional(),
    expectedVersion:z.number().int().min(0).optional(),
    patch:z.record(S(),z.unknown()).optional()
  }).strict();
  m.registerTool('study',{
    description:'Study.',
    inputSchema:lean(z.object({
      command:studyEnvelope,
      client:z.enum(['claude','chatgpt','other']).optional()
    }).strict()),
    annotations:write
  },async (args:any)=>{
    try{
      let receipt;
      if(args.command.resource==='tutor_turns'){
        if(!tutor)throw Error('Tutor connector unavailable.');
        receipt=await tutor.write(args);
      }else if(args.command.resource==='tutor_answer_aids'){
        if(!tutor)throw Error('Tutor connector unavailable.');
        receipt=await tutor.setAnswerAids(args);
      }else if(args.command.resource==='tutor_questionnaires'){
        if(!tutor)throw Error('Tutor connector unavailable.');
        receipt=await tutor.attachQuestionnaire(args);
      }else receipt=await study(c,args,reader);
      return {content:[{type:'text' as const,text:JSON.stringify(receipt)}]};
    }catch(err){
      return {isError:true,content:[{type:'text' as const,text:err instanceof Error?err.message:'Request failed'}]};
    }
  });
  register('resume',"Resume.",z.object({
    project:optProject,mix:z.boolean().optional(),brief:z.boolean().optional()
  }),true,(a,ctx)=>packet(ctx,a));
  register('get',"Read.",z.object({
    what:z.enum(['plan','plan_revisions','checkpoint','session','sources','outline','cards','feedback','concepts','projects','prompt','diagnostics','study_entries','calendar_blocks','tasks','resources'])
      .or(S().regex(/^[a-z][a-z0-9_]{0,60}$/)),project:optProject,
    id:S().max(120).optional(),limit:z.number().int().min(1).max(50).optional(),
    start:S().optional(),end:S().optional(),cursor:S().optional(),status:S().optional(),
    depth:z.enum(['card','digest','raw']).optional(),trail:z.boolean().optional(),
    layer:z.enum(['original','explained','crash']).optional()
  }),true,(a,ctx)=>a.what==='resources'&&reader?registeredResources(ctx,true):get(ctx,a));
  register('read_pages',"PDF pages.",z.object({
    project:optProject,source:S().optional(),from:S().min(1).max(MAX_PAGE_LABEL_LENGTH),
    to:S().max(MAX_PAGE_LABEL_LENGTH).optional(),pdf:z.boolean().optional(),images:z.boolean().optional()
  }),true,(a,ctx)=>readPages(ctx,a));
  register('search',"Search.",z.object({
    query:S().min(2).max(120),project:optProject,source:S().max(20).optional(),limit:z.number().int().min(1).max(8).optional(),
    resource:z.enum(['study_entries','calendar_blocks','tasks'])
      .or(S().regex(/^[a-z][a-z0-9_]{0,60}$/)).optional(),
    start:S().optional(),end:S().optional(),cursor:S().optional(),status:S().optional()
  }),true,(a,ctx)=>search(ctx,a));
  register('save_pages',"Save pages.",z.object({
    project:name,source:S().max(20).optional(),title:S().max(120).optional(),
    kind:z.enum(['book','notes','slides','problems','syllabus','exam','other']).optional(),
    pages:z.array(z.object({page:z.number().int().min(1).max(100000),
      label:S().max(MAX_PAGE_LABEL_LENGTH).optional(),text:S().min(1).max(8000),
      confidence:z.enum(['high','check']).optional()})).min(1).max(10),
    replace:z.boolean().optional(),client:z.enum(['claude','chatgpt']).optional()
  }),false,(a,ctx)=>savePages(ctx,a));
  register('start_session',"Start.",z.object({
    project:name,goal:S().min(1).max(200),checkpoint:cp.optional(),
    style:S().optional(),client:z.enum(['claude','chatgpt','other'])
  }),false,(a,ctx)=>startSession(ctx,a));
  const event=z.object({
    kind:z.enum(['pretest','attempt','hint','explanation','evidence','recheck','note']),
    text:S().min(1).max(600),
    outcome:z.enum(['demonstrated','partial','failed']).optional(),
    hint_level:z.number().int().min(1).max(4).optional(),checkpoint:cp.optional(),
    concept:S().max(60).optional(),level:z.enum(['recall','use','understand','transfer']).optional(),
    role:z.enum(['primary','secondary','used']).optional(),novelty:z.enum(['novel','familiar','seen_solution','self_reported']).optional(),
    item:S().max(200).optional(),recall:z.boolean().optional()
  }).passthrough();
  register('save_progress',"Log progress.",z.object({
    project:name,session:S().min(2),operationId:S().uuid().optional(),step:z.number().int().min(1).max(8).optional(),
    diagnostics:z.array(z.object({kind:z.enum(['gap','strength','material','pace']),topic:S().min(1).max(120),evidence:S().max(600),severity:z.number().int().min(1).max(3).optional(),confirmed:z.boolean().optional()})).max(8).optional(),events:z.array(event).max(10).optional(),misconception:S().max(120).optional(),
    resolved:S().max(120).optional(),next_question:S().max(300).optional()
  }),false,(a,ctx)=>saveProgress(ctx,a));
  register('end_session',"End.",z.object({
    project:name,session:S(),summary:S().min(1).max(600),
    goal_met:z.enum(['yes','partial','no']),recheck_prompt:S().max(300).optional()
  }),false,(a,ctx)=>endSession(ctx,a));
  const card=z.object({
    front:S().min(1).max(1500),back:S().max(3000).optional(),
    type:z.enum(['basic','cloze','reverse']).optional(),kind:z.enum(['definition','theorem','why','example','counterexample','proof','other']).optional(),
    checkpoint:cp.optional(),concept:S().max(60).optional(),page:S().max(12).optional(),source:name.optional(),
    reason:S().max(200).optional()
  });
  register('propose_cards',"Draft cards.",z.object({
    project:name,session:S().optional(),cards:z.array(card).min(1).max(8),
    direct:z.boolean().optional()
  }),false,(a,ctx)=>proposeCards(ctx,a));
  const cardEditSchema=z.object({
    card:S(),front:S().max(1500).optional(),back:S().max(3000).optional(),
    type:z.enum(['basic','cloze','reverse']).optional(),resolves:z.array(z.number().int()).optional(),
    reason:S().max(200)
  });
  register('propose_card_edits',"Draft edits.",z.object({edits:z.array(cardEditSchema).min(1).max(10)}),false,(a,ctx)=>proposeCardEdits(ctx,a));
  const planningCp=z.object({
    stage:S().max(40).nullable().optional(),title:S().min(1).max(80),objective:S().min(1).max(400),
    criterion:S().min(1).max(400),steps:z.array(S().min(1).max(80)).min(1).max(8),
    pages:S().optional(),due_on:S().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    sources:z.array(z.object({source:S().min(1).max(20),pages:S().max(120).optional()})).max(12).optional(),
    prereqs:z.array(z.number().int()).optional(),
    concepts:z.array(S().max(60)).max(4).optional(),
    recheck_prompt:S().max(300).optional()
  });
  register('propose_plan',"Draft plan.",z.object({
    project:name,checkpoints:z.array(planningCp).min(3).max(40),template:z.any().optional(),
    concepts:z.array(z.object({name:S().min(1).max(60),level:z.enum(['cluster','galaxy','system','planet','moon']).optional(),parent:S().max(60).nullable().optional(),star:z.boolean().optional(),topic:S().max(40).nullable().optional(),blurb:S().max(200).optional(),prereqs:z.array(S()).optional(),related:z.array(S()).optional()})).max(80).optional(),
    reason:S().max(300).optional()
  }),false,(a,ctx)=>proposePlan(ctx,a));
  register('propose_plan_change',"Edit plan draft.",z.object({
    project:name,ops:z.array(z.object({op:z.enum(['add','update','remove','move','prereq_add','prereq_remove'])}).catchall(z.unknown())).min(1).max(20),
    concepts:z.array(z.object({name:S().min(1).max(60),level:z.enum(['cluster','galaxy','system','planet','moon']).optional(),parent:S().max(60).nullable().optional(),star:z.boolean().optional(),blurb:S().max(200).optional(),prereqs:z.array(S()).optional(),related:z.array(S()).optional()})).max(80).optional(),
    diagnostics:z.array(S().regex(/^D[0-9]+$/)).max(20).optional(),book:S().max(20).optional(),reason:S().min(1).max(300)
  }),false,(a,ctx)=>proposePlanChange(ctx,a));
  register('create_project',"New project.",z.object({
    target_date:S().nullable().optional(),target_label:S().max(20).nullable().optional(),title:S().min(1).max(80),subject:S().min(1).max(40).optional(),
    goal:S().min(1).max(1000).optional(),glyph:S().max(2).optional(),
    style:S().optional(),book:S().max(120).optional(),
    book_short:S().max(20).optional()
  }),false,(a,ctx)=>createProject(ctx,a));
  register('proposals',"List proposals.",z.object({project:optProject}),true,(a,ctx)=>proposals(ctx,a));
  register('decide',"Decide.",z.object({
    approve:z.array(z.number().int().positive()).max(30).optional(),
    reject:z.array(z.number().int().positive()).max(30).optional()
  }),false,(a,ctx)=>decide(ctx,a));
  register('set_prompt',"Set prompt.",z.object({scope:S(),text:S().max(2000),mode:z.enum(['replace','append','clear']).optional()}),false,(a,ctx)=>setPrompt(ctx,a));
  register('history',"History.",z.object({project:optProject,limit:z.number().int().min(1).max(30).optional()}),true,(a,ctx)=>history(ctx,a));
  register('undo',"Undo.",z.object({action:z.number().int().positive(),force:z.boolean().optional(),redo:z.boolean().optional()}),false,(a,ctx)=>undo(ctx,a));
  register('edit',"Edit.",z.object({target:S(),project:optProject,set:z.record(S(),z.unknown()),expectedVersion:z.number().int().positive().optional()}),false,(a,ctx)=>edit(ctx,a));
  register('add',"Add.",z.object({kind:z.enum(['checkpoint','card','subject','idea','style','comment','book']),project:optProject,fields:z.record(S(),z.unknown())}),false,(a,ctx)=>add(ctx,a));
  register('delete',"Delete.",z.object({target:S(),project:optProject,confirm:z.boolean(),previewToken:S().length(64).optional()}),false,(a,ctx)=>remove(ctx,a));
  register('review',"Review.",z.object({project:optProject,count:z.number().int().min(1).max(10).optional(),new:z.boolean().optional()}),true,(a,ctx)=>review(ctx,a));
  register('grade',"Grade.",z.object({answers:z.array(z.object({card:S(),rating:z.enum(['again','hard','good','easy']),confidence:z.enum(['sure','unsure','guess']).optional()})).min(1).max(10)}),false,(a,ctx)=>grade(ctx,a));
  return m;
}
