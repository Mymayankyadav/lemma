import {expect, test} from '@playwright/test';
import {liveTutorFixtureResponse, prepareLiveTutor} from './helpers/live-tutor';

const settings = '/lemma/?demo=1&flags=v7Shell,v6Shell,lifeCapture#/settings?section=data';

test('Settings lists device tokens, shows each token once and remembers revocation', async ({page}) => {
  await page.goto(settings);
  const tokens = page.getByRole('region', {name: 'Capture tokens'});
  await expect(tokens.getByText('No capture tokens')).toBeVisible();
  await tokens.getByLabel('Device name').fill('Phone Shortcut');
  await tokens.getByRole('button', {name: 'Create token'}).click();
  await expect(tokens.getByLabel('New capture token')).toHaveValue('example-token');
  await tokens.getByRole('button', {name: 'Done', exact: true}).click();
  await expect(tokens.getByLabel('New capture token')).toHaveCount(0);
  await page.reload();
  await expect(tokens.getByText('Phone Shortcut', {exact: true})).toBeVisible();
  await tokens.getByRole('button', {name: 'Revoke Phone Shortcut'}).click();
  await expect(tokens.getByText('Revoked', {exact: true})).toBeVisible();
  await page.reload();
  await expect(tokens.getByText('Revoked', {exact: true})).toBeVisible();
  await expect(tokens.getByRole('button', {name: 'Revoke Phone Shortcut'})).toHaveCount(0);
});

test('capture token settings are hidden with the flag off', async ({page}) => {
  await page.goto(settings.replace(',lifeCapture', ',-lifeCapture'));
  await expect(page.getByRole('heading', {name: 'Data and account'})).toBeVisible();
  await expect(page.getByRole('region', {name: 'Capture tokens'})).toHaveCount(0);
});

test('Settings can revoke an old active token and page through newer revoked tokens', async ({page}) => {
  const {payload} = await prepareLiveTutor(page);
  const active = {id: 'old-phone', label: 'Original phone', expires_at: new Date(Date.now() + 86_400_000).toISOString(),
    revoked_at: null as string | null, last_used_at: null};
  const history = Array.from({length: 101}, (_, index) => ({...active, id: `device-${index + 1}`,
    label: `Former device ${index + 1}`, revoked_at: new Date(Date.now() - (index + 1) * 1000).toISOString()}));
  const pages: number[] = [];
  await page.route('**/rest/v1/**', route => {
    const request = route.request();
    const url = new URL(request.url());
    const resource = url.pathname.split('/rest/v1/')[1];
    if (resource === 'rpc/life_revoke_capture_token') {
      expect(request.postDataJSON()).toEqual({p_id: active.id});
      active.revoked_at = new Date().toISOString();
      return route.fulfill({json: true});
    }
    if (resource === 'life_capture_tokens') {
      expect(url.searchParams.get('order')).toBe('revoked_at.desc.nullsfirst,expires_at.desc,id.asc');
      const offset = Number(url.searchParams.get('offset'));
      const limit = Number(url.searchParams.get('limit'));
      pages.push(offset);
      return route.fulfill({json: [active, ...history].slice(offset, offset + limit)});
    }
    return route.fulfill({json: liveTutorFixtureResponse(payload, resource, request.headers().accept)});
  });
  await page.goto(settings.replace('demo=1', 'demo=0'));
  const tokens = page.getByRole('region', {name: 'Capture tokens'});
  const revoke = tokens.getByRole('button', {name: 'Revoke Original phone'});
  await expect(revoke).toBeVisible();
  await revoke.click();
  await expect(tokens.getByRole('listitem').filter({hasText: 'Original phone'})).toContainText('Revoked');
  await expect(revoke).toHaveCount(0);
  await expect(tokens.getByText('Former device 51', {exact: true})).toHaveCount(0);
  await tokens.getByRole('button', {name: 'Load more tokens'}).click();
  await expect(tokens.getByText('Former device 51', {exact: true})).toBeVisible();
  expect(pages).toContain(50);
});
