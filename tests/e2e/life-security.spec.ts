import {expect, test, type Page} from '@playwright/test';
import type {RuleChange} from '../../src/features/security/rules/model';
import {browserSafetyMigrations, securityMigrations} from '../fixtures/security/migrations.mjs';
import {prepareLiveTutor, liveTutorFixtureResponse} from './helpers/live-tutor';
import {runLifeSql} from '../mcp/sql/fixtures/life/runner.mjs';

const owner = '11111111-1111-4111-8111-111111111111';
const settings = '/lemma/?demo=0&flags=v7Shell,v6Shell,life#/settings';

type Sql = (statement: string) => string;

function ownerCall(psql: Sql, sql: string): unknown {
  return JSON.parse(psql("set role authenticated; select life_test.claim('security-fixture'); " + sql).split('\n').at(-1)!);
}

async function securityApi(page: Page, psql: Sql, filteredAudit = false) {
  const {payload} = await prepareLiveTutor(page);
  await page.route('**/rest/v1/**', async route => {
    const req = route.request();
    const path = new URL(req.url()).pathname.split('/rest/v1/')[1];
    if (!path.startsWith('rpc/life_security_')) return route.fulfill({json: liveTutorFixtureResponse(payload, path, req.headers().accept)});
    expect(req.postDataJSON().p_expected_owner).toBe(owner);
    if (path === 'rpc/life_security_stop') {
      return route.fulfill({json: ownerCall(psql, `select public.life_security_stop('${owner}')`)});
    }
    if (path === 'rpc/life_security_overview') {
      return route.fulfill({json: ownerCall(psql, `select public.life_security_overview('${owner}')`)});
    }
    if (path === 'rpc/life_security_audit') {
      const args = req.postDataJSON();
      if (!filteredAudit) expect(args).toMatchObject({p_client: null, p_day: null, p_kind: null});
      const literal = (value: unknown) => {
        if (value === null) return 'null';
        expect(typeof value).toBe('string');
        return "'" + String(value).replaceAll("'", "''") + "'";
      };
      return route.fulfill({json: ownerCall(psql, `select public.life_security_audit('${owner}',
        ${literal(args.p_day)}::date,${literal(args.p_client)}::uuid,${literal(args.p_kind)},
        ${literal(args.p_before_at)}::timestamptz,${literal(args.p_before_id)}::uuid,${literal(args.p_time_zone)})`)});
    }
    return route.fulfill({status: 404, json: {}});
  });
}

function siteRulesApi(page: Page, psql: Sql, checkTightening: (change: RuleChange) => void) {
  return page.route('**/rest/v1/rpc/life_site_rule*', async route => {
    const request = route.request();
    const args = request.postDataJSON();
    expect(args.p_expected_owner).toBe(owner);
    if (request.url().endsWith('life_site_rules_snapshot')) {
      return route.fulfill({json: ownerCall(psql, `select public.life_site_rules_snapshot('${owner}')`)});
    }
    expect(request.url()).toMatch(/\/life_site_rule_tighten$/);
    checkTightening(args.p_change);
    expect(args.p_change.revision).toMatch(/^[0-9a-f]{64}$/);
    const change = JSON.stringify(args.p_change).replaceAll("'", "''");
    return route.fulfill({json: ownerCall(psql, `select public.life_site_rule_tighten('${owner}','${change}'::jsonb)`)});
  });
}

