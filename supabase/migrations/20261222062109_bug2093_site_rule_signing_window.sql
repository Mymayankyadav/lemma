-- Expose the existing whole-second verifier cutoff to the owner before A9 signs.
create or replace function public.life_site_rules_snapshot(p_expected_owner uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.require_owner(p_expected_owner);
  state lemma_life.rule_policy_revisions;
  session_ref uuid;
  session_phone uuid;
  session_started timestamptz;
  proof_not_before bigint;
  active_revision text;
  installed_defaults text;
  listing jsonb;
begin
  select * into state from lemma_life.rule_policy_revisions where user_id = owner_id;
  select id,device_id,started_at into session_ref,session_phone,session_started from lemma_life.active_rule_session(owner_id);
  active_revision := lemma_life.active_rule_revision(coalesce(state.revision,lemma_life.initial_rule_revision(owner_id)),
    session_ref,session_phone);
  select k.installed_defaults_revision into installed_defaults
    from public.life_device_keys k join public.life_device_keys d
      on (d.user_id,d.app_device_id) = (k.user_id,k.app_device_id)
    join public.app_devices phone on (phone.user_id,phone.id) = (k.user_id,k.app_device_id) and phone.platform = 'android'
    where k.user_id = owner_id and k.purpose = 'rules' and k.algorithm = 'p256' and k.revoked_at is null
      and d.purpose = 'device' and d.revoked_at is null and (session_phone is null or d.app_device_id = session_phone)
    order by k.created_at desc,k.id limit 1;
  -- AF1 imports only choices with scopedDecision. Keep new exact edits in a separate
  -- field for the v2 editor. A19 reads their effective decision from the same row.
  with targets as (
    select 'group' as kind,'_' || id::text as target,label,null::text as inherited_group
      from public.life_site_groups where user_id = owner_id
    union all
    select 'site',site.origin,coalesce(s.label,site.origin),(select min(g.label) from public.life_site_groups g
      where g.user_id = owner_id and site.origin = any(g.sites))
      from lemma_life.rule_site_origins(owner_id) site
      left join public.life_sites s on (s.user_id,s.origin) = (owner_id,site.origin)
  )
  select coalesce(jsonb_agg(jsonb_build_object('kind',t.kind,'target',t.target,'label',t.label,
    'inheritedGroup',t.inherited_group,
    'permanent',(select jsonb_agg(lemma_life.rule_choice(owner_id,t.kind,t.target,a.action,null) ||
      jsonb_build_object(case when lemma_life.browser_v2_action(a.action) then 'browserScopedDecision' else 'scopedDecision' end,
        lemma_life.rule_override(owner_id,t.kind,t.target,a.action,null,p_exact_scope => true)->'decision')
      order by a.action)
      from unnest(lemma_life.browser_rule_actions()) a(action)),
    'session',case when session_ref is null then '[]'::jsonb else
      (select jsonb_agg(lemma_life.rule_choice(owner_id,t.kind,t.target,a.action,session_ref) ||
        jsonb_build_object(case when lemma_life.browser_v2_action(a.action) then 'browserScopedDecision' else 'scopedDecision' end,
        lemma_life.rule_override(owner_id,t.kind,t.target,a.action,session_ref,p_exact_scope => true)->'decision')
        order by a.action)
      from unnest(lemma_life.browser_rule_actions()) a(action)) end)
    order by t.kind,t.label,t.target),'[]'::jsonb) into listing from targets t;
  -- A9 identifies the signing key only after the phone commits. Return a
  -- signing time eligible for every enrolled rules key in this owner's snapshot.
  select coalesce(max(lemma_life.rule_proof_not_before(owner_id,k.id,session_started)),0)
    into proof_not_before from public.life_device_keys k
    where k.user_id = owner_id and k.purpose = 'rules' and k.revoked_at is null;
  return jsonb_build_object('revision',active_revision,
    'signingWindow',jsonb_build_object('notBefore',proof_not_before,
      'waitMs',greatest(0,ceil(proof_not_before * 1000 - extract(epoch from clock_timestamp()) * 1000))::bigint),
    'defaultsRevision',installed_defaults,'sessionId',session_ref,
    'sessionRevision',case when session_ref is not null then active_revision end,'targets',listing,
    'browserSafety',jsonb_build_object('smsCodes',lemma_life.browser_secure_fill_enabled(owner_id,'code'),
      'passwordFill',lemma_life.browser_secure_fill_enabled(owner_id,'password')),
    'browserSafetyRules',(select jsonb_agg(
      lemma_life.rule_choice(owner_id,'group','_browser_safety',a.action,null) ||
      jsonb_build_object('scopedDecision',lemma_life.rule_override(owner_id,'group','_browser_safety',a.action,null,true)->'decision')
      order by a.action) from unnest(array['secret.fill.code','secret.fill.password']) a(action)));
end
$$;
