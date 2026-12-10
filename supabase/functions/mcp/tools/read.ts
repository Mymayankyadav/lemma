import { Context, scoped, all, paged } from '../db.ts';
import { project, checkpoints, checkpoint, session, source } from '../resolve.ts';
import { settings, packet } from '../packet.ts';
import { day, ui, display } from '../derive.ts';
import { cut, capped, date, pageRange, printedPageLabels, number, validPdfPageIndex } from '../text.ts';
import { sourceLine } from '../v3.ts';
import {readExam} from '../exam.ts';
import {readStudyRecords} from './study-read.ts';
import {readTaskRecords} from './task-read.ts';
import {registeredResources,readRegisteredResource} from './registry.ts';
import {readNotificationRecords} from './notification-read.ts';
import {readCalendarOverlaps} from './calendar-read.ts';
import {readContext,CONTEXT_WHAT} from './context-read.ts';
import {signedSourceUpload} from './source-upload.ts';
import {quickCaptureFile,readQuickCaptures} from './quick-captures.ts';
import {readAdaptive,flagOn} from '../adaptive.ts';
import {ATLAS_READS} from '../atlas.ts';
import {readAtlasWorker,readAtlasTagSuggestions} from './atlas-worker-read.ts';

export async function get(c: Context, a:any):Promise<string>{
  if(a.what==='exam')return readExam(c,a);
  if(a.what==='resources')return registeredResources(c);
  if(a.what==='atlas_worker')return readAtlasWorker(c,a);
  if(a.what==='atlas_tag_suggestions')return readAtlasTagSuggestions(c,a);
  if(['time','queue','feasibility','forecast','node','calibration',...ATLAS_READS].includes(a.what))return readAdaptive(c,a);
  if(a.what==='calendar_overlaps')return readCalendarOverlaps(c,a);
  if(a.what==='source_upload')return signedSourceUpload(c,a);
  if(a.what==='quick_captures')return readQuickCaptures(c,a);
  // The connector returns a capture's image inline (server.ts); a direct call gets its text form.
  if(a.what==='quick_capture_file')return (await quickCaptureFile(c,a.id)).map(x=>x.type==='text'?x.text:'[image '+x.mimeType+']').join('\n');
  if((CONTEXT_WHAT as readonly string[]).includes(a.what))return readContext(c,a);
  if(['push_devices','notify_holds','notifications'].includes(a.what))
    return readNotificationRecords(c,a,'get');
  if(a.what&&/^[a-z][a-z0-9_]{0,60}$/.test(a.what)&&
    !['plan','plan_revisions','checkpoint','session','sources','outline',
      'cards','feedback','concepts','projects','prompt','diagnostics',
      'study_entries','calendar_blocks','tasks','calendar_overlaps','today','progress','export','connection','devices','source_upload'].includes(a.what))
    return readRegisteredResource(c,a,'get');
  if(a.what==='tasks')return readTaskRecords(c,a,'get');
  if(a.what==='study_entries'||a.what==='calendar_blocks')return readStudyRecords(c,a,'get');
  if(a.what==='prompt'){const st=await settings(c),p=a.project?await project(c,a.project):null;return ['OWNER',st.master_prompt||'(no master prompt)',p?.prompt||''].filter(Boolean).join('\n');}
  if(a.what==='diagnostics'){const p=await project(c,a.project);return (await all(c,'diagnostics')).filter(x=>x.project_id===p.id).map(x=>'D'+x.no+' '+x.kind+' '+x.topic+' ('+x.times+'x, '+x.status+'): '+x.evidence).join('\n')||'No diagnostics.';}
  if(a.what==='projects')return packet(c,{});
  const p=await project(c,a.project);
  const limit=Math.min(a.limit||20,50), pcs=await checkpoints(c,p);
  const ids=new Map(pcs.map((x:any)=>[x.id,x]));
  const prereqs=(await all(c,'checkpoint_prereqs')).filter((x:any)=>ids.has(x.checkpoint_id));
  const s=await settings(c);
  const status=(cp:any)=>ui(cp,prereqs.filter((x:any)=>x.checkpoint_id===cp.id).map((x:any)=>x.prereq_id),ids,day(s));
  if(a.what==='sources'){
    const {data,error}=await scoped(c,'sources').eq('project_id',p.id)
      .order('added_at',{ascending:false}).limit(limit);
    if(error)throw new Error(error.message);
    return capped((data||[]).map((x:any)=>sourceLine(x)).join('\n')||'No sources yet.',2000);
  }
  if(a.what==='plan_revisions'){
    const {data,error}=await scoped(c,'v_plan_revisions').eq('project_id',p.id)
      .order('revision',{ascending:false}).limit(limit);
    if(error)throw new Error(error.message);
    return capped((data||[]).map((x:any)=>'v'+x.revision+' '+date(x.approved_at)+': '+cut(x.summary,150))
      .join('\n')||'No approved plan revisions.',2000);
  }
  if(a.what==='plan'){
    const done=pcs.filter((x:any)=>x.status==='demonstrated').length;
    const lines=['PLAN '+p.slug+' '+done+'/'+pcs.length+' done'];
    for(const cp of pcs){const needs=prereqs.filter((x:any)=>x.checkpoint_id===cp.id).map((x:any)=>ids.get(x.prereq_id)?.code).filter(Boolean);
      lines.push(cp.code+' '+status(cp)+(status(cp)==='now'?' step '+cp.current_step+'/'+(cp.steps||[]).length:'')+' '+cp.title+(cp.stage?' ['+cp.stage+']':'')+(cp.due_on?' due '+cp.due_on:'')+(status(cp)==='locked'?' (needs '+needs.join(', ')+')':''))}
    const planned=(await scoped(c,'proposals').eq('project_id',p.id).eq('kind','plan_change').eq('status','pending')).data||[];
    for(const x of planned)for(const op of (x.payload?.ops||[]))if(op.op==='add')lines.push((op.code||'CP?')+' proposed '+op.title);
    return capped(lines.join('\n'),2000);
  }
  if(a.what==='checkpoint'){
    const cp=await checkpoint(c,p,a.id);
    if(!cp)throw new Error('No checkpoints yet; propose_plan first');
    const pre=prereqs.filter((x:any)=>x.checkpoint_id===cp.id).map((x:any)=>ids.get(x.prereq_id)?.code).filter(Boolean);
    const links=(await scoped(c,'checkpoint_concepts').eq('checkpoint_id',cp.id)).data||[];
    const concepts=(await all(c,'concepts')).filter((x:any)=>links.some((z:any)=>z.concept_id===x.id)).map((x:any)=>x.slug);
    const src=cp.source_id?(await scoped(c,'sources').eq('id',cp.source_id).maybeSingle()).data:null;
    const events=(await scoped(c,'session_events').eq('checkpoint_id',cp.id)
      .is('superseded_by',null).is('voided_at',null).order('created_at',{ascending:false}).limit(8)).data||[];
    const ss=(await all(c,'sessions')).filter((x:any)=>x.project_id===p.id);
    const lines=[cp.code+' '+cp.title+' ['+status(cp)+', step '+cp.current_step+'/'+cp.steps.length+']','OBJ '+cp.objective,'CRIT '+cp.criterion,'STEPS '+cp.steps.map((x:string,i:number)=>(i+1)+' '+x+(i+1<cp.current_step?' ✓':i+1===cp.current_step?' ←':'')).join(' | ') ];
    if(cp.stage)lines.push('STAGE '+cp.stage);
    const {data:citations,error:citationError}=await scoped(c,'checkpoint_sources')
      .eq('checkpoint_id',cp.id);
    if(citationError)throw new Error(citationError.message);
    const sourceRows=(await scoped(c,'sources').eq('project_id',p.id)).data||[];
    for(const cite of citations||[]){
      const ref=sourceRows.find((x:any)=>x.id===cite.source_id);
      if(ref)lines.push('PAGES '+ref.short+' '+(cite.pages||'all'));
    }
    if(!(citations||[]).length&&cp.pages)lines.push('PAGES '+(src?.short||'book')+' '+cp.pages);
    if(pre.length)lines.push('NEEDS '+pre.join(', '));if(concepts.length)lines.push('IDEAS '+concepts.join(', '));
    if(cp.recheck_due&&!flagOn(s,'recheck_v2'))lines.push('RECHECK due '+cp.recheck_due+': '+(cp.recheck_prompt||''));
    for(const e of events.reverse()){const ssn=ss.find((x:any)=>x.id===e.session_id);lines.push('S'+(ssn?.number||'?')+' '+e.kind+(e.hint_level?' L'+e.hint_level:'')+': '+cut(e.body,140))}
    return capped(lines.join('\n'),2000);
  }
  if(a.what==='session'){
    if(!a.id)throw new Error('Provide session id, e.g. S7');
    const x=await session(c,p,a.id);
    const ev=(await scoped(c,'session_events').eq('session_id',x.id)
      .is('superseded_by',null).is('voided_at',null).order('id',{ascending:true}).limit(100)).data||[];
    const lines=['S'+x.number+' '+display(x)+' '+date(x.last_activity_at)+' '+(x.minutes||0)+'m goal '+(x.goal_met||'pending'),'GOAL '+x.goal,'SUMMARY '+(x.summary||x.resume_note||'')];
    for(const e of ev.slice(-15))lines.push(e.kind+(e.hint_level?' L'+e.hint_level:'')+': '+cut(e.body,125));
    return capped(lines.join('\n'),2000);
  }
  if(a.what==='outline'){
    const src=await source(c,p,a.id);
    return capped([src.short+' outline',...(src.outline||[]).slice(0,80).map((x:any)=>'  '.repeat(Math.min(5,x.level||0))+'p.'+x.page+' '+x.title)].join('\n'),2000);
  }
  if(a.what==='cards'){
    let q=scoped(c,'notes','id,no,front,checkpoint_id,session_id').eq('project_id',p.id).eq('status','active').order('no',{ascending:false}).limit(300);
    const {data,error}=await q;if(error)throw new Error(error.message);
    let notes=data||[];
    if(a.id?.toUpperCase().startsWith('CP')){const cp=await checkpoint(c,p,a.id);notes=notes.filter((x:any)=>x.checkpoint_id===cp.id)}
    if(a.id?.toUpperCase().startsWith('S')){const sess=await session(c,p,a.id);notes=notes.filter((x:any)=>x.session_id===sess.id)}
    return capped(notes.slice(0,Math.min(limit,30)).map((x:any)=>'N'+x.no+' '+cut(x.front.replace(/[$]/g,''),140)).join('\n')+(notes.length>limit?'\n+'+(notes.length-limit)+' more':''),2000);
  }
  if(a.what==='feedback'){
    const notes=(await scoped(c,'notes','id,no,front,back').eq('project_id',p.id)).data||[];
    const map=new Map(notes.map((x:any)=>[x.id,x]));
    const comments=(await scoped(c,'card_comments').eq('status','open').order('created_at').limit(100)).data||[];
    return capped(comments.filter((x:any)=>map.has(x.note_id)).slice(0,10).map((x:any)=>{const n:any=map.get(x.note_id);return '#'+x.no+' on N'+n.no+': '+x.body+'\n  FRONT '+cut(n.front,160)+'\n  BACK '+cut(n.back,160)}).join('\n'),2000);
  }
  if(a.what==='concepts'){
    const concepts=(await scoped(c,'concepts').eq('subject_id',p.subject_id).limit(60)).data||[];
    const projects=(await all(c,'projects','id,subject_id')).filter((x:any)=>x.subject_id===p.subject_id);
    const pcps=(await all(c,'checkpoints')).filter((x:any)=>projects.some((proj:any)=>proj.id===x.project_id));
    const cpById=new Map(pcps.map((x:any)=>[x.id,x]));
    const edges=(await all(c,'checkpoint_prereqs')).filter((x:any)=>cpById.has(x.checkpoint_id));
    const links=(await all(c,'checkpoint_concepts')).filter((x:any)=>cpById.has(x.checkpoint_id));
    const errors=(await all(c,'misconceptions','concept_id,resolved_at')).filter((x:any)=>!x.resolved_at);
    const notes=await all(c,'notes','id,concept_id');
    const cards=await all(c,'cards','id,note_id');
    const reviewed=(await scoped(c,'reviews','card_id,rating,reviewed_at').eq('rating',1).gte('reviewed_at',new Date(Date.now()-14*86400000).toISOString()).limit(1000)).data||[];
    const noteForCard=new Map(cards.map((x:any)=>[x.id,x.note_id]));
    const conceptForNote=new Map(notes.map((x:any)=>[x.id,x.concept_id]));
    const today=day(s);
    return capped(concepts.map((concept:any)=>{
      const attached=links.filter((x:any)=>x.concept_id===concept.id).map((x:any)=>cpById.get(x.checkpoint_id)).filter(Boolean);
      const statuses=attached.map((x:any)=>ui(x,edges.filter((e:any)=>e.checkpoint_id===x.id).map((e:any)=>e.prereq_id),cpById,today));
      const again=reviewed.filter((r:any)=>conceptForNote.get(noteForCard.get(r.card_id))===concept.id).length;
      const revisiting=statuses.includes('revisit')||errors.some((x:any)=>x.concept_id===concept.id)||again>=2;
      const status=revisiting?'revisit':statuses.length&&statuses.every((x:string)=>x==='done')?'demonstrated':statuses.some((x:string)=>['now','done','revisit'].includes(x))?'in_progress':'not_started';
      return concept.name+' ['+concept.level+(concept.is_star?', key result':'')+(concept.parent_id?', parent '+(concepts.find((x:any)=>x.id===concept.parent_id)?.name||concept.parent_id):'')+'] — '+status;
    }).join('\n'),2000);
  }
  throw new Error('Unknown get what');
}

