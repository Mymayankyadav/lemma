import {adminClient} from './db.ts';
import {callLife} from './life-gateway.ts';
import {serveLife} from './life-profile.ts';

export function serveLifeEdge(req: Request): Response | Promise<Response> {
  if (Deno.env.get('LIFE_MCP_ENABLED') !== 'true') return new Response(null, {status: 404, headers: {'Cache-Control': 'no-store'}});
  const project = (Deno.env.get('LIFE_MCP_PUBLIC_SUPABASE_URL') ?? Deno.env.get('SUPABASE_URL'))?.replace(/\/$/, '');
  if (!project) return new Response(null, {status: 503, headers: {'Cache-Control': 'no-store'}});
  const db = adminClient();
  return serveLife(req, {
    enabled: true,
    issuer: project + '/auth/v1',
    resource: project + '/functions/v1/mcp/life',
    allowedOrigins: Deno.env.get('LIFE_MCP_ALLOWED_ORIGINS')?.split(',').map(origin => origin.trim()).filter(Boolean),
    async verify(token) {
      const {data, error} = await db.auth.getClaims(token);
      return error ? null : data?.claims;
    },
    call: (...args) => callLife(db, ...args),
  });
}
