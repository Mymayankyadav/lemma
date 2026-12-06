import {createClient} from 'npm:@supabase/supabase-js@2.118.0';
import {handleEmbed, type MemoryReference} from './handler.ts';
import {embedText} from './model.ts';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: {persistSession: false, autoRefreshToken: false},
});
const args = (reference: MemoryReference) => ({
  p_owner: reference.user_id,
  p_id: reference.id,
  p_revision: reference.revision,
});

Deno.serve(request => handleEmbed(request, {
  secret: Deno.env.get('LIFE_EMBED_WEBHOOK_SECRET') ?? '',
  load: async reference => {
    const {data, error} = await db.rpc('life_embedding_source', args(reference));
    if (error) throw error;
    return data as string | null;
  },
  embed: embedText,
  save: async (reference, vector) => {
    const {data, error} = await db.rpc('life_store_embedding', {...args(reference), p_values: vector});
    if (error) throw error;
    return data === true;
  },
}));