type SourcePage = {source_id: string; page: number; label: string | null; body: string};
type PageResult = {data: SourcePage[] | null; error: {message: string} | null};

function sourcePageQuery(c: Context, sourceIds: string[], ascending = true) {
 return scoped(c, 'source_pages', 'source_id,page,label,body').in('source_id', sourceIds).order('page', {ascending});
}

async function pageRows(query: PromiseLike<PageResult>): Promise<SourcePage[]> {
 const {data, error} = await query;
 if (error) throw Error(error.message);
 return data ?? [];
}

type PageWindow = {sourceId: string; fromPage: number; toPage?: number};

async function firstPagePerSource(c: Context, windows: PageWindow[], labels: string[], ascending = true) {
 const first = new Map<string, SourcePage>();
 // Bound the PostgREST filter length. Drop sources as soon as their first match is known.
 const batchSize = 24;
 for (let offset = 0; offset < windows.length; offset += batchSize) {
  let pending = windows.slice(offset, offset + batchSize);
  while (pending.length) {
   let query = sourcePageQuery(c, pending.map(window => window.sourceId), ascending).in('label', labels);
   if (pending.some(window => window.fromPage > 1 || window.toPage !== undefined)) {
    const filters = pending.map(({sourceId, fromPage, toPage}) => {
     const upper = toPage === undefined ? '' : ',page.lte.' + toPage;
     return `and(source_id.eq.${sourceId},page.gte.${fromPage}${upper})`;
    });
    query = query.or(filters.join(','));
   }
   const rows = await pageRows(query.limit(pending.length));
   for (const row of rows) {
    if (!first.has(row.source_id)) first.set(row.source_id, row);
   }
   if (rows.length < pending.length) break;
   pending = pending.filter(window => !first.has(window.sourceId));
  }
 }
 return first;
}

