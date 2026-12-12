import { createClient } from 'npm:@supabase/supabase-js@2.118.0';
import { ImportProblem } from './arxiv.ts';
import { readerImport } from './handler.ts';
import { SourceUploadTooLarge } from './original.ts';
import { IMPORT_QUOTA_RESOURCE, reserveImport, type ImportReceipts } from './rate.ts';
import { SourceUploadConflict, storeOriginal } from './source.ts';

const url = Deno.env.get('SUPABASE_URL');
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
const auth = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };
const admin = url && serviceKey ? createClient(url, serviceKey, { auth }) : null;
const unavailable = () => new ImportProblem(503, 'arXiv import is temporarily unavailable. Try again.');
const app = (token: string) => {
  if (!url || !anonKey) throw unavailable();
  return createClient(url, anonKey, { auth, global: { headers: { Authorization: `Bearer ${token}` } } });
};

const receipts: ImportReceipts = {
  async usedSlots(userId, since) {
    if (!admin) throw unavailable();
    const result = await admin.from('command_receipts').select('result').eq('user_id', userId)
      .eq('resource', IMPORT_QUOTA_RESOURCE).gt('created_at', since);
    if (result.error) throw unavailable();
    return new Set(result.data.map(row => Number(row.result.slot)));
  },
  async latest(userId, slot) {
    if (!admin) throw unavailable();
    const result = await admin.from('command_receipts').select('operation_id,created_at').eq('user_id', userId)
      .eq('resource', IMPORT_QUOTA_RESOURCE).eq('result->>slot', String(slot))
      .order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (result.error) throw unavailable();
    return result.data ? { operationId: result.data.operation_id, createdAt: result.data.created_at } : null;
  },
  async insert(userId, slot, operationId) {
    if (!admin) throw unavailable();
    const result = await admin.from('command_receipts').insert({
      user_id: userId, operation_id: operationId, resource: IMPORT_QUOTA_RESOURCE, result: { slot },
    });
    if (result.error?.code === '23505') return false;
    if (result.error) throw unavailable();
    return true;
  },
};

Deno.serve(readerImport({
  async verifyUser(token) {
    if (!admin) throw unavailable();
    const { data, error } = await admin.auth.getUser(token);
    return error ? null : data.user;
  },
  async pathExists(token, userId, pathId) {
    const { data, error } = await app(token).from('projects').select('id').eq('user_id', userId).eq('id', pathId)
      .neq('status', 'archived').eq('system', false).maybeSingle();
    if (error) throw unavailable();
    return !!data;
  },
  reserve: userId => reserveImport(receipts, userId),
  async markdownEnabled(token, userId) {
    const { data, error } = await app(token).from('settings').select('flags').eq('user_id', userId).maybeSingle();
    if (error) throw unavailable();
    return data?.flags?.researchRuns === true;
  },
  async saveMarkdown(_token, userId, pathId, document) {
    if (!admin) throw unavailable();
    const { data, error } = await admin.rpc('life_research_import_markdown_with_quota', {
      p_owner_id: userId, p_path_id: pathId, p_title: document.title, p_markdown: document.markdown,
      p_sections: document.sections, p_operation_id: document.operationId,
    });
    if (error) throw unavailable();
    if (data?.status === 'quota_exceeded') return null;
    if (typeof data?.source_id !== 'string') throw unavailable();
    return data.source_id;
  },
  async findMarkdownReceipt(_token, userId, pathId, document) {
    if (!admin) throw unavailable();
    const { data, error } = await admin.rpc('life_research_import_markdown_with_quota', {
      p_owner_id: userId, p_path_id: pathId, p_title: document.title, p_markdown: document.markdown,
      p_sections: null, p_operation_id: document.operationId,
    });
    if (error) throw unavailable();
    if (data?.status === 'not_found') return null;
    if (typeof data?.source_id !== 'string') throw unavailable();
    return data.source_id;
  },
  async save(token, userId, pathId, file) {
    const title = 'arXiv ' + file.id.replaceAll('/', '-');
    try {
      return await storeOriginal(app(token), userId, pathId, {
        file: new Blob([file.bytes], { type: file.mime }), filename: `${title}.${file.extension}`, title,
        extension: file.extension,
      });
    } catch (error) {
      if (error instanceof SourceUploadConflict) throw new ImportProblem(409, error.message);
      if (error instanceof SourceUploadTooLarge) throw new ImportProblem(413, error.message);
      throw unavailable();
    }
  },
}));