test('the iPad security centre lists AI activity and Stop revokes grants and ends the session', async ({page}) => {
  test.setTimeout(90_000);
  await runLifeSql('postgres:17', [
    ...securityMigrations,
    'tests/fixtures/security/settings.sql',
  ], async (psql: (statement: string) => string) => {
    await page.setViewportSize({width: 1024, height: 1366});
    await securityApi(page, psql);
    await page.goto(settings);
    await page.getByRole('link', {name: /Connections and security/}).click();
    await expect(page.getByRole('region', {name: 'Live session'})).toContainText('Drive');
    const phone = page.getByRole('region', {name: 'This phone'});
    await expect(phone).toContainText('Example Android');
    await expect(phone.getByText('Reachable', {exact: true})).toBeVisible();
    await expect(phone.getByText('In session', {exact: true})).toBeVisible();
    await page.getByRole('link', {name: 'What it saw'}).click();
    const activity = page.getByRole('region', {name: 'What it saw'}).getByRole('list');
    for (const line of ['Read Life context', 'Searched Life items', 'Read a Life item', 'Left an Inbox proposal',
      'Checked Life access', 'Requested Drive', 'Read a page', 'Ran a browser step', 'Looked up a connected source']) {
      await expect(activity.getByText(line, {exact: true})).toBeVisible();
    }
    await activity.getByText('Paused', {exact: true}).waitFor();
    await page.getByRole('link', {name: 'Connections and security', exact: true}).click();
    await page.getByRole('button', {name: 'Stop all AI access', exact: true}).click();
    expect(psql(`select count(*) from public.life_grants where user_id='${owner}' and revoked_at is null`)).toBe('1');
    await page.getByRole('dialog').getByRole('button', {name: 'Confirm Stop'}).click();
    await expect(page.getByText('AI access stopped.', {exact: true})).toBeVisible();
    await expect(page.getByRole('region', {name: 'Live session'})).toContainText('AI access is stopped.');
    expect(psql(`select count(*) from public.life_grants where user_id='${owner}' and revoked_at is null`)).toBe('0');
    expect(psql(`select end_reason from public.life_browser_sessions where user_id='${owner}'`)).toBe('stopped');
  });
});

test.describe('local audit dates', () => {
  test.use({timezoneId: 'Asia/Kolkata', locale: 'en-US'});

  test('Day matches the displayed date and context includes legacy activity', async ({page}) => {
    test.setTimeout(90_000);
    await runLifeSql('postgres:17', [
      ...securityMigrations, 'tests/fixtures/security/settings.sql',
    ], async (psql: (statement: string) => string) => {
      psql(`with source as (
          select f.owner,(f.chat->>'client')::uuid as client,gen_random_uuid() as id,r.*
          from life_test.security_chat f cross join (values
            ('2001-01-01T18:29:59Z'::timestamptz,null),
            ('2001-01-01T18:30:00Z',null),
            ('2001-01-02T18:29:59Z','life_context'),
            ('2001-01-02T18:30:00Z','life_context')
          ) r(at,tool)
        ), inserted as (
          insert into public.life_grant_uses(user_id,request_key,client_id,scope,decision,created_at)
            select owner,id,client,'life.context.read','denied',at from source
            returning user_id,request_key
        )
        insert into lemma_life.mcp_call_details(user_id,request_key,tool,outcome)
          select i.user_id,i.request_key,s.tool,'denied' from inserted i join source s on s.id = i.request_key
          where s.tool is not null;`);
      await securityApi(page, psql, true);
      await page.goto(settings);
      await page.getByRole('link', {name: /Connections and security/}).click();
      await page.getByRole('link', {name: 'What it saw'}).click();
      await page.getByRole('combobox', {name: 'Kind', exact: true}).selectOption('life_context');
      await page.getByLabel('Day', {exact: true}).fill('2001-01-02');
      const activity = page.getByRole('region', {name: 'What it saw'}).getByRole('listitem');
      await expect(activity).toHaveCount(2);
      await expect(activity.getByText('Read Life context', {exact: true})).toHaveCount(2);
      await expect(activity.nth(0).locator('time')).toHaveText('Jan 2, 2001, 11:59 PM');
      await expect(activity.nth(1).locator('time')).toHaveText('Jan 2, 2001, 12:00 AM');
      await page.getByLabel('Day', {exact: true}).fill('2001-01-01');
      await expect(activity).toHaveCount(1);
      await expect(activity.locator('time')).toHaveText('Jan 1, 2001, 11:59 PM');
    });
  });
});

test('the Life flag gates the Settings entry and bookmarked section', async ({page}) => {
  await page.goto('/lemma/?demo=1&flags=v7Shell,v6Shell,-life#/settings?section=security&view=browser-safety');
  await expect(page.getByRole('heading', {name: 'Settings', exact: true})).toBeVisible();
  await expect(page.getByRole('link', {name: /Connections and security/})).toHaveCount(0);
  await expect(page.getByRole('heading', {name: 'Browser safety'})).toHaveCount(0);
  await expect(page.getByRole('button', {name: 'Stop all AI access'})).toHaveCount(0);
});

