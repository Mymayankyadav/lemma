import { verifyAppSession, type VerifyUserToken } from '../_shared/app-session.ts';
import { arxivId, boundedBody, downloadArxiv, ImportProblem, type ArxivFile } from './arxiv.ts';
import { markdownSections, MarkdownProblem, MAX_MARKDOWN_BYTES, type MarkdownSection } from './markdown.ts';

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization,apikey,x-client-info,content-type',
  'Access-Control-Allow-Methods': 'POST,OPTIONS',
  'Cache-Control': 'no-store',
  'Vary': 'Origin',
};
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;

export interface ImportDependencies {
  verifyUser: VerifyUserToken;
  pathExists: (token: string, userId: string, pathId: string) => Promise<boolean>;
  reserve: (userId: string) => Promise<boolean>;
  save: (token: string, userId: string, pathId: string, file: ArxivFile) => Promise<string>;
  markdownEnabled?: (token: string, userId: string) => Promise<boolean>;
  saveMarkdown?: (token: string, userId: string, pathId: string, document: {
    title: string; markdown: string; sections: MarkdownSection[]; operationId: string;
  }) => Promise<string | null>;
  findMarkdownReceipt?: (token: string, userId: string, pathId: string, document: {
    title: string; markdown: string; operationId: string;
  }) => Promise<string | null>;
  fetch?: typeof fetch;
}

export function readerImport(deps: ImportDependencies) {
  return async (request: Request): Promise<Response> => {
    try {
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
      if (request.method !== 'POST') throw new ImportProblem(405, 'Method not allowed.');
      const bearer = /^Bearer ([A-Za-z0-9_.-]+)$/i.exec(request.headers.get('Authorization') ?? '');
      if (!bearer) throw new ImportProblem(401, 'Sign in to import from arXiv.');
      const token = bearer[1];
      const auth = await verifyAppSession(token, deps.verifyUser);
      if (auth.status !== 200) throw new ImportProblem(auth.status, auth.status === 401 ? 'Sign in to import from arXiv.' : 'Open Lemma to import from arXiv.');
      const invalid = new ImportProblem(400, 'Enter an arXiv ID or a link from arxiv.org and choose a Path.');
      let body: { arxiv?: unknown; pathId?: unknown; markdown?: unknown; title?: unknown; operationId?: unknown } | null;
      let bytes: Uint8Array;
      try {
        // JSON can encode one content byte as six bytes (for example, \\u0009).
        // The decoded document retains its independent 256 KiB parser limit.
        bytes = await boundedBody(request, MAX_MARKDOWN_BYTES * 6 + 4096, invalid);
        body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
      }
      catch { throw invalid; }
      if (body && Object.hasOwn(body, 'markdown')) {
        if (!deps.saveMarkdown || !await deps.markdownEnabled?.(token, auth.userId)) {
          throw new ImportProblem(404, 'Markdown import is not available.');
        }
        if (typeof body.markdown !== 'string' || typeof body.title !== 'string' || !body.title.trim() || body.title.includes('\0') ||
            body.title.length > 120 || typeof body.pathId !== 'string' || !uuid.test(body.pathId) ||
            Object.hasOwn(body, 'arxiv') || (body.operationId !== undefined &&
              (typeof body.operationId !== 'string' || !uuid.test(body.operationId)))) {
          throw new ImportProblem(400, 'Provide Markdown, a title and an available Path.');
        }
        if (!await deps.pathExists(token, auth.userId, body.pathId)) throw new ImportProblem(404, 'Choose an available Path.');
        const operationId = typeof body.operationId === 'string' ? body.operationId : crypto.randomUUID();
        const title = body.title.trim();
        let sections: MarkdownSection[];
        try { sections = await markdownSections(body.markdown, title, operationId); }
        catch (error) {
          // An older parser may already have completed this exact request. Only
          // recover its trusted receipt; unsupported new input still fails here.
          if (error instanceof MarkdownProblem && typeof body.operationId === 'string' &&
              body.markdown.trim() && !body.markdown.includes('\0') &&
              new TextEncoder().encode(body.markdown).byteLength <= MAX_MARKDOWN_BYTES) {
            const recovered = await deps.findMarkdownReceipt?.(token, auth.userId, body.pathId, {
              title, markdown: body.markdown, operationId,
            });
            if (recovered) return Response.json({ sourceId: recovered }, { status: 201, headers });
          }
          throw error;
        }
        const sourceId = await deps.saveMarkdown(token, auth.userId, body.pathId, { title, markdown: body.markdown, sections, operationId });
        if (sourceId === null) throw new ImportProblem(429, 'You can import 20 documents an hour. Try again later.');
        return Response.json({ sourceId }, { status: 201, headers });
      }
      if (bytes.byteLength > 2048) throw invalid;
      const id = arxivId(body?.arxiv), pathId = body?.pathId;
      if (!id || typeof pathId !== 'string' || !uuid.test(pathId)) throw invalid;
      if (!await deps.pathExists(token, auth.userId, pathId)) throw new ImportProblem(404, 'Choose an available Path.');
      if (!await deps.reserve(auth.userId)) throw new ImportProblem(429, 'You can import 20 arXiv papers an hour. Try again later.');
      const file = await downloadArxiv(id, deps.fetch);
      const sourceId = await deps.save(token, auth.userId, pathId, file);
      return Response.json({ sourceId }, { status: 201, headers });
    } catch (error) {
      const problem = error instanceof ImportProblem ? error : error instanceof MarkdownProblem
        ? new ImportProblem(400, error.message) : new ImportProblem(503, 'Reader import is temporarily unavailable. Try again.');
      return Response.json({ error: problem.message }, { status: problem.status, headers });
    }
  };
}
