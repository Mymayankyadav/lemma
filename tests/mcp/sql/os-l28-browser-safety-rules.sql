begin;
select f.owner as safety_owner,o.session_id as safety_auth_session,k.key_id as safety_rules_key,
  k.app_device_id as safety_phone,k.installed_defaults_revision as safety_defaults
from life_test.security_chat f join life_test.owners o on o.id = f.owner
join public.life_device_keys k on k.user_id = f.owner and k.purpose = 'rules' \gset

select life_test.ok(not has_table_privilege('authenticated','lemma_life.browser_v2_policy_edits','SELECT')
  and not has_table_privilege('authenticated','lemma_life.browser_v2_policy_edits','INSERT'),
  'browser safety edits are private and can only be written through their RPC');
select life_test.ok(not exists (select 1
  from unnest(array['anon','authenticated']) roles(name)
  cross join unnest(array['browser_v2_policy_edits','browser_call_steps','mcp_browser_safety_receipts',
    'browser_payment_handovers']) tables(name)
  cross join unnest(array['INSERT','UPDATE','DELETE','TRUNCATE']) privileges(name)
  where has_table_privilege(roles.name,'lemma_life.' || tables.name,privileges.name)),
  'browser roles cannot write any of the new private tables');

set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(public.life_site_rules_snapshot(:'safety_owner')->'browserSafety' = '{"smsCodes":true,"passwordFill":true}'::jsonb,
  'both secure fill switches default to on');
select life_test.ok(exists (
  select 1 from jsonb_array_elements(public.life_site_rules_snapshot(:'safety_owner')->'targets') site,
    jsonb_array_elements(site->'permanent') choice
  where site->>'target' = 'https://catalogue.invalid' and choice @> '{"action":"order","decision":"passkey"}'
), 'the owner snapshot reports the initial site order decision');

select public.life_site_rules_snapshot(:'safety_owner')->>'revision' as safety_start_revision \gset
select life_test.ok(public.life_site_rule_tighten(:'safety_owner',jsonb_build_object(
  'targetKind','group','target','_browser_safety','action','secret.fill.code','decision','blocked',
  'scope','permanent','sessionId',null,'revision',:'safety_start_revision')) @> '{"applied":true,"unsigned":true}',
  'the website can turn off SMS fill');
select life_test.ok(public.life_site_rules_snapshot(:'safety_owner')->'browserSafety' = '{"smsCodes":false,"passwordFill":true}'::jsonb,
  'the saved SMS switch does not change password fill');
select public.life_site_rules_snapshot(:'safety_owner')->>'revision' as safety_sms_off_revision \gset
select life_test.ok(:'safety_start_revision' <> :'safety_sms_off_revision', 'an applied change advances the revision');
select life_test.ok(public.life_site_rule_tighten(:'safety_owner',jsonb_build_object(
  'targetKind','group','target','_browser_safety','action','secret.fill.code','decision','passkey',
  'scope','permanent','sessionId',null,'revision',:'safety_sms_off_revision')) @> '{"applied":false,"unsigned":true}',
  'the website cannot re-enable SMS fill without its phone proof');
select life_test.ok(public.life_site_rules_snapshot(:'safety_owner')->>'revision' = :'safety_sms_off_revision'
  and public.life_site_rules_snapshot(:'safety_owner')->'browserSafety'->>'smsCodes' = 'false',
  'a refused relaxation leaves the setting and revision unchanged');

select life_test.denies(format('select public.life_site_rule_tighten(%L,%L::jsonb)',:'safety_owner',jsonb_build_object(
  'targetKind','site','target','https://catalogue.invalid','action','order','decision','allow',
  'scope','permanent','sessionId',null,'revision',:'safety_sms_off_revision')), '22023');
select life_test.denies(format('select public.life_site_rule_tighten(%L,%L::jsonb)',:'safety_owner',jsonb_build_object(
  'targetKind','group','target','_browser_safety','action','order','decision','blocked',
  'scope','permanent','sessionId',null,'revision',:'safety_sms_off_revision')), '22023');
select life_test.denies(format('select public.life_rule_record(%L,%L,%L,%L,%L)',
  :'safety_owner',:'safety_auth_session',:'safety_rules_key','{}','{}'));

reset role;
-- Real phones sign a new revision after the tightening invalidates older
-- proofs. Move the fixture's prior timestamp back one second without sleeping.
update lemma_life.rule_policy_revisions set invalidated_at = clock_timestamp() - interval '1 second' where user_id = :'safety_owner';
select repeat('f',64) as safety_phone_revision \gset
select concat_ws(chr(10),'org.lemma.browser.rules/policy-edit/v1',:'safety_rules_key',:'safety_owner',:'safety_phone',
  :'safety_phone_revision',:'safety_defaults','group','_browser_safety','secret.fill.code','permanent','blocked','passkey',
  floor(extract(epoch from clock_timestamp())),ceil(extract(epoch from clock_timestamp()+interval '1 minute')),'')
  as safety_sms_proof \gset
select jsonb_build_object('targetKind','group','target','_browser_safety','action','secret.fill.code','decision','passkey',
  'scope','permanent','sessionId',null,'revision',:'safety_sms_off_revision') as safety_change,
  jsonb_build_object('statement',:'safety_sms_proof','signature','fixture verified at edge') as safety_proof \gset

set local role service_role;
select life_test.ok(public.life_rule_authority(:'safety_owner',:'safety_auth_session',:'safety_rules_key',jsonb_build_object(
  'targetKind','group','target','_browser_safety','action','secret.fill.code','scope','permanent','sessionId',null))
  @> jsonb_build_object('priorDecision','blocked','editRevision',:'safety_sms_off_revision','phoneId',:'safety_phone'::uuid),
  'the existing rule authority binds the disabled switch and enrolled phone');
