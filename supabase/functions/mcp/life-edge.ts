import {withLineTurn} from './line-session.ts';
import {callLine,isLineTool} from './line-tools.ts';
import {admitWidget,proposeWidget,widgetDenial} from './widget-proposal.ts';
import {isWorkflowTool} from './workflow-input.ts';
import {admitWorkflow,callWorkflow,recordWorkflowDenial} from './workflow-hosts.ts';
import {isDriveTool} from './drive/inputs.ts';
import {admitDrive,callDrive,recordDriveDenial} from './drive/tool-task.ts';
import {adminClient} from './db.ts';
import {admitLife, callLife, recordLifeDenial, registeredLifeClient} from './life-gateway.ts';
import {serveLife} from './life-profile.ts';
import {readBrowserWithSiteAccess, relayBrowser, requestBrowserSite, requestLifeAccess, type NotifyLifeAccess} from './browser-relay.ts';
import {lookup, lookupStatus, lookupCancel, accessWithSources} from './lookup.ts';
import {isStoredCobrowseRead,readCobrowse} from './life-cobrowse.ts';
import {cleanExpiredCaptureObjects} from './life-device-cobrowse.ts';
import {lifeOwner} from './life-owner.ts';
import {admitResearch, callResearch, recordResearchDenial, serveResearchControl} from './research.ts';
import {admitAiIntake, callAiIntake, recordAiIntakeDenial} from './ai-intake.ts';

const notifyLifeAccess: NotifyLifeAccess = async (owner,requestId,signal) => {
  const secret = Deno.env.get('PUSH_SHARED_SECRET');
  if (!secret) return false;
  const response = await fetch(Deno.env.get('SUPABASE_URL') + '/functions/v1/push',{
    method:'POST',headers:{'Content-Type':'application/json','X-Push-Secret':secret},
    body:JSON.stringify({lifeAccess:{owner,requestId}}),signal:AbortSignal.any([signal,AbortSignal.timeout(4_000)]),
  });
  if (!response.ok) return false;
  const delivery: {sent?: unknown} | null = await response.json().catch(() => null);
  return typeof delivery?.sent === 'number' && delivery.sent > 0;
};

