import {liveClient} from '../../../data/live/client';

export type Category = {id: string; label: string; chat_readable: boolean};
export type Memory = {id: string; category_id: string | null; title: string; body: string; source_label?: string};
type MemoryData = {categories: Category[]; memories: Memory[]; decidedProposals?: string[]};
export type MemoryProposal = {id: string; title: string; payload: {body?: string; source?: string}};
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

export async function loadMemories(demo: boolean, offset: number): Promise<Memory[]> {
  if (demo) return demoData().memories.slice(offset, offset + MEMORY_PAGE_SIZE + 1);
  const {data, error} = await liveClient().from('life_memory_index_v').select('id,category_id,title,body,source_label')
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