-- The service-only RPC receives a key after the edge verifies the P-256 proof.
select life_test.ok(public.life_rule_record(:'safety_owner',:'safety_auth_session',:'safety_rules_key',
  :'safety_change',:'safety_proof') @> '{"applied":true,"unsigned":false}',
  'a phone-verified relaxation re-enables SMS fill');
select life_test.ok(public.life_rule_record(:'safety_owner',:'safety_auth_session',:'safety_rules_key',
  :'safety_change',:'safety_proof') @> '{"applied":false,"stale":true}',
  'the stored SMS approval cannot be replayed against the new revision');

reset role;
select life_test.ok(lemma_life.browser_secure_fill_enabled(:'safety_owner','code')
  and lemma_life.rule_choice(:'safety_owner','group','_browser_safety','secret.fill.code',null) @>
    jsonb_build_object('decision','passkey','policyEdit',jsonb_build_object('statement',:'safety_sms_proof','signatureBase64','fixture verified at edge')),
  'the relay reads the saved setting and its ledger retains the exact phone proof');
select life_test.ok(exists (select 1 from lemma_life.rule_phone_revisions r
  where r.user_id = :'safety_owner' and r.revision = :'safety_phone_revision' and r.accepted_at is not null),
  'the separate phone authorization revision is consumed by the v2 edit');

set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(public.life_site_rule_accepted(:'safety_owner',:'safety_change',:'safety_proof')
  and not public.life_site_rule_accepted(:'safety_owner',:'safety_change',('{}'::jsonb)),
  'an owner can confirm the exact signed v2 write after losing the response');
select life_test.ok(public.life_site_rule_tighten(:'safety_owner',jsonb_build_object(
  'targetKind','site','target','https://catalogue.invalid','action','secret.fill.password','decision','blocked',
  'scope','permanent','sessionId',null,'revision',public.life_site_rules_snapshot(:'safety_owner')->>'revision')) @> '{"applied":true}',
  'the website can turn off password fill for one site');
select life_test.ok(public.life_site_rules_snapshot(:'safety_owner')->'browserSafety'->>'passwordFill' = 'true' and exists (
  select 1 from jsonb_array_elements(public.life_site_rules_snapshot(:'safety_owner')->'targets') site,
    jsonb_array_elements(site->'permanent') choice
  where site->>'target' = 'https://catalogue.invalid' and choice @> '{"action":"secret.fill.password","decision":"blocked"}'
), 'the site appears as blocked while global password fill stays on');
-- AF1 imports rows with a non-null scopedDecision using its closed seven-action enum.
-- A19 consumes effective v2 decisions and the Core editor also needs the exact scope.
select life_test.ok(not exists (
  select 1 from jsonb_array_elements(public.life_site_rules_snapshot(:'safety_owner')->'targets') target,
    jsonb_array_elements(target->'permanent' || (target->'session')) choice
  where choice->>'scopedDecision' is not null and choice->>'action' not in
    ('read','navigate','download','field.edit','form.submit','upload','account.sign_in')
) and exists (
  select 1 from jsonb_array_elements(public.life_site_rules_snapshot(:'safety_owner')->'targets') target,
    jsonb_array_elements(target->'permanent') choice
  where target->>'target' = 'https://catalogue.invalid'
    and choice @> '{"action":"secret.fill.password","decision":"blocked","browserScopedDecision":"blocked"}'
), 'an installed AF1 reader skips the v2 edit while A19 and the editor still receive the site Block');
select life_test.ok(public.life_site_rule_tighten(:'safety_owner',jsonb_build_object(
  'targetKind','group','target','_browser_safety','action','secret.fill.password','decision','blocked',
  'scope','permanent','sessionId',null,'revision',public.life_site_rules_snapshot(:'safety_owner')->>'revision')) @> '{"applied":true}',
  'the global password switch saves independently');
select life_test.ok(public.life_site_rules_snapshot(:'safety_owner')->'browserSafety' = '{"smsCodes":true,"passwordFill":false}'::jsonb,
  'the site and global edits persist on a fresh snapshot');

select life_test.ok(public.life_site_rule_tighten(:'safety_owner',jsonb_build_object(
  'targetKind','group','target','_99000000-0000-4000-8000-000000000003','action','order','decision','blocked',
  'scope','permanent','sessionId',null,'revision',public.life_site_rules_snapshot(:'safety_owner')->>'revision')) @> '{"applied":true}',
  'the existing site group accepts a stricter v2 order rule');
select life_test.denies($statement$update public.life_site_groups set sites = '{}'
  where id = '99000000-0000-4000-8000-000000000003'$statement$);
select public.life_block_site_rule('99000000-0000-4000-8000-000000000003','99000000-0000-4000-8000-000000000004','send');
reset role;
select life_test.ok(lemma_life.rule_choice(:'safety_owner','site','https://catalogue.invalid','order',null)->>'decision' = 'blocked'
  and lemma_life.rule_choice(:'safety_owner','site','https://catalogue.invalid','send',null)->>'decision' = 'blocked',
  'an inherited v2 block and a legacy explicit block stay effective');

set local role authenticated;
select life_test.claim('other');
select life_test.denies(format('select public.life_site_rules_snapshot(%L)',:'safety_owner'));
select life_test.ok(public.life_site_rules_snapshot(life_test.id('other'))->'browserSafety' = '{"smsCodes":true,"passwordFill":true}'::jsonb,
  'another owner has independent switch defaults');
select life_test.claim('security-fixture',true);
select life_test.denies(format('select public.life_site_rules_snapshot(%L)',:'safety_owner'));
rollback;
\echo OS-L28 Browser safety switches, passkey policy and phone proof persistence passed
