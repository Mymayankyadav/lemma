import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import type { MoneyCommand } from '../../src/data/money/contract';
import { DEFAULT_MONEY_SETTINGS, moneyId } from '../../src/data/money/persona';

const live = '/lemma/?demo=0&flags=v7Shell,money';
const authKey = 'sb-yemqnhnztlbyxmjxidis-auth-token';
const owner = moneyId(701), otherOwner = moneyId(702);
const originalSession = moneyId(711), newSession = moneyId(712);
const account = moneyId(721);
const merchant = 'Evening canteen';
const note = 'Private device entry';
const ledger = `${live}#/money/spend`;
const settings = { time_zone: 'Asia/Kolkata', rollover_hour: 4, preferred_chat: 'claude', default_style: 'socratic', mix_decks: true,
  new_per_day: 20, reviews_per_day: 200, desired_retention: .9, flags: {}, connector_secret: '' };

test.use({ timezoneId: 'Asia/Kolkata', serviceWorkers: 'block' });

function fixtureSession(id: string, session: string) {
  const expires = Math.floor(Date.now() / 1000) + 3600;
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return { access_token: [encode({ alg: 'HS256', typ: 'JWT' }), encode({ sub: id, session_id: session, exp: expires, role: 'authenticated' }), 'fixture'].join('.'),
    refresh_token: 'money-outbox-local-fixture', token_type: 'bearer', expires_in: 3600, expires_at: expires,
    user: { id, email: `owner-${id.slice(-3)}@example.invalid`, aud: 'authenticated', role: 'authenticated',
      app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' } };
}

async function start(page: Page, context: BrowserContext) {
  const auth = fixtureSession(owner, originalSession);
  const state = { accept: false, commands: [] as { owner: string; session: string; command: MoneyCommand }[] };
  await page.addInitScript(({ key, auth }) => {
    if (!sessionStorage.getItem('fixture:money-auth-seeded')) {
      localStorage.setItem(key, JSON.stringify(auth));
      sessionStorage.setItem('fixture:money-auth-seeded', 'true');
    }
  }, { key: authKey, auth });
  // All requests go to in-memory fixtures. The browser exercises the real IndexedDB and Web Crypto outbox.
  await context.route('https://**/*', route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    const jwt = request.headers()['authorization']?.split('.')[1];
    const claims = jwt ? JSON.parse(Buffer.from(jwt, 'base64url').toString()) : { sub: owner, session_id: originalSession };
    const at = new Date().toISOString();
    if (path === '/auth/v1/user') return route.fulfill({ json: fixtureSession(claims.sub, claims.session_id).user });
    if (path === '/auth/v1/logout') return route.fulfill({ status: 204 });
    if (path === '/rest/v1/settings' || path === '/rest/v1/rpc/bootstrap') return route.fulfill({ json: settings });
    if (path === '/rest/v1/rpc/money_snapshot') return route.fulfill({ json: { asOf: at, settings: { ...DEFAULT_MONEY_SETTINGS, blurAmounts: false },
      accounts: [{ id: claims.sub === owner ? account : moneyId(722), kind: 'cash', label: claims.sub === owner ? 'My cash' : 'Other cash', balanceMinor: 25_000, asOf: at }] } });
    if (path === '/rest/v1/rpc/money_entries_page') return route.fulfill({ json: { items: [], total: 0, totals: { debitMinor: 0, creditMinor: 0 }, nextCursor: null } });
    if (path === '/rest/v1/rpc/money_command') {
      const command = request.postDataJSON().p as MoneyCommand;
      state.commands.push({ owner: claims.sub, session: claims.session_id, command });
      return state.accept ? route.fulfill({ json: { operationId: command.operationId, status: 'applied', actionNo: 1, changed: [], conflict: null } })
        : route.fulfill({ status: 503, json: { message: 'Loss of connectivity fixture' } });
    }
    return route.fulfill({ json: [], headers: { 'content-range': '0-0/1' } });
  });
  await page.goto(`${live}#/money/log`);
  return state;
}

async function queue(page: Page, context: BrowserContext) {
  const amount = page.getByLabel('Amount (₹)', { exact: true });
  await expect(amount).toBeFocused();
  await context.setOffline(true);
  await amount.fill('42.25');
  await page.getByText('Add merchant or note', { exact: true }).click();
  await page.getByLabel('Merchant or item', { exact: true }).fill(merchant);
  await page.getByLabel('Note', { exact: true }).fill(note);
  await page.getByRole('button', { name: 'Add ₹42.25 spend' }).click();
  await expect(page.getByRole('heading', { name: 'Pending on this device' })).toBeVisible();
  await expect(page.getByText(merchant, { exact: true })).toBeVisible();
}

async function replaceSession(page: Page, id: string, session: string) {
  await page.evaluate(({ key, auth }) => {
    const oldValue = localStorage.getItem(key);
    const newValue = JSON.stringify(auth);
    localStorage.setItem(key, newValue);
    window.dispatchEvent(new StorageEvent('storage', { key, oldValue, newValue }));
  }, { key: authKey, auth: fixtureSession(id, session) });
}

async function storedEntries(page: Page, age = false) {
  return page.evaluate(age => new Promise<{ operationId: string; status: string; encrypted: boolean; keys: string[] }[]>((resolve, reject) => {
    const opening = indexedDB.open('lemma-money-outbox', 1);
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const db = opening.result;
      const transaction = db.transaction('entries', age ? 'readwrite' : 'readonly');
      const store = transaction.objectStore('entries');
      const request = store.getAll();
      request.onsuccess = () => {
        if (age) for (const entry of request.result) store.put({ ...entry, createdAt: Date.now() - 8 * 86_400_000 });
      };
      transaction.onabort = () => { db.close(); reject(transaction.error); };
      transaction.oncomplete = () => {
        db.close();
        resolve(request.result.map(entry => ({ operationId: entry.operationId, status: entry.status,
          encrypted: entry.data instanceof ArrayBuffer && entry.data.byteLength > 0 && entry.iv instanceof Uint8Array, keys: Object.keys(entry).sort() })));
      };
    };
  }), age);
}

