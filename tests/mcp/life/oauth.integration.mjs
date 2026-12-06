import assert from 'node:assert/strict';
import {createHash, randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {createClient} from '@supabase/supabase-js';
import {startConsentStack} from '../../fixtures/oauth-consent/stack.ts';
import {admitLife, callLife, recordLifeDenial, registeredLifeClient} from '../../../supabase/functions/mcp/life-gateway.ts';
import {serveLife} from '../../../supabase/functions/mcp/life-profile.ts';

const sessionOptions = {auth:{persistSession:false,autoRefreshToken:false}};
const migrations = [
  '20261120044716_n191_evidence_receipts.sql',
  '20261203083839_life_01_access.sql',
  '20261204214257_life_oauth_consent.sql',
  '20261205105822_oauth_client_token_boundary.sql',
  '20261205141500_owner_oauth_pre_request_hook.sql',
  '20261218022600_life_03_data.sql',
  '20261218022700_life_04_memory_inbox.sql',
  '20261218022800_life_02_devices.sql',
  '20261218022900_life_08_browser.sql',
  '20261218023100_life_09_collections.sql',
  '20261218023300_life_mcp_profile.sql',
  '20261218023400_life_mcp_security.sql',
  '20261218023500_life_mcp_rules.sql',
  '20261218023600_life_mcp_browser.sql',
  '20261218023700_life_mcp_lookup.sql',
];

async function connectableClient({origin, anonKey, serviceKey}) {
  const auth = `${origin}/auth/v1`;
  const redirect = `${origin}/oauth-test-client/callback`;
  const owner = createClient(origin, anonKey, sessionOptions);
  const admin = createClient(origin, serviceKey, sessionOptions);
  const email = 'owner@example.test';
  const password = randomBytes(24).toString('base64url');
  const created = await admin.auth.admin.createUser({email,password,email_confirm:true});
  assert.ifError(created.error);
  const signedIn = await owner.auth.signInWithPassword({email,password});
  assert.ifError(signedIn.error);

  async function registerClient(label) {
    const registration = await fetch(`${auth}/admin/oauth/clients`, {
      method:'POST', headers:{Authorization:`Bearer ${serviceKey}`,'Content-Type':'application/json'},
      body:JSON.stringify({client_name:label,redirect_uris:[redirect],
        token_endpoint_auth_method:'none',grant_types:['authorization_code']}),
    });
    assert.equal(registration.status,201,'OAuth client registration');
    return (await registration.json()).client_id;
  }
  const defaultClient = await registerClient('Local Life integration');

  async function startConsent(scopes = ['life.items.read'],client_id = defaultClient) {
    const verifier = randomBytes(48).toString('base64url');
    const state = randomBytes(20).toString('hex');
    const params = new URLSearchParams({
      client_id,redirect_uri:redirect,scope:'email profile',response_type:'code',state,
      code_challenge_method:'S256',code_challenge:createHash('sha256').update(verifier).digest('base64url'),
    });
    const pending = await fetch(`${auth}/oauth/authorize?${params}`,{redirect:'manual'});
    const location = pending.headers.get('Location');
    assert.ok(location,'OAuth authorization redirects to consent');
    const consentUrl = new URL(location,origin);
    assert.equal(consentUrl.origin,origin);
    assert.equal(consentUrl.pathname,'/lemma/oauth/consent/');
    const authorizationId = consentUrl.searchParams.get('authorization_id');
    assert.ok(authorizationId);
    const details = await owner.auth.oauth.getAuthorizationDetails(authorizationId);
    assert.ifError(details.error);
    const selection = {p_authorization_id:authorizationId,p_oauth_client_id:client_id,p_scopes:scopes};
    if (scopes !== null) assert.ifError((await owner.rpc('life_prepare_oauth_consent',selection)).error);
    let redirectUrl = details.data.redirect_url;
    if (!redirectUrl) {
      const approved = await owner.auth.oauth.approveAuthorization(authorizationId,{skipBrowserRedirect:true});
      assert.ifError(approved.error);
      redirectUrl = approved.data.redirect_url;
    }
    const callback = new URL(redirectUrl);
    assert.equal(callback.origin + callback.pathname,redirect);
    assert.equal(callback.searchParams.get('state'),state);
    const code = callback.searchParams.get('code');
    assert.ok(code);
    return {
      record: () => owner.rpc('life_record_oauth_consent',selection),
      async exchange() {
        const exchanged = await fetch(`${auth}/oauth/token`,{
          method:'POST',body:new URLSearchParams({
            grant_type:'authorization_code',client_id,code,code_verifier:verifier,redirect_uri:redirect,
          }),
        });
        assert.equal(exchanged.status,200,'OAuth code exchange');
        return (await exchanged.json()).access_token;
      },
    };
  }

  return {admin,owner,ownerId:signedIn.data.user.id,ownerToken:signedIn.data.session.access_token,registerClient,startConsent};
}

test('GoTrue PKCE consent, audited Life tools, and revoke require a fresh connection', {timeout:90_000}, async () => {
  const stack = await startConsentStack({browser:false,migrations:() => [
    readFileSync(new URL('./oauth-fixtures.sql',import.meta.url),'utf8'),
    readFileSync(new URL('./lookup-push-fixture.sql',import.meta.url),'utf8'),
    readFileSync(new URL('../../fixtures/realtime/messages.sql',import.meta.url),'utf8'),
    ...migrations.map(name => readFileSync(new URL(`../../../supabase/migrations/${name}`,import.meta.url),'utf8')),
  ].join('\n')});
  try {
    const {admin,owner,ownerId,ownerToken,registerClient,startConsent} = await connectableClient(stack);
    const first = await startConsent(['life.items.read','life.lookup']);
    assert.ifError((await first.record()).error);
    const oauthToken = await first.exchange();
    assert.equal(stack.query(`select bool_and(g.expires_at-g.issued_at = interval '15 minutes' and r.requested_seconds = 900)
      from public.life_grants g join public.life_access_requests r on (r.user_id,r.id) = (g.user_id,g.request_id)
      where g.scope = 'life.lookup'`),'t',
      'standing Lookup consent records and grants the 15 minutes shown on the existing consent screen');
    stack.query(`
      insert into public.life_activity_items(user_id,dedupe_key,kind,title,expires_at)
        select id,'seminar','seminar','Life integration seminar',statement_timestamp()+interval '1 hour' from auth.users;
    `);
    const resource = `${stack.origin}/functions/v1/mcp/life`;
    const profile = {
      enabled:true, issuer:'https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1',resource,
      async verify(token) {
        const {data,error} = await admin.auth.getClaims(token);
        return error ? null : data?.claims;
      },
      registered: (...args) => registeredLifeClient(admin,...args),
      admit: (...args) => admitLife(admin,...args),
      recordDenial: (...args) => recordLifeDenial(admin,...args),
      call: (...args) => callLife(admin,...args),
    };
    const search = (token, options = profile, args = {query:'seminar'}) => serveLife(new Request(resource,{
      method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json','MCP-Protocol-Version':'2025-11-25'},
      body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',
        params:{name:'life_search',arguments:args}}),
    }),options);
    const directRead = token => fetch(`${stack.origin}/rest/v1/life_activity_items?select=title`,{
      headers:{Authorization:`Bearer ${token}`},
    });
    const ownerRead = await directRead(ownerToken);
    assert.equal(ownerRead.status,200);
    assert.deepEqual(await ownerRead.json(),[{title:'Life integration seminar'}]);
    const oauthRead = await directRead(oauthToken);
    assert.equal(oauthRead.status,403);
    assert.equal((await oauthRead.json()).message,'OAuth client tokens must use the MCP gateway');
    const oauthRpc = createClient(stack.origin,stack.anonKey,{...sessionOptions,accessToken:async () => oauthToken});
    assert.equal((await oauthRpc.rpc('life_security_overview',{p_expected_owner:ownerId})).error?.message,
      'OAuth client tokens must use the MCP gateway');
    assert.equal((await search(ownerToken)).status,401);
    assert.equal((await search(oauthToken,{...profile,issuer:`${stack.origin}/different-issuer`})).status,401);
    assert.equal(stack.query('select count(*) from public.life_grant_uses'),'0');

    const served = await search(oauthToken);
    assert.equal(served.status,200);
    assert.equal(stack.query('select count(*) from public.life_grant_uses where decision = \'served\''),'1');
    const {result} = await served.json();
    assert.equal(result.structuredContent.items[0].title,'Life integration seminar');

    const invalid = await search(oauthToken,{...profile,call:async()=>assert.fail('Invalid search reached its reader')},
      {query:'seminar',limit:21});
    assert.equal(invalid.status,200);
    assert.equal(stack.query(`select count(*) from public.life_grant_uses g
      join lemma_life.mcp_call_details d using (user_id,request_key)
      where g.decision = 'denied' and g.grant_id is null and d.tool = 'life_search' and d.outcome = 'invalid_arguments'`),'1');
    const rejected = await invalid.json();
    assert.equal(rejected.result.isError,true);
    assert.equal(rejected.result.structuredContent.code,'invalid_arguments');

    const earlierApproval = await startConsent();
    assert.ifError((await earlierApproval.record()).error);
    const stale = await startConsent();
    const overview = () => owner.rpc('life_security_overview',{p_expected_owner:ownerId});
    const active = await overview();
    assert.ifError(active.error);
    const connection = active.data.connections[0];
    assert.equal(connection.state,'active');
    const connectionAction = p_action => owner.rpc('life_security_connection',{
      p_expected_owner:ownerId,p_client:connection.id,p_action,
    });
    assert.ifError((await connectionAction('revoke')).error);
    assert.equal((await overview()).data.connections[0].state,'revoked');
    assert.equal((await connectionAction('resume')).error?.code,'42501');
    assert.equal((await stale.record()).error?.code,'42501');
    assert.equal(stack.query('select count(*) from public.life_grants where revoked_at is null'),'0');
    const denied = await search(oauthToken);
    assert.equal(stack.query('select count(*) from public.life_grant_uses where decision = \'denied\''),'2');
    assert.equal((await denied.json()).result.structuredContent.code,'denied');

    const fresh = await startConsent();
    assert.ifError((await fresh.record()).error);
    const renewedToken = await fresh.exchange();
    const reconnected = (await overview()).data.connections[0];
    assert.equal(reconnected.id,connection.id);
    assert.equal(reconnected.state,'active');
    assert.deepEqual(reconnected.scopes,['life.items.read']);
    assert.equal((await (await search(renewedToken)).json()).result.structuredContent.items[0].title,'Life integration seminar');
    assert.equal((await (await search(oauthToken)).json()).result.structuredContent.code,'denied');
    const lateToken = await earlierApproval.exchange();
    assert.equal((await (await search(lateToken)).json()).result.structuredContent.code,'denied');

    const otherClient = await registerClient('OAuth client without Life grants');
    const providerConsent = await startConsent(null,otherClient);
    const otherToken = await providerConsent.exchange();
    const {data:otherClaims,error:claimsError} = await admin.auth.getClaims(otherToken);
    assert.ifError(claimsError);
    assert.equal(otherClaims.claims.iss,profile.issuer);
    assert.equal(otherClaims.claims.aud,'authenticated');
    assert.equal(otherClaims.claims.client_id,otherClient);
    stack.query(`insert into public.life_clients(user_id,oauth_client_id,label,status)
      values ('${ownerId}','${otherClient}','OAuth client without Life grants','active')`);
    const refused = await search(otherToken);
    assert.equal(refused.status,200);
    assert.deepEqual((await refused.json()).result.structuredContent.code,'denied');
    assert.equal(stack.query(`select count(*) from public.life_grant_uses a
      join public.life_clients c on (c.user_id,c.id) = (a.user_id,a.client_id)
      where c.oauth_client_id = '${otherClient}' and a.decision = 'denied' and a.grant_id is null`),'1');
  } finally {
    await stack.close();
  }
});