async function advanceClosingPages(c: Context, ends: Map<string, SourcePage>, preceding: Iterable<SourcePage>, label: string) {
 const after = new Map<string, number>();
 for (const row of preceding) {
  const end = ends.get(row.source_id);
  if (end && end.page < row.page) after.set(row.source_id, Math.max(row.page, after.get(row.source_id) ?? 0));
 }
 const windows = [...after].map(([sourceId, fromPage]) => ({sourceId, fromPage}));
 for (const [sourceId, last] of await firstPagePerSource(c, windows, [label])) ends.set(sourceId, last);
}

function orderPrintedPages(pages: SourcePage[], from: string, to: string): SourcePage[] {
 // Two explicitly requested bounds can have the same numeric value but different spellings.
 const requestedLabel = (row: SourcePage) =>
  row.label === from || row.label === to ? row.label : String(Number(row.label));
 const bySource = new Map<string, SourcePage[]>();
 for (const row of pages) {
  const rows = bySource.get(row.source_id);
  if (rows) rows.push(row);
  else bySource.set(row.source_id, [row]);
 }
 const books = [...bySource.values()].map(rows => {
  rows.sort((a, b) => a.page - b.page);
  const labels = new Set(rows.map(requestedLabel));
  return {rows, bounds: Number(labels.has(from)) + Number(labels.has(to)), coverage: labels.size};
 }).sort((a, b) => b.bounds - a.bounds || b.coverage - a.coverage || a.rows[0].page - b.rows[0].page ||
  a.rows[0].source_id.localeCompare(b.rows[0].source_id));

 // Keep the best matching book together and reserve room for every requested number before duplicates.
 const first = new Map<string, SourcePage>();
 const duplicates: SourcePage[] = [];
 for (const {rows} of books) {
  for (const row of rows) {
   const label = requestedLabel(row);
   if (first.has(label)) duplicates.push(row);
   else first.set(label, row);
  }
 }
 const distinct = [...first.values()];
 if (distinct.some(row => row.source_id !== distinct[0].source_id)) {
  distinct.sort((a, b) => Number(a.label) - Number(b.label) || Number(b.label === from) - Number(a.label === from));
 }
 return distinct.concat(duplicates);
}

