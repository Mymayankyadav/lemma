import {liveClient} from '../../../data/live/client';

export type Category = {id: string; label: string; chat_readable: boolean};
export type Memory = {id: string; category_id: string | null; title: string; body: string};
type MemoryData = {categories: Category[]; memories: Memory[]};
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
  const {data, error} = await liveClient().from('memories').select('id,category_id,title,body')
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