export async function serveLifeEdge(req: Request): Promise<Response> {
  const cleanupSecret = req.headers.get('X-Lemma-Capture-Cleanup');
  if (cleanupSecret !== null) {
    if (req.method !== 'POST' || !new URL(req.url).pathname.endsWith('/mcp/life')) return new Response(null,{status:404});
    // Expiry remains active when user-facing Life tools are disabled. The
    // database-generated maintenance secret authorizes only capture cleanup.
    const status = await cleanExpiredCaptureObjects(adminClient(),cleanupSecret,req.signal);
    return new Response(null,{status,headers:{'Cache-Control':'no-store'}});
  }
  if (Deno.env.get('LIFE_MCP_ENABLED') !== 'true') return new Response(null, {status: 404, headers: {'Cache-Control': 'no-store'}});
  const project = (Deno.env.get('LIFE_MCP_PUBLIC_SUPABASE_URL') ?? Deno.env.get('SUPABASE_URL'))?.replace(/\/$/, '');
  if (!project) return new Response(null, {status: 503, headers: {'Cache-Control': 'no-store'}});
  const db = adminClient();
  const url = new URL(req.url);
  if (url.pathname.endsWith('/mcp/life') && url.searchParams.get('research') === 'control') {
    return serveResearchControl(req,db,() => lifeOwner(req,db,project + '/auth/v1'));
  }
  return serveLife(req, {
    enabled: true,
    issuer: project + '/auth/v1',
    resource: project + '/functions/v1/mcp/life',
    allowedOrigins: Deno.env.get('LIFE_MCP_ALLOWED_ORIGINS')?.split(',').map(origin => origin.trim()).filter(Boolean),
    async verify(token) {
      const {data, error} = await db.auth.getClaims(token);
      return error ? null : data?.claims;
    },
    registered: (...args) => registeredLifeClient(db, ...args),
    async browserV3Enabled(caller,signal) {
      const {data,error} = await db.from('settings').select('flags').eq('user_id',caller.owner).abortSignal(signal).maybeSingle();
      return !error && data?.flags?.life === true;
    },
    async widgetProposalsEnabled(caller,signal) {
      const {data,error} = await db.from('settings').select('flags').eq('user_id',caller.owner).abortSignal(signal).maybeSingle();
      return !error && data?.flags?.customViews === true;
    },
    async workflowHostsEnabled(caller,signal) {
      const {data,error} = await db.from('settings').select('flags').eq('user_id',caller.owner).abortSignal(signal).maybeSingle();
      return !error && data?.flags?.driveTasks === true && data.flags.workflows === true && data.flags.workflowHosts === true;
    },
    async driveTasksEnabled(caller,signal) {
      const {data,error} = await db.from('settings').select('flags').eq('user_id',caller.owner).abortSignal(signal).maybeSingle();
      return !error && data?.flags?.driveTasks === true;
    },
    async researchEnabled(caller,signal) {
      const {data,error} = await db.from('settings').select('flags').eq('user_id',caller.owner).abortSignal(signal).maybeSingle();
      return !error && data?.flags?.researchRuns === true;
    },
    lineTurn:(caller,key,name,args,signal,dispatch)=>withLineTurn(db,caller,key,name,args,signal,dispatch),
    async lineEnabled(caller,signal) {
      const {data,error} = await db.from('settings').select('flags').eq('user_id',caller.owner).abortSignal(signal).maybeSingle();
      return !error && data?.flags?.lineLook === true;
    },
    async aiIntakeEnabled(caller,signal) {
      const {data,error} = await db.from('settings').select('flags').eq('user_id',caller.owner).abortSignal(signal).maybeSingle();
      return !error && data?.flags?.aiIntake === true;
    },
    admit: (caller,key,op,valid,stop,signal) => op.tool==='widget.propose' ?
      admitWidget(db,caller,key,valid,signal) : isWorkflowTool(op.tool) ?
      admitWorkflow(db,caller,key,op.tool,valid,signal) : isDriveTool(op.tool) ?
      admitDrive(db,caller,key,op,valid,signal) : op.tool === 'research' ?
      admitResearch(db,caller,key,op.operation,valid,signal) : op.tool === 'ai_intake' ?
      admitAiIntake(db,caller,key,op.operation,valid,signal) : admitLife(db,caller,key,op,valid,stop,signal),
    recordDenial: (caller,key,op,outcome,signal) => op.tool==='widget.propose' ?
      widgetDenial(db,caller,key,outcome,signal) : isWorkflowTool(op.tool) ?
      recordWorkflowDenial(db,caller,key,outcome,signal) : isDriveTool(op.tool) ?
      recordDriveDenial(db,caller,key,outcome,signal) : op.tool === 'research' ?
      recordResearchDenial(db,caller,key,op.operation,outcome,signal) : op.tool === 'ai_intake' ?
      recordAiIntakeDenial(db,caller,key,op.operation,outcome,signal) : recordLifeDenial(db,caller,key,op,outcome,signal),
    task: (caller,key,op,id,signal) => withLineTurn(db,caller,key,'lookup',{op},signal,
      ()=> op === 'cancel' ? lookupCancel(db,caller,key,id,signal,true) :
        lookupStatus(db,caller,key,id,signal,op === 'get' ? 'task_get' : 'task_update')),
    async call(caller,key,tool,args,signal) {
      if (isLineTool(tool)) return callLine(db,caller,key,tool,args,signal);
      if (tool==='widget.propose') return proposeWidget(db,caller,key,args,signal);
      if (isWorkflowTool(tool)) return callWorkflow(db,caller,key,tool,args,signal);
      if (isDriveTool(tool)) return callDrive(db,caller,key,tool,args,signal);
      if (tool === 'research') return callResearch(db,caller,key,args,signal);
      if (tool === 'ai_intake') return callAiIntake(db,caller,key,args,signal);
      if (tool === 'lookup') return lookup(db,caller,key,args,signal,undefined,notifyLifeAccess);
      if (tool === 'access' && args.op === 'status') {
        return typeof args.handle === 'string' ? lookupStatus(db,caller,key,args.handle,signal) :
          accessWithSources(db,caller,key,signal);
      }
      if (tool === 'browser_read') return isStoredCobrowseRead(args.op) ? readCobrowse(db,caller,key,args,signal) :
        readBrowserWithSiteAccess(db,caller,key,args,signal,undefined,notifyLifeAccess);
      if (tool === 'browser_act') return relayBrowser(db,caller,key,tool,args,signal,undefined,notifyLifeAccess);
      if (tool === 'browser_request_site') return requestBrowserSite(db,caller,key,args,signal);
      if (tool === 'access' && args.op === 'request') return requestLifeAccess(db,notifyLifeAccess,caller,key,args,signal);
      return callLife(db,caller,key,tool,args,signal);
    },
  });
}