test('the web rule editor tightens, marks unsigned edits, and locks fixed and looser choices', async ({page}) => {
  test.setTimeout(90_000);
  await runLifeSql('postgres:17', [
    ...securityMigrations,
    'tests/fixtures/security/settings.sql', 'tests/fixtures/security/rules.sql',
  ], async (psql: (statement: string) => string) => {
    await securityApi(page, psql);
    await siteRulesApi(page, psql, change => {
      expect(change).toMatchObject({targetKind:'site',target:'https://catalogue.invalid',action:'navigate',decision:'ask-every-time'});
    });
    await page.goto(settings);
    await page.getByRole('link', {name: /Connections and security/}).click();
    await page.getByRole('link', {name: 'Site rules', exact: true}).click();
    await page.getByLabel('Group or site').selectOption('site:https://catalogue.invalid');
    const navigate = page.getByRole('group', {name: /^Navigate/});
    const allow = navigate.getByRole('radio', {name:'Allow',exact:true});
    const ask = navigate.getByRole('radio', {name:'Ask each time'});
    await expect(allow).toBeChecked();
    await ask.click();
    await expect(ask).toBeChecked();
    await expect(allow).toBeDisabled();
    await expect(navigate.getByRole('radio', {name:'Allow this session'})).toBeDisabled();
    await expect(navigate.getByText('Unsigned on this device')).toBeVisible();
    await expect(page.getByRole('group', {name:'Pay',exact:true})).toHaveCount(0);
    expect(psql("select unsigned and applied from lemma_life.policy_edits where action_class='navigate'")).toBe('t');
    await page.getByRole('button', {name: 'Rules for this session'}).click();
    await expect(ask).toBeChecked();
  });
});

test('Browser safety keeps web tightening after a reload and requires the phone to loosen', async ({page}) => {
  test.setTimeout(90_000);
  await runLifeSql('postgres:17', [
    ...securityMigrations, ...browserSafetyMigrations,
    'tests/fixtures/security/settings.sql', 'tests/fixtures/security/rules.sql',
  ], async (psql: Sql) => {
    await securityApi(page, psql);
    const expectedEdits = [
      {targetKind: 'group', target: '_browser_safety', action: 'secret.fill.code'},
      {targetKind: 'site', target: 'https://catalogue.invalid', action: 'secret.fill.password'},
      {targetKind: 'site', target: 'https://catalogue.invalid', action: 'order'},
    ];
    let edits = 0;
    await siteRulesApi(page, psql, change => {
      expect(edits).toBeLessThan(expectedEdits.length);
      expect(change).toMatchObject({...expectedEdits[edits++], scope: 'permanent', decision: 'blocked', sessionId: null});
    });
    await page.goto(settings);
    await page.getByRole('link', {name: /Connections and security/}).click();
    await page.getByRole('link', {name: 'Browser safety', exact: true}).click();
    const sms = page.getByRole('switch', {name: 'Codes from SMS'});
    const password = page.getByRole('switch', {name: 'Password fill'});
    const catalogue = page.getByRole('switch', {name: 'catalogue.invalid'});
    const openSites = () => page.getByText('Password fill sites (1)', {exact: true}).click();
    await expect(sms).toBeChecked();
    await expect(password).toBeChecked();
    await expect(page.getByRole('region', {name: 'What Claude may do alone'})).toContainText('Pay in your UPI app');
    await page.getByText('Codes from SMS', {exact: true}).click();
    await expect(sms).not.toBeChecked();
    await openSites();
    await expect(catalogue).toBeChecked();
    await page.getByText('catalogue.invalid', {exact: true}).click();
    await expect(catalogue).not.toBeChecked();
    await page.reload();
    await expect(sms).not.toBeChecked();
    await expect(sms).toBeDisabled();
    await expect(password).toBeChecked();
    await openSites();
    await expect(catalogue).not.toBeChecked();
    await expect(catalogue).toBeDisabled();

    await page.getByRole('link', {name: 'Connections and security', exact: true}).click();
    await page.getByRole('link', {name: 'Site rules', exact: true}).click();
    await page.getByLabel('Group or site').selectOption('site:https://catalogue.invalid');
    const order = page.getByRole('group', {name: /^Place orders/});
    const passkey = order.getByRole('radio', {name: 'Passkey'});
    const block = order.getByRole('radio', {name: 'Block'});
    await expect(order.getByRole('radio')).toHaveCount(2);
    await expect(passkey).toBeChecked();
    await block.click();
    await expect(block).toBeChecked();
    await expect(passkey).toBeDisabled();
    await expect(order.getByText('Unsigned on this device')).toBeVisible();
    expect(edits).toBe(expectedEdits.length);
    expect(psql(`select count(*) from lemma_life.browser_v2_policy_edits where user_id='${owner}' and unsigned and applied`)).toBe('3');
  });
});
