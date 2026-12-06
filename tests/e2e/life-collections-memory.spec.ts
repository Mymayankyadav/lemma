import {readFile} from 'node:fs/promises';
import {expect, test} from '@playwright/test';
import {liveTutorFixtureResponse, prepareLiveTutor} from './helpers/live-tutor';

const route = (path: string) => '/lemma/?demo=1&flags=v7Shell,v6Shell,life#' + path;

for (const {path, heading, landmark, loadedText} of [
  {path: '/life/web', heading: 'Life · Web', landmark: 'Collections', loadedText: /Save a collection from the Inbox/},
  {path: '/life/memory', heading: 'Life · Memory', landmark: 'Memories', loadedText: 'A note on limits'},
]) {
  test(`open ${path} from a cold extreme workspace`, async ({page}) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(route(path).replace('demo=1', 'demo=extreme'));
    await expect(page.getByRole('heading', {name: heading, level: 1})).toBeVisible();
    const content = page.getByRole('region', {name: landmark});
    await expect(content.getByRole('link', {name: path.endsWith('web') ? 'Web' : 'Memory'}))
      .toHaveAttribute('aria-current', 'page');
    await expect(content.getByText(loadedText)).toBeVisible();
    expect(errors).toEqual([]);
  });
}

test('save a collection proposal, then export it from Life Web', async ({page}) => {
  await page.goto(route('/proposals'));
  const inbox = page.getByRole('region', {name: 'Life Inbox'});
  await expect(inbox.getByRole('heading', {name: 'Analysis reading list'})).toBeVisible();
  await inbox.getByRole('button', {name: 'Save collection'}).click();
  await expect(inbox.getByRole('status')).toHaveText('Collection saved.');
  await expect(inbox.getByRole('button', {name: 'Save collection'})).toHaveCount(0);
  await inbox.getByRole('link', {name: 'Web', exact: true}).click();
  await expect(page.getByRole('heading', {name: 'Life · Web'})).toBeVisible();
  await expect(page.getByRole('heading', {name: 'Analysis reading list'})).toBeVisible();
  await expect(page.getByText('Course staff', {exact: true})).toBeVisible();
  await expect(page.getByText('12', {exact: true})).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', {name: 'Export CSV'}).click();
  const csv = await download;
  expect(csv.suggestedFilename()).toBe('Analysis reading list.csv');
  expect(await readFile(await csv.path(), 'utf8')).toBe('Title,Author,URL,Pages,Note\r\n' +
    '"Sequences and limits","Course staff","https://example.com/limits",12,"Revisit examples"\r\n');
});

test('turn chat access off for a category and retain its memories for the owner', async ({page}) => {
  await page.goto(route('/life/memory'));
  await expect(page.getByRole('heading', {name: 'Life · Memory'})).toBeVisible();
  const access = page.getByRole('switch', {name: 'Chats can read this'});
  await expect(access).toBeChecked();
  await access.click();
  await expect(access).not.toBeChecked();
  await expect(page.getByText('A note on limits', {exact: true})).toBeVisible();
  await page.reload();
  await expect(access).not.toBeChecked();
  await expect(page.getByText('A note on limits', {exact: true})).toBeVisible();
});

test('live Web and Memory can reach saved rows beyond the first page', async ({page}) => {
  const {payload} = await prepareLiveTutor(page);
  const collectionRows = [{position: 1, title: 'Older link', url: null, note: ''}];
  const exactReference = '9007199254740993';
  const collections = Array.from({length: 52}, (_, index) => ({id: `collection-${index + 1}`,
    title: `Collection ${index + 1}`, ...(index === 51 ? {
      columns: [{name: 'Width (cm)', key: 'width_cm', type: 'number'}, {name: 'Reviewed', key: 'reviewed', type: 'boolean'},
        {name: 'Reference', key: 'reference', type: 'number'}],
      rows: [{position: 1, title: null, url: null, note: '', data: {width_cm: 3.5, reviewed: false, reference: Number(exactReference)},
        number_text: {width_cm: '3.5', reference: exactReference}}],
    } : {rows: collectionRows})}));
  const memories = Array.from({length: 51}, (_, index) => ({id: `memory-${index + 1}`,
    category_id: index < 50 ? 'current' : 'older', title: `Memory ${index + 1}`, body: 'A learning note'}));
  const categories = [{id: 'current', label: 'Current', chat_readable: false}, {id: 'older', label: 'Older', chat_readable: false}];
  await page.route('**/rest/v1/**', requestRoute => {
    const request = requestRoute.request();
    const url = new URL(request.url());
    const resource = url.pathname.split('/rest/v1/')[1];
    const offset = Number(url.searchParams.get('offset'));
    const limit = Number(url.searchParams.get('limit'));
    if (resource === 'life_collections') {
      expect(url.searchParams.get('select')).toBe('id,title,columns,rows:life_collection_rows(position,title,url,note,data,number_text)');
      expect(url.searchParams.get('order')).toBe('created_at.desc,id.asc');
      expect(url.searchParams.get('rows.order')).toBe('position.asc');
      return requestRoute.fulfill({json: collections.slice(offset, offset + limit)});
    }
    if (resource === 'life_memory_index_v') {
      expect(url.searchParams.get('order')).toBe('updated_at.desc,id.asc');
      return requestRoute.fulfill({json: memories.slice(offset, offset + limit)});
    }
    if (resource === 'memory_categories') return requestRoute.fulfill({json: categories.slice(offset, offset + limit)});
    return requestRoute.fulfill({json: liveTutorFixtureResponse(payload, resource, request.headers().accept)});
  });
  await page.goto(route('/life/web').replace('demo=1', 'demo=0'));
  const oldCollection = page.getByRole('listitem').filter({has: page.getByRole('heading', {name: 'Collection 52', exact: true})});
  const moreCollections = page.getByRole('button', {name: 'Load more collections'});
  await expect(oldCollection).toHaveCount(0);
  await moreCollections.click();
  await expect(page.getByRole('heading', {name: 'Collection 40', exact: true})).toBeVisible();
  await moreCollections.click();
  await expect(oldCollection).toBeVisible();
  await expect(oldCollection.getByText('3.5', {exact: true})).toBeVisible();
  await expect(oldCollection.getByText(exactReference, {exact: true})).toBeVisible();
  const download = page.waitForEvent('download');
  await oldCollection.getByRole('button', {name: 'Export CSV'}).click();
  const csv = await download;
  expect(csv.suggestedFilename()).toBe('Collection 52.csv');
  expect(await readFile(await csv.path(), 'utf8')).toBe('Width (cm),Reviewed,Reference\r\n3.5,false,' + exactReference + '\r\n');

  await page.getByRole('link', {name: 'Memory', exact: true}).click();
  await expect(page.getByRole('heading', {name: 'Older', exact: true})).toBeVisible();
  await expect(page.getByText('Memory 51', {exact: true})).toHaveCount(0);
  await expect(page.getByText('No memories in this category.')).toHaveCount(0);
  await page.getByRole('button', {name: 'Load more memories'}).click();
  await expect(page.getByText('Memory 51', {exact: true})).toBeVisible();
});
