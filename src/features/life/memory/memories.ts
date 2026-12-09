import {LifeUnconfirmedCommand, lifeAccountGuard, runLifeCommand} from '../../../data/life/lifeCommands';
import type {LifeActionReceipt} from '../../../data/life/rowActions';
import {liveClient} from '../../../data/live/client';

export type Category = {id: string; label: string; chat_readable: boolean};
export type Memory = {id: string; category_id: string | null; title: string; body: string; source_label?: string; updated_at?: string};
type MemoryData = {categories: Category[]; memories: Memory[]; decidedProposals?: string[]; proposalActions?: Record<string, ProposalAction>;
  savedChanges?: Record<string, string>};
export type MemoryProposal = {id: string; title: string; payload: {body?: string; source?: string; source_url?: string}};
export type MemoryProposalEdit = {title: string; body: string; categoryId?: string | null};
type ProposalAction = {proposalId: string; request: string; saved?: Memory; undone?: boolean};
const exampleProposal: MemoryProposal = {id: 'example-browsing', title: 'Prefers lecture series',
  payload: {body: 'Long lectures are easier to revisit than short clips.', source: 'From browsing'}};
export const MEMORY_PAGE_SIZE = 50;
const CATEGORY_BATCH_SIZE = 100;
const STORAGE = 'lemma.example.life-memories.v1';
const example: MemoryData = {
  categories: [{id: 'study', label: 'Study', chat_readable: true}],
  memories: [{id: 'limits', category_id: 'study', title: 'A note on limits', body: 'Write down the choice of epsilon before starting.'}],
};
const demoData = (): MemoryData => JSON.parse(localStorage.getItem(STORAGE) ?? JSON.stringify(example)) as MemoryData;
const persist = (data: MemoryData) => localStorage.setItem(STORAGE, JSON.stringify(data));

export async function loadCategories(demo: boolean): Promise<Category[]> {
  if (demo) return demoData().categories;
  const db = liveClient();
  const categories: Category[] = [];
  for (let offset = 0; ; offset += CATEGORY_BATCH_SIZE) {
    const {data, error} = await db.from('memory_categories').select('id,label,chat_readable')
      .order('label').order('id').range(offset, offset + CATEGORY_BATCH_SIZE - 1);
    if (error) throw new Error('Memory categories could not be loaded');
    categories.push(...data);
    if (data.length < CATEGORY_BATCH_SIZE) return categories;
  }
}

export async function loadMemories(demo: boolean, offset: number, v8 = false, titlePattern?: string): Promise<Memory[]> {
  if (demo) return demoData().memories.slice(offset, offset + MEMORY_PAGE_SIZE + 1);
  const index = liveClient().from('life_memory_index_v');
  let query = v8 ? index.select('id,category_id,title,body,source_label,updated_at') :
    index.select('id,category_id,title,body,source_label');
  if (titlePattern) query = query.ilike('title', titlePattern);
  const {data, error} = await query
    .order('updated_at', {ascending: false}).order('id').range(offset, offset + MEMORY_PAGE_SIZE);
  if (error) throw new Error('Memories could not be loaded');
  return data as Memory[];
}

export async function setChatAccess(demo: boolean, id: string, enabled: boolean) {
  if (demo) {
    const data = demoData();
    persist({...data, categories: data.categories.map(category =>
      category.id === id ? {...category, chat_readable: enabled} : category)});
    return;
  }
  const {data, error} = await liveClient().rpc('life_set_category_chat_access', {p_id: id, p_enabled: enabled});
  if (error || !data) throw new Error('Chat access could not be changed');
}

export async function createCategory(demo: boolean, label: string) {
  if (demo) {
    const data = demoData();
    if (!data.categories.some(category => category.label.toLowerCase() === label.toLowerCase())) {
      persist({...data, categories: [...data.categories, {id: crypto.randomUUID(), label, chat_readable: false}]});
    }
    return;
  }
  const {data, error} = await liveClient().rpc('life_create_memory_category', {p_label: label});
  if (error || !data) throw new Error('Category could not be saved');
}