test('sign-out warns about pending entries and the original owner recovers them after sign-in', async ({ page, context }) => {
  await start(page, context);
  await queue(page, context);
  await context.setOffline(false);
  await page.goto(`${live}#/settings?section=data`);
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  const notice = page.getByRole('dialog', { name: 'Pending money entries' });
  await expect(notice).toContainText('1 entry is waiting on this device');
  await expect(notice.getByRole('link', { name: 'Review in Spend' })).toBeVisible();
  await notice.getByRole('button', { name: 'Sign out and keep entries' }).click();
  await expect(page).toHaveURL(/#\/sign-in/);
  expect(await storedEntries(page)).toMatchObject([{ encrypted: true }]);
  await replaceSession(page, owner, newSession);
  await page.goto(ledger);
  await page.reload();
  await expect(page.getByText('Saved during an earlier sign-in', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: new RegExp(merchant) }).click();
  await expect(page.getByRole('dialog', { name: 'Review device entry' }).getByText(note)).toBeVisible();
});

test('a new session for the same owner retries only on request, with the original operation ID', async ({ page, context }) => {
  const state = await start(page, context);
  await queue(page, context);
  const [saved] = await storedEntries(page);
  await replaceSession(page, owner, newSession);
  state.accept = true;
  await context.setOffline(false);
  await expect(page.getByText('Saved during an earlier sign-in', { exact: false })).toBeVisible();
  expect(state.commands).toEqual([]);
  await page.getByRole('button', { name: new RegExp(merchant) }).click();
  await page.getByRole('button', { name: 'Retry sync' }).click();
  await expect(page.getByRole('heading', { name: 'Pending on this device' })).toHaveCount(0);
  expect(state.commands).toMatchObject([{ owner, session: newSession, command: { operationId: saved.operationId,
    patch: { accountId: account, amountMinor: -4225, merchantText: merchant, noteText: note } } }]);
  expect(await storedEntries(page)).toEqual([]);
});

test('switching accounts leaves the original owner’s entries encrypted and does not reveal or send them', async ({ page, context }) => {
  const state = await start(page, context);
  await queue(page, context);
  await replaceSession(page, otherOwner, newSession);
  await expect(page.getByText(merchant, { exact: true })).toHaveCount(0);
  state.accept = true;
  await context.setOffline(false);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'No entries in this view' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Pending on this device' })).toHaveCount(0);
  expect(state.commands).toEqual([]);
  expect(await storedEntries(page)).toEqual([expect.objectContaining({ encrypted: true,
    keys: ['createdAt', 'data', 'id', 'iv', 'operationId', 'scope', 'status'] })]);
  await replaceSession(page, owner, moneyId(713));
  await page.reload();
  await expect(page.getByText(merchant, { exact: true })).toBeVisible();
  expect(state.commands).toEqual([]);
});

test('expiry preserves the amount and note until the owner confirms a discard', async ({ page, context }) => {
  const state = await start(page, context);
  await queue(page, context);
  await storedEntries(page, true);
  state.accept = true;
  await context.setOffline(false);
  await expect(page.getByText('Sync window expired', { exact: false })).toBeVisible();
  expect(state.commands).toEqual([]);
  expect(await storedEntries(page)).toMatchObject([{ encrypted: true, status: 'expired' }]);
  await page.getByRole('button', { name: new RegExp(merchant) }).click();
  const review = page.getByRole('dialog', { name: 'Review device entry' });
  await expect(review.getByText(note)).toBeVisible();
  await expect(review.getByText('−₹42.25', { exact: true })).toBeVisible();
  await review.getByRole('button', { name: 'Discard device copy' }).click();
  const discard = page.getByRole('dialog', { name: 'Discard this device entry?' });
  await discard.getByRole('button', { name: 'Keep device entry' }).click();
  await expect(review.getByText(note)).toBeVisible();
  expect(await storedEntries(page)).toMatchObject([{ encrypted: true }]);
  await review.getByRole('button', { name: 'Discard device copy' }).click();
  await discard.getByRole('button', { name: 'Discard entry', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Pending on this device' })).toHaveCount(0);
  expect(await storedEntries(page)).toEqual([]);
});
