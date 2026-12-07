import {lexer, type Token, type Tokens} from 'marked';
import type {ReaderPlan, ReaderPlanBlock} from '../../../data/reader';
import {theoremKind} from '../../../reader/doc/headings';
import {cleanTex, TexCursor, verbatimEnvs} from '../../../reader/doc/latex-syntax';
import {indexSections, readingProgressKey, type ReadingLayer, type ReadingProgress, type ReadingSection} from '../shared/readingModel';

export const MAX_PLAN_BLOCKS = 40;
const maxMinutes = 2_147_483_647;
const minuteMs = 60_000;
const layerOrder = ['crash', 'explained', 'original'] as const;
const theoremKinds = new Set(['theorem', 'lemma', 'proposition', 'corollary']);

export type PlanSection = ReadingSection & {
  theoremCount?: number;
  availableLayers?: readonly ReadingLayer[];
};
export type PlanBudgetInput = {hours: number} | {endsAt: string};
export type PlanReadingProgress = ReadingProgress & {blockId?: string};
export type PlanBlockReplacement = {previousBlockId: string; sectionId: string; blockId: string};

export function planLayerSections(sections: readonly PlanSection[], plans: readonly Pick<ReaderPlan, 'blocks'>[]) {
  const ids = new Set(indexSections(sections).contents.map(({section}) => section.id));
  for (const plan of plans) for (const block of plan.blocks) for (const id of block.section_ids) ids.add(id);
  return sections.filter(section => ids.has(section.id));
}

type PlanSources = {
  sections: readonly PlanSection[];
  examSectionIds?: readonly string[];
  progress?: readonly PlanReadingProgress[];
};

function minutesBetween(end: number, start: number) {
  const minutes = Math.floor((end - start) / minuteMs);
  return Number.isFinite(minutes) ? Math.max(0, minutes) : 0;
}

export function planBudget(input: PlanBudgetInput, nowMs: number) {
  const end = new Date('hours' in input ? nowMs + input.hours * 60 * minuteMs : Date.parse(input.endsAt));
  const minutes = minutesBetween(end.getTime(), nowMs);
  return minutes > 0 && minutes <= maxMinutes ? {minutes, ends_at: end.toISOString()} : null;
}

/** Whole minutes available to allocate to blocks. */
export function remainingPlanMinutes(endsAt: string, nowMs: number) {
  return minutesBetween(Date.parse(endsAt), nowMs);
}

export function planReadingLayer(section: PlanSection) {
  for (const layer of layerOrder) {
    if (layer !== 'original' && section.availableLayers && !section.availableLayers.includes(layer)) continue;
    const minutes = section.minutes[layer];
    if (minutes !== undefined && Number.isFinite(minutes) && minutes > 0) return {layer, minutes};
  }
  return null;
}

function withoutFencedCode(tokens: readonly Token[]): string {
  return tokens.map(token => {
    if (token.type === 'code' && token.codeBlockStyle !== 'indented') return '\n';
    if (token.type === 'blockquote') return '\n' + withoutFencedCode((token as Tokens.Blockquote).tokens) + '\n';
    if (token.type === 'list') {
      return '\n' + (token as Tokens.List).items.map(item => withoutFencedCode(item.tokens)).join('\n') + '\n';
    }
    return token.raw;
  }).join('');
}