export async function createMemory(demo: boolean, memory: Omit<Memory, 'id'>) {
  if (demo) {
    const data = demoData();
    persist({...data, memories: [{...memory, id: crypto.randomUUID()}, ...data.memories]});
    return;
  }
  const {data, error} = await liveClient().rpc('life_save_memory', {
    p_title: memory.title, p_body: memory.body, p_category: memory.category_id,
  });
  if (error || !data) throw new Error('Memory could not be saved');
}

export type SavedMemoryChange = {type: 'edit'; title: string; body: string; categoryId: string | null} | {type: 'delete'};

function demoSavedMemoryChange(memory: Memory, change: SavedMemoryChange): LifeActionReceipt {
  const data = demoData();
  const index = data.memories.findIndex(row => row.id === memory.id);
  const old = data.memories[index];
  if (!old || old.updated_at !== memory.updated_at) throw new Error('This memory has changed.');
  if (change.type === 'edit' && change.categoryId && !data.categories.some(category => category.id === change.categoryId)) {
    throw new Error('This memory category is no longer available.');
  }
  const version = new Date(Math.max(Date.now(), old.updated_at ? Date.parse(old.updated_at) + 1 : 0)).toISOString();
  const edited = change.type === 'edit' ? {...old, title: change.title, body: change.body,
    category_id: change.categoryId, updated_at: version} : undefined;
  const remaining = data.memories.filter(row => row.id !== memory.id);
  const operation = crypto.randomUUID();
  const changes = {...data.savedChanges, [memory.id]: operation};
  persist({...data, memories: edited ? [edited, ...remaining] : remaining, savedChanges: changes});
  let undone = false;
  return {undo: async () => {
    if (undone) return;
    const current = demoData();
    if (current.savedChanges?.[memory.id] !== operation) throw new Error('This memory has changed.');
    const memories = current.memories.filter(row => row.id !== memory.id);
    const following = new Set(data.memories.slice(index + 1).map(row => row.id));
    const nextIndex = memories.findIndex(row => following.has(row.id));
    memories.splice(nextIndex >= 0 ? nextIndex : memories.length, 0, old);
    const savedChanges = {...current.savedChanges};
    const previous = data.savedChanges?.[memory.id];
    if (previous) savedChanges[memory.id] = previous;
    else delete savedChanges[memory.id];
    persist({...current, memories, savedChanges});
    undone = true;
  }};
}

export async function applySavedMemoryChange(demo: boolean, memory: Memory, change: SavedMemoryChange): Promise<LifeActionReceipt> {
  if (change.type === 'edit') {
    change = {...change, title: change.title.trim(), body: change.body === memory.body ? change.body : change.body.trim()};
    if (!change.title || !change.body.trim() || Array.from(change.title).length > 160 || Array.from(change.body.trim()).length > 8000) {
      throw new Error('Enter a title and text for this memory.');
    }
  }
  if (demo) return demoSavedMemoryChange(memory, change);
  if (!memory.updated_at) throw new Error('Reload this memory before changing it.');
  const verify = lifeAccountGuard();
  const {type, ...values} = change;
  const {data, error} = await runLifeCommand('life_memory_change',
    {id: memory.id, version: memory.updated_at, change: type, ...values}, verify);
  if (error?.code === '40001' || data?.status === 'conflict') throw new Error('This memory has changed.');
  if (error || data?.status !== 'applied' || typeof data.operationId !== 'string') throw new Error('Memory could not be updated.');
  return {undo: async () => {
    verify();
    const result = await liveClient().rpc('life_undo_saved_change', {p_operation_id: data.operationId});
    verify();
    if (result.error || result.data !== true) throw new Error('This memory change could not be undone.');
  }};
}

export async function listMemoryProposals(demo: boolean): Promise<MemoryProposal[]> {
  if (demo) return demoData().decidedProposals?.includes(exampleProposal.id) ? [] : [exampleProposal];
  const {data, error} = await liveClient().from('life_proposals').select('id,title,payload')
    .eq('kind', 'memory').eq('status', 'pending').order('created_at', {ascending: false}).order('id').limit(10);
  if (error) throw new Error('Memory proposals could not be loaded.');
  return data as MemoryProposal[];
}

