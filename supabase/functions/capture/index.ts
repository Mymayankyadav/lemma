import {createClient} from 'npm:@supabase/supabase-js@2.118.0';
import {handleCapture} from './handler.ts';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: {persistSession: false, autoRefreshToken: false},
});

Deno.serve(request => handleCapture(request, async (hash, id, capture) => {
  const {data, error} = await db.rpc('life_submit_capture', {
    p_hash: hash,
    p_id: id,
    p_kind: capture.kind === 'text' ? 'text_verbatim' : capture.kind,
    p_content: capture.content,
    p_filename: capture.kind === 'file' ? capture.filename : null,
  });
  if (error) throw error;
  return data as {id: string} | null;
}));