/** Fallback for saved bodies that lack structured theorem children. */
export function countSectionTheorems(body: string) {
  const label = /^[\t ]*(?:>[\t ]*)*(?:[-+*][\t ]+|\d+\.[\t ]+)?(?:#{1,6}[\t ]+)?(?:\*\*|__)?(?:theorem|lemma|proposition|corollary)(?=[\t ]+(?:\d|\()|[\t ]*(?:[:.]|\*\*|__|$))/gim;
  const source = /`{3}|~{3}/.test(body) ? withoutFencedCode(lexer(body, {gfm: true})) : body;
  if (!/\\(?:begin|verb\*?)(?![A-Za-z@])/.test(source)) return [...source.matchAll(label)].length;

  const tex = new TexCursor(cleanTex(source));
  const visible: string[] = [];
  const theorems: string[] = [];
  let start = 0;
  let environments = 0;
  let theoremStart = 0;

  function hide(from: number, to: number) {
    visible.push(tex.source.slice(start, from), tex.source.slice(from, to).replace(/[^\n]/g, ' '));
    start = to;
  }

  for (let slash = tex.source.indexOf('\\'); slash >= 0; slash = tex.source.indexOf('\\', tex.index)) {
    tex.index = slash;
    const command = tex.command();
    if (!command) {
      tex.index++;
      continue;
    }
    if (command === 'begin' || command === 'end') {
      const name = tex.argument()?.trim();
      if (!name) continue;
      if (command === 'begin' && (verbatimEnvs.has(name) || name === 'comment')) {
        tex.environment(name, true);
      } else {
        const kind = theoremKind(name.replace(/\*$/, ''));
        if (!kind || !theoremKinds.has(kind)) continue;
        if (command === 'begin') {
          if (!theorems.length) theoremStart = slash;
          theorems.push(name);
          environments++;
        } else if (theorems.at(-1) === name) {
          theorems.pop();
          if (!theorems.length) hide(theoremStart, tex.index);
        }
        continue;
      }
    } else if (command === 'verb' || command === 'verb*') tex.verbatim();
    else if (command === 'url' || command === 'href') tex.argument();
    else continue;

    if (!theorems.length) hide(slash, tex.index);
  }
  if (theorems.length) hide(theoremStart, tex.source.length);
  visible.push(tex.source.slice(start));
  // Labels within an environment are part of the already counted result.
  return environments + [...visible.join('').matchAll(label)].length;
}

function indexProgress(progress: readonly PlanReadingProgress[], blockId?: string) {
  const rows = progress.filter(row => row.blockId === undefined || row.blockId === blockId);
  return {
    done: new Set(rows.filter(row => row.state === 'done').map(row => row.sectionId)),
    started: new Set(rows.filter(row => row.state === 'reading' || row.state === 'skimmed' || row.state === 'done')
      .map(row => row.sectionId)),
    seconds: new Map(rows.map(row => [readingProgressKey(row.sectionId, row.layer), row.seconds])),
  };
}

type PlanProgress = ReturnType<typeof indexProgress>;

function terminal(block: ReaderPlanBlock) {
  return block.state === 'done' || block.state === 'skipped';
}

/** The schedule order remains authoritative even if a later section was read before. */
export function currentPlanBlock(blocks: readonly ReaderPlanBlock[]) {
  return blocks.find(block => !terminal(block));
}

export function planReadingBlock(blocks: readonly ReaderPlanBlock[], sectionId: string, blockId?: string | null) {
  if (blockId != null) {
    const origin = blocks.findIndex(block => block.id === blockId);
    if (origin < 0) return undefined;
    // Next carries its origin while the preceding reading save may still be in flight.
    const scheduled = blocks.slice(origin).find(block => block.section_ids.includes(sectionId));
    if (scheduled) return scheduled;
  }
  const current = currentPlanBlock(blocks);
  if (current?.section_ids.includes(sectionId)) return current;
  const matching = blocks.filter(block => !terminal(block) && block.section_ids.includes(sectionId));
  return matching.length === 1 ? matching[0] : undefined;
}

export function finishPlanReading(
  blocks: readonly ReaderPlanBlock[], sectionId: string, blockId?: string | null, completed?: ReadonlySet<string>,
) {
  const target = planReadingBlock(blocks, sectionId, blockId);
  if (!target || terminal(target)) return [...blocks];
  const allRead = target.section_ids.every(id => id === sectionId || completed?.has(id));
  const state: ReaderPlanBlock['state'] = !target.check_id && allRead ? 'done' : 'doing';
  const updated = blocks.map<ReaderPlanBlock>(block => block === target && block.state !== state ? {...block, state} : block);
  if (state !== 'done' || target !== currentPlanBlock(blocks)) return updated;
  const next = currentPlanBlock(updated);
  return updated.map(block => block === next && block.state === 'todo' ? {...block, state: 'doing' as const} : block);
}

function withProgress(block: ReaderPlanBlock, progress: PlanProgress): ReaderPlanBlock {
  if (terminal(block)) return block;
  if (!block.check_id && block.section_ids.every(id => progress.done.has(id))) return {...block, state: 'done'};
  if (block.state === 'todo' && block.section_ids.some(id => progress.started.has(id))) return {...block, state: 'doing'};
  return block;
}

export function applyPlanProgress(blocks: readonly ReaderPlanBlock[], progress: readonly PlanReadingProgress[]) {
  return blocks.map(block => withProgress(block, indexProgress(progress, block.id)));
}

function outlinePriorities(index: ReturnType<typeof indexSections>, examSectionIds: readonly string[]) {
  const outline = new Set(index.contents.map(({section}) => section.id));
  const counts = new Map<string, number>();
  const exam = new Set(examSectionIds);
  for (const {section} of [...index.ordered].reverse()) {
    // The import stores typed theorems under their containing reading section.
    const count = (counts.get(section.id) ?? 0) + Number(theoremKinds.has(section.kind));
    counts.set(section.id, count);
    if (section.parentId && !outline.has(section.id)) {
      counts.set(section.parentId, (counts.get(section.parentId) ?? 0) + count);
      if (exam.has(section.id)) exam.add(section.parentId);
    }
  }
  return {counts, exam};
}

type SectionRating = {order: number; reading: ReturnType<typeof planReadingLayer>; theorems: number; exam: boolean};

function rateSections(sections: readonly PlanSection[], examSectionIds: readonly string[]) {
  const index = indexSections(sections);
  const {counts, exam} = outlinePriorities(index, examSectionIds);
  const ratings = new Map<string, SectionRating>(index.ordered.map(({section}: {section: PlanSection}, order) => {
    const reading = planReadingLayer(section);
    const theorems = Math.max(counts.get(section.id) ?? 0, section.theoremCount ?? 0);
    return [section.id, {order, reading, theorems, exam: exam.has(section.id)}] as const;
  }));
  return {ratings, contents: index.contents};
}

function readingMinutes(sectionId: string, {reading}: SectionRating, progress: PlanProgress) {
  if (progress.done.has(sectionId)) return 0;
  if (!reading) return null;
  const seconds = progress.seconds.get(readingProgressKey(sectionId, reading.layer)) ?? 0;
  return Math.max(1, Math.ceil(reading.minutes - seconds / 60));
}

type Candidate = {block: ReaderPlanBlock; exam: boolean; theorems: number; order: number; existing?: boolean};
type FreshSection = {id: string; progress: PlanProgress};

function newCandidates({contents, ratings}: ReturnType<typeof rateSections>, progress: PlanProgress,
  alternatives = new Map<string, FreshSection>()): Candidate[] {
  return contents.flatMap(({section}) => {
    const rating = ratings.get(section.id);
    if (!rating) return [];
    const alternative = alternatives.get(section.id);
    const reading = alternative?.progress ?? progress;
    const minutes = readingMinutes(section.id, rating, reading);
    if (!minutes) return [];
    const {exam, theorems, order} = rating;
    const block: ReaderPlanBlock = {
      id: alternative?.id ?? section.id,
      title: section.title.trim() || section.label?.trim() || 'Untitled section',
      section_ids: [section.id],
      minutes,
      state: reading.started.has(section.id) ? 'doing' : 'todo',
    };
    return [{block, exam, theorems, order}];
  });
}

function schedule(candidates: Candidate[], minutes: number, slots: number, reserved = new Set<string>()) {
  candidates.sort((a, b) => Number(b.exam) - Number(a.exam) || b.theorems - a.theorems || a.order - b.order);
  const chosen: ReaderPlanBlock[] = [];
  const covered = new Set<string>();
  const ids = new Set<string>();
  for (const {block, existing} of candidates) {
    const usesSlot = !reserved.has(block.id);
    if ((usesSlot && slots <= 0) || block.minutes > minutes || ids.has(block.id) ||
      (!existing && block.section_ids.some(id => covered.has(id)))) continue;
    minutes -= block.minutes;
    if (usesSlot) slots--;
    block.section_ids.forEach(id => covered.add(id));
    ids.add(block.id);
    chosen.push(block);
  }
  return chosen;
}

export function buildPlanBlocks({sections, minutes, examSectionIds = [], progress = [], includeRead = false}: PlanSources & {minutes: number; includeRead?: boolean}) {
  if (!Number.isFinite(minutes) || minutes < 1 || minutes > maxMinutes) return [];
  // A new study plan may review previously read material; existing-plan calculations can still use completion.
  const index = indexProgress(includeRead ? progress.filter(row => row.state !== 'done') : progress);
  const rated = rateSections(sections, examSectionIds);
  return schedule(newCandidates(rated, index), Math.floor(minutes), MAX_PLAN_BLOCKS);
}

function rateExistingBlock(block: ReaderPlanBlock, ratings: ReadonlyMap<string, SectionRating>, progress: PlanProgress): Candidate | null {
  let minutes = 0, theorems = 0, order = Infinity, exam = false;
  let untimed = false;
  for (const id of new Set(block.section_ids)) {
    const rating = ratings.get(id);
    if (!rating) return null;
    const remaining = readingMinutes(id, rating, progress);
    if (remaining == null) untimed = true;
    else minutes += remaining;
    theorems += rating.theorems;
    order = Math.min(order, rating.order);
    exam ||= rating.exam;
  }
  // Imported typed subsections can have no per-layer estimates. A refined block still has a valid duration.
  if (untimed) minutes = block.minutes;
  if (!minutes && block.check_id) minutes = 1;
  return minutes > 0 ? {block: {...block, minutes}, exam, theorems, order, existing: true} : null;
}

function splitOrigins(blocks: readonly ReaderPlanBlock[]) {
  const origins = new Map<string, string | null>();
  for (const block of blocks) {
    if (terminal(block) || block.check_id || block.section_ids.length < 2) continue;
    for (const id of new Set(block.section_ids)) origins.set(id, origins.has(id) ? null : block.id);
  }
  return origins;
}

function allocateBlockId(base: string, occupied: Set<string>) {
  let id = base;
  for (let copy = 1; occupied.has(id); copy++) id = `${base}:${copy}`;
  occupied.add(id);
  return id;
}

/** Only a genuinely added singleton can replace part of a dropped, unambiguous group. */
export function replanBlockReplacements(before: readonly ReaderPlanBlock[], after: readonly ReaderPlanBlock[]): PlanBlockReplacement[] {
  const previous = new Set(before.map(block => block.id));
  const current = new Set(after.map(block => block.id));
  const origins = splitOrigins(before.filter(block => !current.has(block.id)));
  return after.flatMap(block => {
    const [sectionId] = block.section_ids;
    const previousBlockId = origins.get(sectionId);
    return block.section_ids.length === 1 && !previous.has(block.id) && previousBlockId && !current.has(previousBlockId)
      ? [{previousBlockId, sectionId, blockId: block.id}] : [];
  });
}

export function replanBlocks({sections, plan, nowMs, examSectionIds = [], progress = []}: PlanSources & {
  plan: Pick<ReaderPlan, 'ends_at' | 'minutes' | 'blocks'>;
  nowMs: number;
}) {
  const indexed = plan.blocks.map(block => {
    const reading = indexProgress(progress, block.id);
    return {block: withProgress(block, reading), reading};
  });
  const blocks = indexed.map(({block}) => block);
  const history = blocks.filter(terminal);
  const checked = blocks.filter(block => !terminal(block) && block.check_id);
  const rated = rateSections(sections, examSectionIds);
  const titles = new Map(sections.map(section => [section.id, section.title]));
  const readParts = new Map<string, ReaderPlanBlock>();
  for (const {block, reading} of indexed) {
    if (terminal(block) || block.check_id) continue;
    const evidence = block.read_sections?.filter(entry => reading.done.has(entry.section_id));
    if (!evidence?.length) continue;
    const sectionIds = [...new Set(evidence.map(entry => entry.section_id))];
    const minutes = sectionIds.reduce((sum, id) => sum + (rated.ratings.get(id)?.reading?.minutes ?? 0), 0);
    readParts.set(block.id, {...block, state: 'done', section_ids: sectionIds, read_sections: evidence,
      title: sectionIds.map(id => titles.get(id)).filter(Boolean).join(', ') || block.title,
      minutes: minutes ? Math.min(block.minutes, Math.ceil(minutes)) : block.minutes});
  }
  const existing = indexed.flatMap(({block, reading}) => {
    if (terminal(block)) return [];
    const candidate = rateExistingBlock(block, rated.ratings, reading);
    return candidate ? [candidate] : [];
  });
  // Unchecked groups may no longer fit; retain their individual sections as alternatives.
  // Checked groups keep their identity and members so saved checks are never detached.
  const retained = [...history, ...checked];
  const ids = new Set(retained.map(block => block.id));
  const unavailable = new Set(retained.flatMap(block => block.section_ids));
  for (const row of progress) if (row.blockId !== undefined && row.state === 'done') unavailable.add(row.sectionId);
  const common = indexProgress(progress);
  const originals = new Map(indexed.map(({block, reading}) => [block.id, reading]));
  const origins = splitOrigins(blocks);
  const occupied = new Set(plan.blocks.map(block => block.id));
  const alternatives = new Map<string, FreshSection>();
  for (const {section} of rated.contents) {
    const origin = origins.get(section.id);
    if (unavailable.has(section.id) || (!origin && !occupied.has(section.id))) continue;
    const base = 'replan:' + JSON.stringify([section.id, origin ?? null, nowMs]);
    const id = allocateBlockId(base, occupied);
    alternatives.set(section.id, {id, progress: origin ? originals.get(origin) ?? common : common});
  }
  const fresh = newCandidates(rated, common, alternatives).filter(({block}) =>
    !ids.has(block.id) && !unavailable.has(block.section_ids[0]));
  // Completed work is already removed from the workload. The deadline is the clock budget.
  const minutes = Math.min(plan.minutes, remainingPlanMinutes(plan.ends_at, nowMs));
  // A displaced group needs one history slot for members already finished on another device.
  const reserved = new Set([...checked.map(block => block.id), ...readParts.keys()]);
  const active = schedule([...existing, ...fresh], minutes, MAX_PLAN_BLOCKS - history.length - reserved.size, reserved);
  const skipped = (block: ReaderPlanBlock): ReaderPlanBlock => ({...block, state: 'skipped'});
  // When nothing fits, keep the plan's history and mark the remaining blocks skipped.
  if (!active.length) return blocks.map(block => terminal(block) ? block : skipped(block));
  const activeIds = new Set(active.map(block => block.id));
  const completed = [...readParts.values()].filter(block => !activeIds.has(block.id))
    .map(block => ({...block, id: allocateBlockId('replan-read:' + block.id, occupied)}));
  const displaced = checked.filter(block => !activeIds.has(block.id));
  return [...history, ...completed, ...active, ...displaced.map(skipped)];
}