export async function decideMemoryProposal(demo: boolean, proposal: MemoryProposal, keep: boolean, edit?: {title: string; body: string}) {
  if (demo) {
    const data = demoData();
    if (data.decidedProposals?.includes(proposal.id)) return;
    const memories = keep ? [{
      id: proposal.id, category_id: null, title: edit?.title ?? proposal.title,
      body: edit?.body ?? proposal.payload.body ?? proposal.title, source_label: 'From browsing',
    }, ...data.memories] : data.memories;
    persist({...data, memories, decidedProposals: [...data.decidedProposals ?? [], proposal.id]});
    return;
  }
  const {error} = await liveClient().rpc('life_decide_memory_proposal', {
    p_id: proposal.id, p_keep: keep, p_title: edit?.title ?? null, p_body: edit?.body ?? null,
  });
  if (error) throw new Error('The memory proposal could not be updated.');
}

export function proposalText(proposal: MemoryProposal) {
  return typeof proposal.payload.body === 'string' && proposal.payload.body.trim()
    ? proposal.payload.body.trim() : proposal.title;
}

export async function applyMemoryProposal(demo: boolean, proposal: MemoryProposal, operationId: string,
  keep: boolean, edit?: MemoryProposalEdit) {
  if (demo) {
    const data = demoData();
    const request = JSON.stringify([keep, edit?.title ?? null, edit?.body ?? null, edit?.categoryId ?? null]);
    const receipt = data.proposalActions?.[operationId];
    const decided = data.decidedProposals ?? [];
    if (receipt?.proposalId === proposal.id && receipt.request === request && !receipt.undone && decided.includes(proposal.id)) return;
    if (receipt || decided.includes(proposal.id)) throw new Error('This suggestion has already changed.');
    const saved = keep ? {
      id: operationId, category_id: edit?.categoryId ?? null,
      title: edit?.title ?? proposal.title.slice(0, 160).trim(), body: edit?.body ?? proposalText(proposal).slice(0, 8000),
      source_label: proposal.payload.source === 'From browsing' ? 'From browsing' : 'Saved from a proposal',
    } : undefined;
    if (saved?.category_id && !data.categories.some(category => category.id === saved.category_id)) {
      throw new Error('This memory category is no longer available.');
    }
    persist({...data, memories: saved ? [saved, ...data.memories] : data.memories, decidedProposals: [...decided, proposal.id],
      proposalActions: {...data.proposalActions, [operationId]: {proposalId: proposal.id, request, saved}}});
    return;
  }
  const verify = lifeAccountGuard();
  verify();
  let result;
  try {
    result = await liveClient().rpc('life_apply_memory_proposal', {
      p_id: proposal.id, p_operation: operationId, p_keep: keep,
      p_title: edit?.title ?? null, p_body: edit?.body ?? null, p_category: edit?.categoryId ?? null,
    });
  } catch {
    verify();
    throw new LifeUnconfirmedCommand();
  }
  verify();
  const {data, error, status} = result;
  if (status === 0 || status === 408 || status >= 500 || (!error && data !== true)) throw new LifeUnconfirmedCommand();
  if (error?.code === '40001') throw new Error('This suggestion has already changed.');
  if (error || data !== true) throw new Error('Memory suggestion could not be updated.');
}

export async function undoMemoryProposal(demo: boolean, proposalId: string, operationId: string) {
  if (demo) {
    const data = demoData();
    const receipt = data.proposalActions?.[operationId];
    if (!receipt || receipt.proposalId !== proposalId) throw new Error('Memory decision could not be found.');
    if (receipt.undone) return;
    const saved = receipt.saved;
    if (!data.decidedProposals?.includes(proposalId) || (saved &&
      !data.memories.some(memory => memory.id === saved.id && JSON.stringify(memory) === JSON.stringify(saved)))) {
      throw new Error('This memory has changed.');
    }
    persist({...data, memories: saved ? data.memories.filter(memory => memory.id !== saved.id) : data.memories,
      decidedProposals: data.decidedProposals.filter(id => id !== proposalId),
      proposalActions: {...data.proposalActions, [operationId]: {...receipt, undone: true}}});
    return;
  }
  const verify = lifeAccountGuard();
  verify();
  const {data, error} = await liveClient().rpc('life_undo_memory_proposal', {p_id: proposalId, p_operation: operationId});
  verify();
  if (error?.code === '40001') throw new Error('This memory has changed.');
  if (error || data !== true) throw new Error('Memory decision could not be undone.');
}