async function addMissingPrintedPages(pages: SourcePage[], labels: string[], readOthers: () => Promise<SourcePage[]>) {
 const missing = new Set(labels.map(Number));
 for (const page of pages) missing.delete(Number(page.label));
 if (!missing.size) return;
 const others = await readOthers();
 for (const page of others) {
  if (missing.has(Number(page.label))) pages.push(page);
 }
}

async function printedRangePages(c: Context, sourceIds: string[], labels: string[], plainFallback = false): Promise<SourcePage[]> {
 // Query each requested label independently so copies of the first label cannot crowd out later ones.
 const literalCopies = (label: string) => pageRows(sourcePageQuery(c, sourceIds)
  .eq('label', label).order('source_id').limit(40));
 if (labels.length === 1) return literalCopies(labels[0]);

 const from = labels[0], to = labels[labels.length - 1];
 const intermediate = labels.slice(1, -1);
 const isPadded = (label: string | null) => /^0\d/.test(label ?? '');
 const paddedBounds = isPadded(from) || isPadded(to) || plainFallback;
 const sources = sourceIds.map(sourceId => ({sourceId, fromPage: 1}));
 const [literal, starts, ends] = await Promise.all([
  Promise.all(labels.map(literalCopies)).then(groups => groups.flat()), firstPagePerSource(c, sources, [from]), firstPagePerSource(c, sources, [to]),
 ]);
 await advanceClosingPages(c, ends, starts.values(), to);
 const bounds = [...starts.values()].flatMap(first => {
  const last = ends.get(first.source_id);
  return last ? [{sourceId: first.source_id, first, last,
   fromPage: Math.min(first.page, last.page) + 1, toPage: Math.max(first.page, last.page) - 1}] : [];
 });
 const partialRange = paddedBounds && bounds.length === 0;
 const hasBound = (sourceId: string) => starts.has(sourceId) || ends.has(sourceId);
 const windows: PageWindow[] = bounds.filter(({first, fromPage, toPage}) => fromPage <= toPage &&
  (paddedBounds || intermediate.some(label => !literal.some(row =>
   row.source_id === first.source_id && row.label === label && row.page >= fromPage && row.page <= toPage))));
 if (partialRange && intermediate.length) {
  // A closing label can repeat before and after the saved interior pages.
  const closingSources = sources.filter(window => ends.has(window.sourceId));
  const lastClosings = await firstPagePerSource(c, closingSources, [to], false);
  for (const {sourceId} of sources) {
   const start = starts.get(sourceId), end = lastClosings.get(sourceId);
   windows.push({sourceId, fromPage: (start?.page ?? 0) + 1, toPage: end ? end.page - 1 : undefined});
  }
 }

 const width = Math.min(from.length, to.length);
 const candidates = (await Promise.all(intermediate.map(async label => {
  const spelling = label.padStart(width, '0');
  const preferred = await firstPagePerSource(c, windows, [spelling]);
  const remaining = windows.filter(window => !preferred.has(window.sourceId));
  const anchored = remaining.filter(window => hasBound(window.sourceId));
  const fallback = await firstPagePerSource(c, anchored, printedPageLabels(label));
  // With neither endpoint, keep the old plain-number fallback if no better match exists.
  if (partialRange && !preferred.size && !fallback.size && spelling !== label) {
   const unbounded = remaining.filter(window => !hasBound(window.sourceId));
   const plain = await firstPagePerSource(c, unbounded, [label]);
   return [...plain.values()];
  }
  return [...preferred.values(), ...fallback.values()];
 }))).flat();

 if (partialRange) {
  await advanceClosingPages(c, ends, candidates, to);
  const pages = [...starts.values(), ...candidates, ...ends.values()];
  if (plainFallback) return orderPrintedPages(pages, from, to);
  const paddedSources = new Set(pages.filter(row => isPadded(row.label)).map(row => row.source_id));
  if (!paddedSources.size) {
   const plain = pageRange(String(Number(from)), String(Number(to)));
   const canonical = await printedRangePages(c, sourceIds, plain, true);
   // A book with plain bounds may cover only part of the range another book supplied.
   const bookPage = (row: SourcePage) => row.source_id + ':' + Number(row.label);
   const covered = new Set(canonical.map(bookPage));
   const combined = canonical.concat(pages.filter(row => !covered.has(bookPage(row))));
   return orderPrintedPages(combined, plain[0], plain[plain.length - 1]);
  }
  // Fill a missing padded bound with its plain spelling only on the matching side of saved pages.
  const edges = new Map<string, {first: number; last: number}>();
  for (const {source_id, page} of pages) {
   if (!paddedSources.has(source_id)) continue;
   const known = edges.get(source_id);
   edges.set(source_id, {first: Math.min(known?.first ?? page, page), last: Math.max(known?.last ?? page, page)});
  }
  const plainFrom = String(Number(from)), plainTo = String(Number(to));
  if (!starts.size && plainFrom !== from && plainFrom !== to) {
   const before = [...edges].map(([sourceId, {first}]) => ({sourceId, fromPage: 1, toPage: first - 1}));
   const matches = await firstPagePerSource(c, before, [plainFrom], false);
   pages.push(...matches.values());
  }
  if (!ends.size && plainTo !== to && plainTo !== from) {
   const after = [...edges].map(([sourceId, {last}]) => ({sourceId, fromPage: last + 1}));
   const matches = await firstPagePerSource(c, after, [plainTo]);
   pages.push(...matches.values());
  }
  const plainSources = sourceIds.filter(sourceId => !paddedSources.has(sourceId));
  if (plainSources.length) {
   await addMissingPrintedPages(pages, labels, () =>
    printedRangePages(c, plainSources, pageRange(plainFrom, plainTo), true));
  }
  return orderPrintedPages(pages, from, to);
 }
 const replacements = new Map<string, SourcePage[]>();
 for (const {sourceId, first, last} of bounds) {
  const matches = candidates.filter(row => row.source_id === sourceId);
  if (paddedBounds || matches.some(row => isPadded(row.label))) {
   replacements.set(sourceId, [first, ...matches, last]);
  }
 }
 if (!replacements.size) return orderPrintedPages(literal, from, to);
 const completeSources = new Set(bounds.map(bound => bound.sourceId));
 const complete = literal.filter(row => completeSources.has(row.source_id) && !replacements.has(row.source_id));
 const partial = literal.filter(row => !completeSources.has(row.source_id) &&
  (!paddedBounds || row.label === from || row.label === to));
 const pages = [...complete, ...[...replacements.values()].flat(), ...partial];
 if (paddedBounds && completeSources.size < sourceIds.length) {
  // Only books missing a bound remain. Resolve their own windows for numbers the complete books lack.
  const partialSources = sourceIds.filter(sourceId => !completeSources.has(sourceId));
  await addMissingPrintedPages(pages, labels, () => printedRangePages(c, partialSources, labels, plainFallback));
 }
 return orderPrintedPages(pages, from, to);
}

