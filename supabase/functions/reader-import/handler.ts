import { verifyAppSession, type VerifyUserToken } from '../_shared/app-session.ts';
import { arxivId, boundedBody, downloadArxiv, ImportProblem, type ArxivFile } from './arxiv.ts';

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
      let body: { arxiv?: unknown; pathId?: unknown } | null;
      try { body = JSON.parse(new TextDecoder().decode(await boundedBody(request, 2048, invalid))); }
      catch { throw invalid; }
      const id = arxivId(body?.arxiv), pathId = body?.pathId;
      if (!id || typeof pathId !== 'string' || !uuid.test(pathId)) throw invalid;
      if (!await deps.pathExists(token, auth.userId, pathId)) throw new ImportProblem(404, 'Choose an available Path.');
      if (!await deps.reserve(auth.userId)) throw new ImportProblem(429, 'You can import 20 arXiv papers an hour. Try again later.');
      const file = await downloadArxiv(id, deps.fetch);
      const sourceId = await deps.save(token, auth.userId, pathId, file);
      return Response.json({ sourceId }, { status: 201, headers });
    } catch (error) {
      const problem = error instanceof ImportProblem ? error : new ImportProblem(503, 'arXiv import is temporarily unavailable. Try again.');
      return Response.json({ error: problem.message }, { status: problem.status, headers });
    }
  };
}