export async function readPages(c:Context,a:any):Promise<string>{
 const p=await project(c,a.project);
 const selected = a.source ? [await source(c,p,a.source)] :
  await paged(c,'sources','id,short,title,has_text,page_count',q=>q.eq('project_id',p.id));
 if(!selected.length)throw Error('No sources in this project');
 const readable=selected.filter((x:any)=>x.has_text&&x.page_count!==0);
 if(!readable.length)return 'These PDFs have no extractable text. Ask the student to paste the passage or read the attached PDFs.';
 const labels=pageRange(a.from,a.to);
 if(a.pdf&&labels.some((x:string)=>!validPdfPageIndex(x)))
   throw Error('PDF page indexes must be positive integers');
 const sourceIds = readable.map((x:any)=>x.id);
 let pages: SourcePage[];
 if (a.pdf) {
  const indexes = [...new Set(labels.map(Number))];
  const copies = await Promise.all(indexes.map(index => pageRows(sourcePageQuery(c, sourceIds)
   .eq('page', index).order('source_id').limit(5))));
  const distinct = copies.flatMap(group => group.slice(0, 1));
  pages = distinct.concat(copies.flatMap(group => group.slice(1)));
 } else {
  pages = await printedRangePages(c, sourceIds, labels);
 }
 if (!pages.length) throw Error('No pages found. Use get(what=outline) for page indexes.');
 const parts:string[]=[];
 for(const row of pages.slice(0,5)){
  const src=readable.find((x:any)=>x.id===row.source_id);
  const head='=== '+(src?.short||'?')+' "'+cut(src?.title||'',50)+'" p.'+(row.label||row.page)+' (pdf '+row.page+') ===\\n';
  const room=12000-parts.join('\\n').length-head.length-80;
  if(room<=0)break;
  parts.push(head+String(row.body||'').slice(0,room));
  if(String(row.body||'').length>room){parts.push('[cut, call again by source from p.'+(Number(row.page)+1)+']');break}
 }
 return parts.join('\\n').slice(0,12000);
}
export async function search(c:Context,a:any):Promise<string>{
  if(['push_devices','notify_holds','notifications'].includes(a.resource))
    return readNotificationRecords(c,a,'search');
  if(a.resource&&a.resource!=='tasks'&&a.resource!=='study_entries'&&
   a.resource!=='calendar_blocks')
   return readRegisteredResource(c,a,'search');
  if(a.resource==='tasks')return readTaskRecords(c,a,'search');
  if(a.resource==='study_entries'||a.resource==='calendar_blocks')return readStudyRecords(c,a,'search');
  const p=await project(c,a.project);
  const allSources=(await scoped(c,'sources').eq('project_id',p.id)).data||[];
  const sources=a.source?allSources.filter((x:any)=>x.short===a.source):allSources;
  if(a.source&&!sources.length)throw Error('Unknown source '+a.source+'; choose: '+allSources.map((x:any)=>x.short).join(', '));
  if(!sources.length)return 'No PDFs in this project; check the book attached to chat.';
  const ids=sources.map((x:any)=>x.id);
  const {data,error}=await c.db.rpc('mcp_search_source_pages',{
    p_owner:c.userId,p_sources:ids,p_query:a.query,p_limit:Math.min(a.limit||5,8),
  });
  if(error)throw new Error(error.message);
  if(!data?.length)return 'No matching pages. Try shorter search terms.';
  const lines=data.map((x:any)=>{
    const src=sources.find((y:any)=>y.id===x.source_id);
    return (src?.short||'?')+' "'+cut(src?.title||'',35)+'" p.'+(x.label||x.page)+' (pdf '+x.page+'): …'+String(x.snippet??'')+'…';
  });
  return capped(lines.join('\n'),1500);
}
