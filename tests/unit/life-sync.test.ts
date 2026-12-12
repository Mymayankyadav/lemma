import {describe, expect, it, vi} from 'vitest';
import xml from '../fixtures/life-sync/arxiv.xml?raw';
import gmailFixture from '../fixtures/life-sync/gmail.json';
import githubFixture from '../fixtures/life-sync/github.json';
import youtubeFixture from '../fixtures/life-sync/youtube.json';
import {arxiv, calendarFinding, github, gmail, gmailScope, indexGmail, normalizeConfig, redactMail, youtube, type Fetch} from '../../supabase/functions/life-sync/providers';
import {handleLifeSync, type Job, type Result, type SyncDependencies} from '../../supabase/functions/life-sync/handler';

const fixedNow = new Date('2026-12-05T12:00:00Z');
function fetchMock(implementation: (url: URL, init?: RequestInit) => Response | Promise<Response>): Fetch {
  return vi.fn(async (input, init) => implementation(new URL(String(input)), init));
}

describe('Life source fixtures', () => {
  it('redacts snippets and sender, indexes dated seminars and deadlines, and suppresses security messages', async () => {
    const client = fetchMock((url, init) => {
      expect(init?.headers).toEqual({Authorization: 'Bearer recorded-access'});
      const id = url.pathname.split('/').at(-1)!;
      if (id === 'messages') {
        expect(url.searchParams.get('q')).toBe('in:inbox newer_than:7d');
        return Response.json(gmailFixture.list);
      }
      const fields = url.searchParams.get('fields')!;
      expect(fields).toBe('id,internalDate,labelIds,snippet,payload(headers(name,value))');
      return Response.json(gmailFixture.messages[id as keyof typeof gmailFixture.messages]);
    });
    const {items, next} = await gmail(client, 'recorded-access', fixedNow);
    expect(next).toBe('second-page');
    expect(items.map(item => item.kind)).toEqual(['seminar', 'deadline', 'mail']);
    expect(items[0].event).toEqual({date: '2026-12-08', time: '16:00'});
    expect(items[1].at).toBe('2026-12-09T18:29:00.000Z');
    expect(items[0].mail).toMatchObject({sender: 'Example Seminar Office', important: true});
    expect(items[0].summary).toMatch(/RSVP \[address\] or \[phone or account number\]/);
    expect(items[0].summary).not.toMatch(/555|example\.test|Example Street/);
    expect(items[2]).toMatchObject({title: 'Account security message', summary: '', mail: {important: false}});
    expect(JSON.stringify(items)).not.toContain('123456');
    expect(calendarFinding('Seminar 2026-02-30', '', fixedNow)).toEqual({kind: 'seminar'});
    expect(calendarFinding('Seminar', 'December 8, 2026 at 4 pm', fixedNow))
      .toEqual({kind: 'seminar', event: {date: '2026-12-08', time: '16:00'}});
    expect(calendarFinding('Deadline', 'Submit by 9 Dec 2026 at 11:59 p.m.', fixedNow))
      .toEqual({kind: 'deadline', event: {date: '2026-12-09', time: '23:59'}});
    expect(calendarFinding('Call for applications', 'Registration opens 2026-12-01 at 09:00. Deadline 2026-12-09 at 17:00.', fixedNow))
      .toEqual({kind: 'deadline', event: {date: '2026-12-09', time: '17:00'}});
    expect(calendarFinding('Application deadline', 'Registration opens 2026-12-01 at 09:00.', fixedNow)).toEqual({kind: 'deadline'});
    expect(calendarFinding('Deadline', 'Deadline 2026-12-08 or 2026-12-09.', fixedNow)).toEqual({kind: 'deadline'});
    expect(redactMail('Seminar 2026-12-08 16:30; call 555-0101 or 6123-4567'))
      .toBe('Seminar 2026-12-08 16:30; call [phone or account number] or [phone or account number]');
    expect(Array.from(redactMail('😀'.repeat(220))).length).toBe(200);
    expect(redactMail('Call (202) 555-0109 or +91 98765 43210 ext 12')).toBe('Call [phone or account number] or [phone or account number]');
  });

  it('redacts international phone punctuation and digits while preserving recognized dates', () => {
    expect(redactMail('Call +1‑202‑555‑0109 or +٩١ ٩٨٧٦٥ ٤٣٢١٠'))
      .toBe('Call [phone or account number] or [phone or account number]');
    expect(redactMail('Date 2026-12-08; call +49 (0) 30/123456 or ＋１–２０２–５５５–０１０９.'))
      .toBe('Date 2026-12-08; call [phone or account number] or [phone or account number].');
  });

  it('redacts labelled street addresses without requiring a street suffix', () => {
    expect(redactMail('Shipping address: Flat 12, Example Residency, Sector 8, Bengaluru 560100. Seminar on 2026-12-08.'))
      .toBe('[address]. Seminar on 2026-12-08.');
    expect(redactMail('Ship to: 2 Esplanade, Example City, State 99999\nDeadline 2026-12-09.'))
      .toBe('[address] Deadline 2026-12-09.');
  });

  it.each(['-', '‐', '‑', '–', '—', '−'])(
    'redacts dash-separated postal labels and retains an adjacent event: %s', delimiter => {
      for (const label of ['Delivery address', 'Shipping address', 'Billing address', 'Mailing address', 'Postal address', 'Address']) {
        const snippet = label + ' ' + delimiter + ' 42 Example Gardens, Exampleton. Seminar on 2026-12-08, at 16:00.';
        const item = indexGmail({id: 'fixture-postal-dash', internalDate: String(fixedNow.getTime()),
          labelIds: ['IMPORTANT'], snippet, payload: {headers: [{name: 'Subject', value: 'Delivery notice'}]}}, fixedNow);
        expect(item).toMatchObject({kind: 'seminar', event: {date: '2026-12-08', time: '16:00'}, mail: {important: true}});
        expect(item?.summary).toContain('[address]');
        expect(item?.summary).toContain('Seminar on 2026-12-08, at 16:00.');
        expect(JSON.stringify(item)).not.toMatch(/Example Gardens|Exampleton/);
        expect(redactMail(snippet)).toBe(item?.summary);
      }
    });

  it.each(['42 Example Gardens, Exampleton', '42B Example Garden, Sampleton', '42/2 Example Gdns, Sampleton',
    '42A–46B Example Gardens, Sampleton', 'Example Gardens 42B, Exampleton'])(
    'redacts a bare Gardens address without a postal label: %s', snippet => {
      const item = indexGmail({id: 'fixture-bare-gardens', internalDate: String(fixedNow.getTime()), snippet,
        payload: {headers: [{name: 'Subject', value: 'Address updated'}]}}, fixedNow);
      expect(item?.summary).toBe('[address]');
      expect(JSON.stringify(item)).not.toMatch(/Example Gardens|Exampleton|Sampleton/);
      expect(redactMail(snippet)).toBe('[address]');
      expect(redactMail('We visited 42 gardens. Seminar on 2026-12-08, at 16:00.'))
        .toBe('We visited 42 gardens. Seminar on 2026-12-08, at 16:00.');
    });

  it.each([
    'The venue for the seminar is 12 Example Parade, Exampleton.',
    'The location of the meeting is 18 Sample Promenade, Exampletown.',
    'The venue of our algebraic topology workshop will be 26 Example Quadrant, Sample City.',
    'Location for the annual 3D printing workshop: 14 Orchard Quadrant, Sampletown.',
    'The location for the visiting-speaker colloquium is now 42 Example Parade, Sampleton.',
    'Seminar location: 10 Example Parade, Sampleton.',
    'Seminar venue: 6 Sample Promenade, Exampletown.',
    'Meeting location is 42 Example Quadrant, Sample City.',
    'Seminar venue = 24B Test Esplanade,\nExampleton.',
    'Event location — 16 Harbor Parade\nExampleville.',
    'Workshop venue:\nNo. 12B Sample Precinct, Fictional Borough.',
    'Seminar venue: #14 Orchard Quadrant, Sampletown.',
    'Event location: 24A–26B Sample Esplanade, Modeltown;',
  ])('removes labelled venue addresses without a postcode and retains the event: %s', address => {
    const snippet = address + ' Seminar on 2026-12-07 at 12:00.';
    const item = indexGmail({id: 'fixture-venue', internalDate: String(fixedNow.getTime()), labelIds: ['IMPORTANT'],
      snippet, payload: {headers: [{name: 'Subject', value: 'Topology seminar'}]}}, fixedNow);
    expect(item).toMatchObject({kind: 'seminar', event: {date: '2026-12-07', time: '12:00'}, mail: {important: true}});
    expect(item?.summary).toMatch(/\[address\].*Seminar on 2026-12-07 at 12:00/);
    expect(JSON.stringify(item)).not.toMatch(/Example Parade|Sampleton|Sample Promenade|Exampletown|Example Quadrant|Sample City|Test Esplanade|Exampleton|Harbor Parade|Exampleville|Sample Precinct|Fictional Borough|Orchard Quadrant|Sampletown|Sample Esplanade|Modeltown/);
    expect(redactMail(snippet)).toBe(item?.summary);
  });

  it.each([
    ['Meeting location: 10 Example Parade, Sampleton AB1 2CD.', '10 Example Parade'],
    ['Meet at 67 Marigold Promenade, Example Village 122002.', '67 Marigold Promenade'],
    ['Delivery: 7 Orchid Enclave, Sample City 560100.', '7 Orchid Enclave'],
    ['Meet at 10 Example Parade Exampletown AB1 2CD.', '10 Example Parade'],
    ['Meeting location: 16 Harbor View\nExampleville 62701.', '16 Harbor View'],
    ['Seminar at 14 Orchard Quadrant, Modeltown AB1 2CD on 2026-12-08 at 16:00.', '14 Orchard Quadrant'],
    ['Our mailing address is 42, Example Road, Newtown, IL 62701.', '42, Example Road'],
    ['Please send the forms to PO Box 1234, Springfield, IL 62701.', 'Box 1234'],
    ['Return to P.O. Box 1234, Example City, State 62701.', 'Box 1234'],
    ['Meet at 42, Example Road, Newtown, IL 62701. Seminar on 2026-12-08.', '42, Example Road'],
    ['Call 650, 555, 0142 for assistance.', '650'],
    ['Your parcel was delivered to Flat 4B, 12 Example Walk, Sampletown, XX1 1XX.', 'Flat 4B'],
    ['Meet me at Flat 12B, Example Towers, 2nd Cross, Sample Layout, Sample City 999999.', 'Flat 12B'],
    ['Seminar at 42 Example Walk on 2026-12-08 at 16:00.', '42 Example Walk'],
    ['Your parcel was delivered to Flat 4B,\n12 Example Walk,\nSampletown, XX1 1XX.', 'Flat 4B'],
    ['Seminar at 42 Example Road, 2026-12-08 at 16:00.', '42 Example Road'],
    ['Meet at 5 Rue des Exemples, 99999 Ville-exemple. Seminar on 2026-12-08.', '5 Rue des Exemples'],
    ['Seminar at 12 Calle Ejemplo, Ciudad Modelo 99999 on 2026-12-08.', '12 Calle Ejemplo'],
    ['Your parcel is on its way to 24B Willow Lane, Exampleton EX1 4AA.', '24B Willow Lane'],
    ['Seminar at 24B/2A Willow Lane, Exampleton EX1 4AA on 2026-12-08.', 'Willow Lane'],
    ['Seminar at 24A–26B Willow Lane, Exampleton EX1 4AA on 2026-12-08.', 'Willow Lane'],
    ['Seminar at 5B Rue des Exemples, Exampleton EX1 4AA on 2026-12-08.', 'Rue des Exemples'],
  ])('redacts ordinary address and phone wording before indexing: %s', (snippet, privateText) => {
    const item = indexGmail({id: 'fixture-contact', internalDate: String(fixedNow.getTime()),
      snippet, payload: {headers: [{name: 'Subject', value: 'Seminar office'}]}}, fixedNow);
    expect(item?.summary).toMatch(/\[(?:address|phone or account number)\]/);
    expect(JSON.stringify(item)).not.toContain(privateText);
    expect(JSON.stringify(item)).not.toContain('62701');
    expect(redactMail(snippet)).not.toContain(privateText);
    if (snippet.includes('2026-12-08')) expect(item?.summary).toContain('2026-12-08');
    expect(JSON.stringify(item)).not.toMatch(/Sampletown|Sampleton|Example Towers|Example Village|Exampletown|Exampleville|Sample City|Modeltown|Sample Layout|99999|122002|560100|AB1 2CD|XX1 1XX|Ville-exemple|Ciudad Modelo|Exampleton|EX1 4AA/);
  });

  it.each([
    'Calle Ejemplo 24, Ciudad Modelo 28000',
    'Calle Ejemplo 24, 28000 Ciudad Modelo',
    'Rue des Exemples 17B, 75000 Ville-exemple',
    'Beispielstraße 24B, 12345 Musterstadt',
    'Willow Lane 24B, Exampletown AB1 2CD',
    'Willow Lane 24A–26B, Exampletown AB1 2CD',
    'Calle Ejemplo nº 24, Ciudad Modelo 28000',
  ])('removes street-first postal components while retaining the adjacent event: %s', address => {
    const snippet = 'Seminar at ' + address + ' on 2026-12-08 at 16:00.';
    const item = indexGmail({id: 'fixture-street-first', internalDate: String(fixedNow.getTime()),
      snippet, payload: {headers: [{name: 'Subject', value: 'Office notice'}]}}, fixedNow);
    expect(item).toMatchObject({kind: 'seminar', event: {date: '2026-12-08', time: '16:00'}});
    expect(item?.summary).toMatch(/\[address\].*2026-12-08 at 16:00/);
    expect(JSON.stringify(item)).not.toMatch(/Calle Ejemplo|Ciudad Modelo|28000|Rue des Exemples|Ville-exemple|75000|Beispielstraße|Musterstadt|12345|Willow Lane|Exampletown|AB1 2CD/);
    expect(redactMail(snippet)).toBe(item?.summary);
  });

  it('redacts a street-first delivery address and a street number at the end of a sentence', () => {
    const snippet = 'The package was delivered at Calle Ejemplo 24, Ciudad Modelo 28000.';
    const item = indexGmail({id: 'fixture-delivery', internalDate: String(fixedNow.getTime()),
      snippet, payload: {headers: [{name: 'Subject', value: 'Workspace notice'}]}}, fixedNow);
    expect(item).toMatchObject({kind: 'mail', summary: 'The package was delivered at [address]'});
    expect(redactMail('Meet at Calle Ejemplo 24. Seminar on 2026-12-08.'))
      .toBe('Meet at [address]. Seminar on 2026-12-08.');
  });

  it.each([
    {snippet: 'Your package is headed to B-17, Sample Layout Phase 1, Example City 560100.',
      privateParts: ['B-17', 'Sample Layout Phase 1', 'Example City', '560100']},
    {snippet: 'Your parcel is on its way to A/23, Example Phase 2, Newtown 999999.',
      privateParts: ['A/23', 'Example Phase 2', 'Newtown', '999999']},
    {snippet: 'The parcel is en route to C–7, Fictional Sector 8, Example City 999999.',
      privateParts: ['C–7', 'Fictional Sector 8', 'Example City', '999999']},
    {snippet: 'Your package is bound for AB12, Sample Estate, Exampletown AB1 2CD.',
      privateParts: ['AB12', 'Sample Estate', 'Exampletown', 'AB1 2CD']},
    {snippet: 'Delivery is headed to B17 Example Towers, Exampletown AB1 2CD.',
      privateParts: ['B17', 'Example Towers', 'Exampletown', 'AB1 2CD']},
    {snippet: 'Seminar at B-17, Example Phase 1, Sample City 999999 on 2026-12-08 at 16:00.',
      privateParts: ['B-17', 'Example Phase 1', 'Sample City', '999999']},
  ])('redacts a contextual building address and its postal continuation: $snippet', ({snippet, privateParts}) => {
    const item = indexGmail({id: 'fixture-building', internalDate: String(fixedNow.getTime()),
      snippet, payload: {headers: [{name: 'Subject', value: 'Fixture update'}]}}, fixedNow);
    for (const value of privateParts) expect(JSON.stringify(item)).not.toContain(value);
    expect(item?.summary).toContain('[address]');
    expect(redactMail(snippet)).toBe(item?.summary);
    if (snippet.startsWith('Seminar')) {
      expect(item).toMatchObject({kind: 'seminar', event: {date: '2026-12-08', time: '16:00'}});
      expect(item?.summary).toContain('2026-12-08 at 16:00');
    }
  });

  it('redacts a bare building address and keeps the following delivery sentence', () => {
    const snippet = 'D-17, Sample Enclave, Exampletown 110016. Delivery expected tomorrow.';
    const item = indexGmail({id: 'fixture-bare-building', internalDate: String(fixedNow.getTime()), labelIds: ['IMPORTANT'],
      snippet, payload: {headers: [{name: 'Subject', value: 'Delivery update'}]}}, fixedNow);
    expect(item).toMatchObject({kind: 'mail', title: 'Delivery update', summary: '[address]. Delivery expected tomorrow.',
      mail: {important: true}});
    expect(JSON.stringify(item)).not.toMatch(/D-17|Sample Enclave|Exampletown|110016/);
    expect(redactMail(snippet)).toBe(item?.summary);
  });

  it.each([
    'A/23, Example Phase 2, Newtown 999999',
    'C–7, Fictional Sector 8, Example City 999999',
    'D-17/2, Sample Estate, Exampletown AB1 2CD',
    'Ａ-１７, Sample Estate, Exampletown AB1 2CD',
    'B/17, Exampletown AB1 2CD',
  ])('redacts an unlabelled building address and preserves an adjacent seminar time: %s', address => {
    const snippet = `${address}; Seminar on 2026-12-08, at 16:00.`;
    const item = indexGmail({id: 'fixture-bare-building-event', internalDate: String(fixedNow.getTime()), labelIds: ['IMPORTANT'],
      snippet, payload: {headers: [{name: 'Subject', value: 'Workspace update'}]}}, fixedNow);
    expect(item).toMatchObject({kind: 'seminar', summary: '[address]; Seminar on 2026-12-08, at 16:00.',
      event: {date: '2026-12-08', time: '16:00'}, mail: {important: true}});
    expect(JSON.stringify(item)).not.toContain(address);
    expect(redactMail(snippet)).toBe(item?.summary);
  });

  it.each(['Delivery update', 'Address updated'])('uses an explicit postal subject for a one-locality address: %s', subject => {
    const snippet = 'D/17, Exampletown 110016. Delivery expected tomorrow.';
    const item = indexGmail({id: 'fixture-subject-building', internalDate: String(fixedNow.getTime()), labelIds: ['IMPORTANT'],
      snippet, payload: {headers: [{name: 'Subject', value: subject}]}}, fixedNow);
    expect(item).toMatchObject({kind: 'mail', summary: '[address]. Delivery expected tomorrow.', mail: {important: true}});
    expect(JSON.stringify(item)).not.toMatch(/D\/17|Exampletown|110016/);
    expect(redactMail(snippet)).toBe(snippet);
  });

  it.each([
    ['Calendar reminder', 'The tutorial meets at B-17, then participants move to the library.'],
    ['Calendar reminder', 'CS-17, library catalogue, reference number 110016.'],
    ['Delivery update', 'D-17, order number 110016.'],
    ['Delivery update', 'D/17, tracking id 110016.'],
    ['Delivery update', 'B-17, measured at 18 degrees.'],
  ])('retains an ordinary identifier without an address: %s', (subject, reference) => {
    const snippet = `${reference} Seminar on 2026-12-08, at 16:00.`;
    const item = indexGmail({id: 'fixture-nonpostal-building', internalDate: String(fixedNow.getTime()), labelIds: ['IMPORTANT'],
      snippet, payload: {headers: [{name: 'Subject', value: subject}]}}, fixedNow);
    expect(item).toMatchObject({kind: 'seminar', summary: snippet, event: {date: '2026-12-08', time: '16:00'},
      mail: {important: true}});
    expect(redactMail(snippet)).toBe(snippet);
  });

  it.each([
    ['Account update', 'Your passphrase is winter-example-fern.', 'winter-example-fern'],
    ['Account update', 'Your pass phrase is winter-example-fern.', 'winter-example-fern'],
    ['Account update', 'Your pass-phrase is winter-example-fern.', 'winter-example-fern'],
    ['Account update', 'Your pass‑phrase is winter-example-fern.', 'winter-example-fern'],
    ['Requested update', 'To verify your account, you will need to enter AE892R.', 'AE892R'],
    ['Requested update', 'To log in, use the following code below: opal-coral.', 'opal-coral'],
    ['Requested update', 'To log in, use the following code below—opal-coral.', 'opal-coral'],
    ['Requested update', 'To log in, use the following code below. opal-coral', 'opal-coral'],
    ['Requested update', 'To log in, use the following code below.\nopal-coral', 'opal-coral'],
    ['Requested update', 'To sign into Lemma, you’re asked to enter xkp fzr.', 'xkp fzr'],
    ['Requested update', 'To verify your account, kindly first type A9E2RZ.', 'A9E2RZ'],
    ['Requested update', 'Use this code shown above: xkp fzr to verify your email.', 'xkp fzr'],
    ['Requested update', 'Your authorization code is as follows: opal-coral.', 'opal-coral'],
    ['Requested update', 'Sign in with the code “below”.', 'below'],
    ['Requested update', 'Your authorization code is “here”: use it to sign in.', 'here'],
    ['Your account update', 'To sign in to your account, copy and paste the following code: 824615.', '824615'],
    ['Your account update', 'To sign in, paste the following code: 824615.', '824615'],
    ['Your account update', 'Copy and paste 824615 into the app to log in.', '824615'],
    ['Your account update', 'Copy & paste the following code to sign in: xkp fzr.', 'xkp fzr'],
    ['Your account update', 'To sign in, copy/paste the following code: opal-coral.', 'opal-coral'],
    ['Your account update', 'To sign in, copy-and-paste the following code: opal-coral.', 'opal-coral'],
    ['Your account update', 'To sign in, paste in the following code: 824615.', '824615'],
    ['Your account update', 'To sign in, enter in the following code: 824615.', '824615'],
    ['Your account update', 'To sign in, type in the following code: 824615.', '824615'],
    ['Your account update', 'To verify your account, key in opal-coral.', 'opal-coral'],
    ['Your account update', 'To sign in, submit the following code: 824615.', '824615'],
    ['Notice', 'Use the code a9R7Xv when prompted to sign in.', 'a9R7Xv'],
    ['Account update', 'Sign in with the code xkpfzr.', 'xkpfzr'],
    ['Account update', 'Use xkpfzr to sign in to your account.', 'xkpfzr'],
    ['Account update', 'Use xkp fzr to sign in to your account.', 'xkp fzr'],
    ['Account update', 'Sign in with the code xkp fzr.', 'xkp fzr'],
    ['Account update', 'Your code is xkp fzr. Use it to sign in.', 'xkp fzr'],
    ['Account update', 'Your code is “to in at”.', 'to in at'],
    ['Account update', 'Use this six-letter code to log in: abcfgh.', 'abcfgh'],
    ['Account update', 'To sign in, enter abc def.', 'abc def'],
    ['Account update', 'Enter abc-def to sign in.', 'abc-def'],
    ['Workspace notice', 'Your sign-in verification token is 482639.', '482639'],
    ['Workspace notice', 'Use this 6-digit code to log in: 482639.', '482639'],
    ['Account update', 'Your 2-step verification number is 481726. It will expire in 10 minutes.', '481726'],
    ['Account update', 'Your authorization code is 654321. It will expire in 10 minutes.', '654321'],
    ['Sign-in challenge', 'Your PIN is 654321.', '654321'],
    ['Access alert', 'Your security code is 748205.', '748205'],
    ['Account notification', 'Your 2FA code is 917846.', '917846'],
    ['Access alert', 'Enter 684253 to sign in.', '684253'],
    ['Access alert', 'Use A7B-2C9 to log in.', 'A7B-2C9'],
    ['Access alert', 'Enter ６８４２５３ to sign in.', '６８４２５３'],
    ['Access alert', 'Enter 684253 to verify your email address.', '684253'],
    ['Access alert', 'Your code is 684253. It expires in 10 minutes.', '684253'],
    ['Access alert', 'Code: 384920', '384920'],
    ['Access alert', 'Use A7B-2C9 to confirm your phone number.', 'A7B-2C9'],
    ['Access alert', 'Your code is ABCDEF.', 'ABCDEF'],
    ['Access alert', 'To sign in, enter 684253.', '684253'],
    ['Access alert', 'Use A7B.2C9 to log in.', 'A7B.2C9'],
    ['Access alert', 'Sign in with 684253.', '684253'],
    ['Sign-in required', 'Enter 684253.', '684253'],
    ['New sign-in notification', 'Use 123 456 to sign in.', '123 456'],
    ['Sign-in required', 'Enter the following code: 121212.', '121212'],
    ['Access alert', 'Use １２３ ４５６ to verify your email address.', '１２３ ４５６'],
    ['Sign-in alert', '123456 is your code to sign in.', '123456'],
    ['Account access', 'Your code is: 123456', '123456'],
    ['Access alert', '123 456 is your code to verify your email address.', '123 456'],
    ['Access alert', 'A7B.2C9 is your code to log in.', 'A7B.2C9'],
    ['Access alert', '123456 — your code to sign in.', '123456'],
    ['Access alert', 'Your code is — 123 456.', '123 456'],
    ['Access alert', 'Your code is: “123456”.', '123456'],
    ['Access alert', 'To sign in, enter the following code — 123456.', '123456'],
    ['Workspace notice', 'Your code to sign in is 684253.', '684253'],
    ['Workspace notice', 'Your code to finish signing in is: “684253”.', '684253'],
    ['Workspace notice', 'Your code for email verification is 684253.', '684253'],
    ['Workspace notice', 'Use the following code to confirm your email address: 684253.', '684253'],
    ['Workspace notice', 'Use 684253 to finish signing in. This number expires in 10 minutes.', '684253'],
    ['Workspace notice', 'Enter 684253 to complete your sign-in.', '684253'],
    ['Workspace notice', 'Use A7B.2C9 to resume logging in.', 'A7B.2C9'],
    ['Workspace notice', 'Finish signing in by entering 684253.', '684253'],
    ['Workspace notice', 'Your temporary account access code is ABCDEF.', 'ABCDEF'],
    ['Workspace notice', 'Your single-use code is 684253.', '684253'],
    ['Workspace update', 'The code is 482731. Enter it to sign in.', '482731'],
    ['Workspace update', 'This code is 482731. Use it to log into your account.', '482731'],
    ['Workspace update', 'The temporary code is: “482731”.', '482731'],
    ['Workspace update', 'For verification, the code is 482 731. Use it to confirm your login.', '482 731'],
    ['Workspace update', 'The code to sign in on the website is 482731.', '482731'],
    ['Workspace update', 'Enter 482731 in the app to sign in.', '482731'],
    ['Workspace update', 'Type A7B.2C9 into the confirmation field to verify your email.', 'A7B.2C9'],
    ['Workspace update', 'Use 482731 on the website to log into your account.', '482731'],
    ['Workspace update', 'Use 482731 through the portal for sign-in.', '482731'],
    ['Workspace update', 'Provide 482731 using the desktop browser to authenticate.', '482731'],
    ['Workspace update', 'Enter 482731 in this account verification form to approve your login request.', '482731'],
    ['Workspace update', 'To sign in on your phone, enter 482731.', '482731'],
    ['Workspace update', 'To verify your email in the verification form, type 482731.', '482731'],
    ['Workspace update', 'Confirm your login in the app with 482731.', '482731'],
  ])('keeps credentials out of indexed %s mail', (subject, snippet, credential) => {
    const item = indexGmail({id: 'fixture-sign-in', internalDate: String(fixedNow.getTime()),
      labelIds: ['INBOX', 'IMPORTANT'], snippet, payload: {headers: [{name: 'Subject', value: subject}]}}, fixedNow);
    expect(item).toMatchObject({kind: 'mail', title: 'Account security message', summary: '', mail: {important: false}});
    expect(JSON.stringify(item)).not.toContain(credential);
    expect(redactMail(snippet)).not.toContain(credential);
  });

  it.each([
    {subject: 'Sign in to your work account', snippet: 'You’ll need to enter the code shown below\nxkp fzr.', credential: 'xkp fzr'},
    {subject: 'Your authorization code is below', snippet: 'opal-coral. It expires in 10 minutes.', credential: 'opal-coral'},
    {subject: 'Your authorization token', snippet: 'Copy and paste the following code: 824615.', credential: '824615'},
    {subject: 'Sign-in required', snippet: 'Paste in the following code: xkp fzr.', credential: 'xkp fzr'},
  ])('protects a credential value under the authentication subject $subject', ({subject, snippet, credential}) => {
    const item = indexGmail({id: 'fixture-subject-code-locator', internalDate: String(fixedNow.getTime()),
      labelIds: ['IMPORTANT'], snippet, payload: {headers: [{name: 'Subject', value: subject}]}}, fixedNow);
    expect(item).toMatchObject({kind: 'mail', title: 'Account security message', summary: '', mail: {important: false}});
    expect(JSON.stringify(item)).not.toContain(credential);
  });

  it.each(['a9R7Xv', 'xkpfzr', 'xkp fzr', 'qz mn pv', '482 731', '482731 abR', '“to in at”'])(
    'keeps request conditions outside the literal credential: %s', credential => {
      for (const [subject, snippet] of [
        ['Notice', 'Use the code ' + credential + ' when prompted to sign in.'],
        ['Notice', 'Use ' + credential + ' when you are prompted to sign in.'],
        ['Notice', 'Type ' + credential + ' when asked to verify your email address.'],
        ['Notice', 'Provide ' + credential + ' upon request to confirm your account.'],
        ['Notice', 'Use ' + credential + ' in the app when prompted to sign in.'],
        ['Notice', 'Use ' + credential + ', if you’re asked to log in.'],
        ['Notice', 'Use this code when prompted to sign in: ' + credential + '.'],
        ['Notice', 'Your access token is ' + credential + ', keep this window open.'],
        ['Notice', 'Your access token is ' + credential + ' (valid for ten minutes).'],
        ['Sign in required', 'Enter ' + credential + ' when prompted.'],
        ['Your authorization token', '(' + credential + ') when asked.'],
      ]) {
        const item = indexGmail({id: 'fixture-conditional-credential', internalDate: String(fixedNow.getTime()),
          labelIds: ['IMPORTANT'], snippet, payload: {headers: [{name: 'Subject', value: subject}]}}, fixedNow);
        expect(item).toMatchObject({kind: 'mail', title: 'Account security message', summary: '',
          mail: {sender: 'Gmail', important: false}});
        expect(JSON.stringify(item)).not.toContain(credential);
        expect(item?.event).toBeUndefined();
        if (subject === 'Notice') expect(redactMail(snippet)).toBe('[security code]');
      }
    });

  it.each(['Lemma', 'Example University', 'Workspace Cloud 2', 'École Exemple', 'workspace.example.invalid'])(
    'recognizes named sign-in destinations in code and link instructions: %s', destination => {
      const link = 'https://example.invalid/go/Q29XNG';
      for (const purpose of ['Sign into ' + destination, 'Log in to ' + destination]) {
        for (const [subject, snippet, secret] of [
          ['Notice', purpose + ': ' + link, link],
          ['Notice', purpose + ' with xkpfzr.', 'xkpfzr'],
          ['Notice', 'Your code to ' + purpose + ' is xkpfzr.', 'xkpfzr'],
          ['Notice', 'Use this link to ' + purpose + ': ' + link, link],
          [purpose, 'Enter xkpfzr.', 'xkpfzr'],
          [purpose, link, link],
        ]) {
          const item = indexGmail({id: 'fixture-named-authentication', internalDate: String(fixedNow.getTime()),
            labelIds: ['IMPORTANT'], snippet, payload: {headers: [{name: 'Subject', value: subject}]}}, fixedNow);
          expect(item).toMatchObject({kind: 'mail', title: 'Account security message', summary: '', mail: {important: false}});
          expect(JSON.stringify(item)).not.toContain(secret);
          if (subject === 'Notice') expect(redactMail(snippet)).toBe('[security code]');
        }
      }
    });

  it.each(['xkpfzr', 'XmPqR', 'bvt', 'éclzt', 'br-kln', 'az.dev', 'xkp fzr', 'qz mn pv', 'écl zrt', 'b7t z2n'])(
    'protects literal authentication values independently of casing or grouping: %s', credential => {
      for (const [subject, snippet] of [
        ['Account update', 'Use ' + credential + ' in the app to sign in.'],
        ['Account update', 'To sign in, enter the code ' + credential + '.'],
        ['Account update', 'Sign in with the code ' + credential + ', then close this message.'],
        ['Account update', 'To sign in, enter ' + credential + ' before the timer expires.'],
        ['Account update', 'Your access token is ' + credential + ', valid for ten minutes.'],
        ['Account update', credential + ' is your authorization token.'],
        ['Your authorization token', credential + '. It expires in 10 minutes.'],
        ['Sign in to your account', 'Enter ' + credential + '. It expires in ten minutes.'],
        ['Sign in required', 'Enter ' + credential + ' before it expires.'],
      ]) {
        const item = indexGmail({id: 'fixture-alphabetic-credential', internalDate: String(fixedNow.getTime()),
          labelIds: ['IMPORTANT'], snippet, payload: {headers: [{name: 'Subject', value: subject}]}}, fixedNow);
        expect(item).toMatchObject({kind: 'mail', title: 'Account security message', summary: '',
          mail: {sender: 'Gmail', important: false}});
        expect(item?.event).toBeUndefined();
        expect(item?.at).toBeUndefined();
        expect(JSON.stringify(item)).not.toContain(credential);
        if (subject === 'Account update') expect(redactMail(snippet)).toBe('[security code]');
      }
    });

  it.each([
    'Use your phone to sign in to your account.',
    'Sign in with your school account.',
    'Sign in with school account.',
    'Use text message to sign in.',
    'Use phone verification to sign in.',
    'Sign in with a hardware key.',
    'Sign in with authenticator app.',
    'Sign in with GOOGLE.',
    'Use SSO to sign in.',
    'Log in with your 2FA app.',
    'Sign in with the code we sent.',
    'Sign in with the code you received.',
    'Sign in with the code shown on your phone.',
    'Sign in with your access token.',
    'Your access token is available.',
    'Your refresh token is active today.',
    'Your access token is ready now.',
    'Your access token must remain secret.',
    'Find the multifactor authentication number in your profile.',
    'Here is your code.',
    'Below is your access token.',
    'Sign in with school account, then close this message.',
    'Sign in with the code you received, then close this message.',
    'Sign in with the code before the timer expires.',
    'To sign in, enter your username before the timer expires.',
    'To sign in, enter full name before the timer expires.',
    'To sign in, enter email address before it expires.',
    'To sign in, enter date of birth before the timer expires.',
    'Use your phone when prompted to sign in.',
    'Sign in with your school account if prompted.',
    'Use an authenticator app upon request to sign in.',
    'To sign in, enter user name when prompted.',
    'Use the code when prompted to sign in.',
    'Use the code displayed in the app when prompted to sign in.',
    'Your access token is available when requested.',
    'Your access token is stored encrypted when requested.',
    'To log in, you’ll need to use your school account.',
    'To sign in, you are expected to enter your email address.',
    'You will need to enter 481726.',
    'The access token is shown below after you sign in.',
    'To log in, use the following code below. Do not share.',
    'Your authorization code below. December 8, 2026 at 16:00.',
    'To find the paper, paste the following code: 824615. Sign in to RSVP.',
    'Copy and paste the following code: 824615. Sign in separately to RSVP.',
    'Paste 824615.',
    'To sign in, copy 2FA app details from the prior page.',
    'To sign in, copy browser settings.',
    'To sign in, submit account ID.',
  ])('preserves sign-in methods and value-free references: %s', prefix => {
    const snippet = prefix + ' Seminar December 8, 2026 at 16:00.';
    const item = indexGmail({id: 'fixture-authentication-method', internalDate: String(fixedNow.getTime()),
      labelIds: ['IMPORTANT'], snippet, payload: {headers: [{name: 'Subject', value: 'Account update'}]}}, fixedNow);
    expect(item).toMatchObject({kind: 'seminar', summary: snippet, mail: {important: true},
      event: {date: '2026-12-08', time: '16:00'}});
    expect(redactMail(snippet)).toBe(snippet);
  });

  it.each(['Use your phone.', 'Use the authenticator.', 'Use Google.', 'Enter this in the app.',
    'Paste the following course code: MATH621.'])(
    'keeps a subject-bound method visible without mistaking it for a literal: %s', prefix => {
      const snippet = prefix + ' Seminar December 8, 2026 at 16:00.';
      const item = indexGmail({id: 'fixture-subject-method', internalDate: String(fixedNow.getTime()),
        labelIds: ['IMPORTANT'], snippet, payload: {headers: [{name: 'Subject', value: 'Sign in to your account'}]}}, fixedNow);
      expect(item).toMatchObject({kind: 'seminar', summary: snippet, mail: {important: true},
        event: {date: '2026-12-08', time: '16:00'}});
    });

  it('preserves a method reference under an exact credential subject', () => {
    const snippet = 'Copy your phone. Seminar December 8, 2026 at 16:00.';
    const item = indexGmail({id: 'fixture-credential-subject-method', internalDate: String(fixedNow.getTime()),
      labelIds: ['IMPORTANT'], snippet, payload: {headers: [{name: 'Subject', value: 'Your authorization token'}]}}, fixedNow);
    expect(item).toMatchObject({kind: 'seminar', summary: snippet, mail: {important: true},
      event: {date: '2026-12-08', time: '16:00'}});
  });

  it.each([
    'https://accounts.example.invalid/magic?token=ABC482TOKEN',
    'https://accounts.example.invalid/l/mczqhd',
    'https://auth.example.invalid/#access_token=qtzN7p',
  ])('suppresses credential-bearing sign-in links in every URL component: %s', link => {
    for (const snippet of [
      'Use this link to sign in: ' + link + '.',
      'Follow the following URL to log into your account:\n' + link,
      'To sign in, click ' + link + '.',
      'Sign in using this link: ' + link + '.',
      'Open ' + link + ' in your browser to sign in.',
      'Open ' + link + ' when prompted to sign in.',
      'Use this link when prompted to sign in: ' + link,
      'Your sign-in link is below.\n' + link,
      'Account verification URL: ' + link + '.',
      link + ' — your sign-in link.',
    ]) {
      const item = indexGmail({id: 'fixture-sign-in-link', internalDate: String(fixedNow.getTime()), labelIds: ['IMPORTANT'],
        snippet, payload: {headers: [{name: 'Subject', value: 'Account update'}]}}, fixedNow);
      expect(item).toMatchObject({kind: 'mail', title: 'Account security message', summary: '',
        mail: {sender: 'Gmail', important: false}});
      expect(item?.event).toBeUndefined();
      expect(item?.at).toBeUndefined();
      expect(JSON.stringify(item)).not.toContain(link);
      expect(redactMail(snippet)).toBe('[security code]');
    }
    for (const subject of ['Sign in to your work account', 'Sign-in required', 'Magic link', 'Your sign-in link']) {
      for (const snippet of [link, link + '. This link expires in 10 minutes.', 'Follow this link:\n' + link]) {
        const item = indexGmail({id: 'fixture-subject-link', internalDate: String(fixedNow.getTime()), labelIds: ['IMPORTANT'],
          snippet, payload: {headers: [{name: 'Subject', value: subject}]}}, fixedNow);
        expect(item).toMatchObject({kind: 'mail', title: 'Account security message', summary: '', mail: {important: false}});
        expect(JSON.stringify(item)).not.toContain(link);
      }
    }
  });

  const oneTimeLink = 'https://example.test/one-time/opal-coral';
  it.each([
    ['Requested update', 'Open the link below to sign in. ' + oneTimeLink],
    ['Requested update', 'To sign in, you will need to open the link shown below.\n' + oneTimeLink],
    ['Requested update', 'Open the link shown below.\n' + oneTimeLink + ' to log into Lemma.'],
    ['Your sign-in link', oneTimeLink + '. Open it in your browser to continue.'],
    ['Sign into Lemma', '(' + oneTimeLink + '). Continue on the original device.'],
    ['Sign-in required', 'Follow this link:\n' + oneTimeLink + '. This link works once.'],
    ['Magic link', 'Open the link below.\n' + oneTimeLink + '. Seminar December 8, 2026 at 16:00.'],
  ])('suppresses a sign-in URL bound to a locator or an authentication subject %s', (subject, snippet) => {
    const item = indexGmail({id: 'fixture-auth-link-locator', internalDate: String(fixedNow.getTime()),
      labelIds: ['IMPORTANT'], snippet, payload: {headers: [{name: 'Subject', value: subject}]}}, fixedNow);
    expect(item).toMatchObject({kind: 'mail', title: 'Account security message', summary: '', mail: {important: false}});
    expect(item?.event).toBeUndefined();
    expect(item?.at).toBeUndefined();
    expect(JSON.stringify(item)).not.toContain(oneTimeLink);
    if (subject === 'Requested update') expect(redactMail(snippet)).toBe('[security code]');
  });

  const clipboardLink = 'https://example.invalid/one-time/824615';
  it.each([
    ['Your account update', 'To sign in to your account, copy and paste the following link: ' + clipboardLink + '.'],
    ['Your account update', 'To authenticate, copy the following link: ' + clipboardLink + '.'],
    ['Sign-in required', 'Copy and paste the following link: ' + clipboardLink + '. Open it in the original browser.'],
  ])('suppresses a sign-in URL in a clipboard instruction under %s', (subject, snippet) => {
    const item = indexGmail({id: 'fixture-clipboard-link', internalDate: String(fixedNow.getTime()),
      labelIds: ['IMPORTANT'], snippet, payload: {headers: [{name: 'Subject', value: subject}]}}, fixedNow);
    expect(item).toMatchObject({kind: 'mail', title: 'Account security message', summary: '', mail: {important: false}});
    expect(JSON.stringify(item)).not.toContain(clipboardLink);
    if (subject === 'Your account update') expect(redactMail(snippet)).toBe('[security code]');
  });

  const recipientLink = 'https://example.invalid/auth/review-auto-link';
  it.each([
    ['This link will sign you in automatically: ' + recipientLink + '.', recipientLink],
    ['The link will log you into your account — ' + recipientLink + '.', recipientLink],
    ['The following URL will automatically sign you in to Lemma:\n' + recipientLink, recipientLink],
    ['This URL logs you in.\n“' + recipientLink + '”', recipientLink],
    ['Use this link to sign you in: ' + recipientLink + '.', recipientLink],
    ['To sign you in, open the link shown below.\n' + recipientLink, recipientLink],
    ['Click ' + recipientLink + ' to log you into Lemma.', recipientLink],
    ['Use 824615 to sign you in.', '824615'],
    ['To sign you into your account, enter the following code: 824615.', '824615'],
    ['Welcome back. To automatically log you in, copy and paste the following code: 824615.', '824615'],
    ['The code to log you into Lemma is 824615.', '824615'],
  ])('suppresses a value that signs the recipient in: %s', (snippet, value) => {
    const item = indexGmail({id: 'fixture-recipient-login', internalDate: String(fixedNow.getTime()),
      labelIds: ['IMPORTANT'], snippet, payload: {headers: [{name: 'Subject', value: 'Your account update'}]}}, fixedNow);
    expect(item).toMatchObject({kind: 'mail', title: 'Account security message', summary: '',
      mail: {sender: 'Gmail', important: false}});
    expect(item?.event).toBeUndefined();
    expect(item?.at).toBeUndefined();
    expect(JSON.stringify(item)).not.toContain(value);
    expect(redactMail(snippet)).toBe('[security code]');
  });

  it.each([
    ['We’ve sent your sign-in link', recipientLink + '. Open it in your browser to continue.'],
    ['We have emailed you a sign-in link', 'Follow this link:\n' + recipientLink + '. This link works once.'],
    ['Here’s your magic link', '“' + recipientLink + '”\nContinue in the original browser.'],
    ['Your sign-in link has been sent', '(' + recipientLink + '). Continue on the original device.'],
    ['Your sign-in link is ready', 'Open the link below.\n' + recipientLink + '. Seminar December 8, 2026 at 16:00.'],
  ])('suppresses a URL bound to the sign-in link delivery subject %s', (subject, snippet) => {
    const item = indexGmail({id: 'fixture-sign-in-delivery', internalDate: String(fixedNow.getTime()),
      labelIds: ['IMPORTANT'], snippet, payload: {headers: [{name: 'Subject', value: subject}]}}, fixedNow);
    expect(item).toMatchObject({kind: 'mail', title: 'Account security message', summary: '',
      mail: {sender: 'Gmail', important: false}});
    expect(item?.event).toBeUndefined();
    expect(item?.at).toBeUndefined();
    expect(JSON.stringify(item)).not.toContain(recipientLink);
  });

  const publicReadingLink = 'https://library.example.invalid/notes?token=public-example';
  it.each([
    'Read https://library.example.invalid/notes?week=8. Sign in to RSVP.',
    'Open https://library.example.invalid/notes. To sign in, use your school account.',
    'Use https://library.example.invalid/notes to find the reading. Sign in to RSVP.',
    'Read https://library.example.invalid/notes?token=public-example. Sign in to RSVP.',
    'Sign in to RSVP. Read https://library.example.invalid/notes#reading.',
    'Your sign-in link will appear in Settings. Read https://library.example.invalid/notes.',
    'Public link: https://library.example.invalid/notes.\nSign in to RSVP.',
    'Sign in to RSVP:\nReading https://library.example.invalid/notes.',
    'Sign in to your account; the worksheet is https://library.example.invalid/notes.',
    'Open https://library.example.invalid/notes. Sign in when prompted to RSVP.',
    'Use https://library.example.invalid/notes when prompted to find the reading. Sign in to RSVP.',
    'Open the link below. https://library.example.invalid/notes?token=public-example. Sign in to RSVP.',
    'Open the link below to sign in. Read the worksheet at https://library.example.invalid/notes.',
    'You will receive a link to sign in. https://library.example.invalid/notes.',
    'Copy and paste https://library.example.invalid/notes?token=public-example to read the syllabus. Sign in separately to RSVP.',
    'Paste the following link: https://library.example.invalid/notes. Sign in separately to RSVP.',
    'Once the portal signs you in, open ' + publicReadingLink + ' to read the syllabus.',
    'To see how the library signs you in, open ' + publicReadingLink + '.',
    'To learn how to sign you in, open ' + publicReadingLink + '.',
    'Our dashboard explains how to sign you in, copy ' + publicReadingLink + ' to read the worksheet.',
    'Even if the platform will sign you in, copy ' + publicReadingLink + ' to open the course notes.',
    'This link will log you in to read the syllabus: ' + publicReadingLink + '.',
    'This link will sign you in automatically. Read the worksheet at ' + publicReadingLink + '.',
    'This link will not log you in automatically: ' + publicReadingLink + '.',
    'After the portal logs you in, copy MATH621 to find the reading.',
    'This link will sign you in automatically.',
    'To log you in, enter your username.',
  ])('preserves public reading links and ordinary instructions beside sign-in reminders: %s', prefix => {
    const snippet = prefix + ' Seminar December 8, 2026 at 16:00.';
    const item = indexGmail({id: 'fixture-public-link', internalDate: String(fixedNow.getTime()), labelIds: ['IMPORTANT'],
      snippet, payload: {headers: [{name: 'Subject', value: 'Calendar reminder'}]}}, fixedNow);
    expect(item).toMatchObject({kind: 'seminar', summary: snippet.replace(/\s+/g, ' '), mail: {important: true},
      event: {date: '2026-12-08', time: '16:00'}});
    expect(redactMail(snippet)).toBe(item?.summary);
  });

  it.each([
    ['Your sign-in link', 'Read https://library.example.invalid/notes?token=public-example.'],
    ['Sign into Lemma', 'Reference: https://library.example.invalid/notes.'],
    ['Sign-in required', 'Open https://library.example.invalid/notes to read the syllabus.'],
    ['Sign in to RSVP', 'https://library.example.invalid/notes?token=public-example.'],
    ['We’ve sent your sign-in link', 'Reference: ' + publicReadingLink + '.'],
    ['Your sign-in link is ready', 'Open ' + publicReadingLink + ' to read the syllabus.'],
    ['We’ve sent your sign-in link documentation', publicReadingLink + '.'],
    ['How to request your sign-in link', publicReadingLink + '.'],
    ['Your sign-in link is ready in Settings', publicReadingLink + '.'],
    ['We will send your sign-in link', publicReadingLink + '.'],
    ['We’ve sent your sign-in link', 'The app will ask you to sign in.'],
  ])('preserves public links and value-free notices under the subject %s', (subject, prefix) => {
    const snippet = prefix + ' Seminar December 8, 2026 at 16:00.';
    const item = indexGmail({id: 'fixture-public-subject-link', internalDate: String(fixedNow.getTime()),
      labelIds: ['IMPORTANT'], snippet, payload: {headers: [{name: 'Subject', value: subject}]}}, fixedNow);
    expect(item).toMatchObject({kind: 'seminar', title: subject, summary: snippet, mail: {important: true},
      event: {date: '2026-12-08', time: '16:00'}});
    expect(redactMail(snippet)).toBe(snippet);
  });

  it.each([
    ['The seminar is at 18 Orchard Gardens on December 8, 2026 at 4 pm.', '18 Orchard Gardens'],
    ['The seminar is at 18 orchard gardens on 2026-12-08 at 16:00.', '18 orchard gardens'],
    ['Seminar at 24A–26B Sample Esplanade — December 8, 2026 at 16:00.', '24A–26B Sample Esplanade'],
    ['Meet at 13 Broadway. Seminar December 8, 2026 at 4 pm.', '13 Broadway'],
    ['Meet at No. 24 Orchard Gardens.\nSeminar December 8, 2026 at 4 pm.', '24 Orchard Gardens'],
  ])('removes an at-only street address while retaining its event: %s', (snippet, address) => {
    const item = indexGmail({id: 'fixture-at-street', internalDate: String(fixedNow.getTime()), labelIds: ['IMPORTANT'],
      snippet, payload: {headers: [{name: 'Subject', value: 'Topology seminar'}]}}, fixedNow);
    expect(item).toMatchObject({kind: 'seminar', event: {date: '2026-12-08', time: '16:00'}, mail: {important: true}});
    expect(JSON.stringify(item)).not.toContain(address);
    expect(item?.summary).toContain('at [address]');
    expect(item?.summary).toMatch(/(?:December 8, 2026 at 4 pm|2026-12-08 at 16:00|December 8, 2026 at 16:00)/);
    expect(redactMail(snippet)).toBe(item?.summary);
  });

  it.each([
    'We meet at 4 pm.', 'Meet at 10 a.m.', 'Meet at 10 tonight.', 'Meet at 10 in the morning.',
    'Meet at 10 on Tuesday.', 'Lunch begins at 10 sharp.', 'The application opens at 10 local time.',
    'The seminar begins at 10 o’clock.', 'We stop at 10 participants.', 'We cap registration at 10 confirmed attendees.',
    'The sensor runs at 18 degrees Celsius.', 'The fee remains at 10 dollars.', 'The level stays at 10 percent.',
    'Meet at 10 online sessions.',
  ])('retains at-only clock, quantity and online-venue phrases: %s', prefix => {
    const snippet = prefix + ' Seminar December 8, 2026 at 16:00.';
    const item = indexGmail({id: 'fixture-at-control', internalDate: String(fixedNow.getTime()), labelIds: ['IMPORTANT'],
      snippet, payload: {headers: [{name: 'Subject', value: 'Calendar reminder'}]}}, fixedNow);
    expect(item).toMatchObject({kind: 'seminar', summary: snippet, mail: {important: true},
      event: {date: '2026-12-08', time: '16:00'}});
    expect(redactMail(snippet)).toBe(snippet);
  });

  it.each([
    'log in', 'log into your account', 'sign into your account', 'log in to your account', 'sign in to your account',
    'finish logging into your account', 'complete signing in to your account',
    'log into your work account', 'sign in to the Google account', 'log into the dashboard',
    'confirm your sign-in', 'verify the login request', 'validate this sign-in attempt',
    'confirm your account login', 'finish verifying a recent sign-in', 'confirm your sign‑in',
    'approve your sign-in request', 'authorize this account login',
  ])('suppresses the complete authentication purpose in every instruction position: %s', purpose => {
    const snippetCases = [
      'Use 654321 to ' + purpose + '.',
      'To ' + purpose + ', please enter 654321.',
      'Your code to ' + purpose + ' is 654321.',
      'Please ' + purpose + ' with 654321.',
    ];
    const message = {id: 'fixture-login-purpose', internalDate: String(fixedNow.getTime()), labelIds: ['INBOX', 'IMPORTANT']};
    for (const snippet of snippetCases) {
      const item = indexGmail({...message, snippet, payload: {headers: [{name: 'Subject', value: 'Your message'}]}}, fixedNow);
      expect(item).toMatchObject({kind: 'mail', title: 'Account security message', summary: '', mail: {important: false}});
      expect(JSON.stringify(item)).not.toContain('654321');
      expect(redactMail(snippet)).toBe('[security code]');
    }
    expect(indexGmail({...message, snippet: 'Enter A7B.2C9. It expires in ten minutes.',
      payload: {headers: [{name: 'Subject', value: purpose + ' required'}]}}, fixedNow))
      .toMatchObject({kind: 'mail', title: 'Account security message', summary: '', mail: {important: false}});
  });

  it.each(['access code', 'temporary access code', 'account access code', 'recovery code', 'sign-in access code', 'account verification code'])(
    'suppresses a value-bearing credential label in either order: %s', label => {
      for (const snippet of [
        'Your ' + label + ' is 617294 and expires in five minutes. You need it to sign in.',
        '617294 is your ' + label + '.',
        'This message contains the ' + label + ': 617294. The value expires shortly.',
      ]) {
        const item = indexGmail({id: 'fixture-access-code', internalDate: String(fixedNow.getTime()), labelIds: ['IMPORTANT'],
          snippet, payload: {headers: [{name: 'Subject', value: 'Fixture update'}]}}, fixedNow);
        expect(item).toMatchObject({kind: 'mail', title: 'Account security message', summary: '', mail: {important: false}});
        expect(JSON.stringify(item)).not.toContain('617294');
        expect(redactMail(snippet)).toBe('[security code]');
      }
    });

  it.each([
    '2-step verification number', 'two-step verification number', 'two-step confirmation number',
    'two step verification code', 'two‑factor authentication number', '2 factor authentication number',
    'multi-factor verification number', 'multifactor authentication number', '2FA number', 'MFA verification number',
    'verification number', 'authorization code', 'authorisation code', 'authorisation number',
    'authentication number', 'authenticator number', 'security number', 'sign-in access number', 'account verification number',
  ])('suppresses value-bearing authentication labels in both orders: %s', label => {
    for (const [snippet, credential] of [
      ['Your ' + label + ' is: 481726.', '481726'],
      ['The temporary ' + label + ' is “A7B.2C9”.', 'A7B.2C9'],
      ['481 726 is your ' + label + '.', '481 726'],
    ]) {
      const item = indexGmail({id: 'fixture-security-label', internalDate: String(fixedNow.getTime()), labelIds: ['IMPORTANT'],
        snippet, payload: {headers: [{name: 'Subject', value: 'Account update'}]}}, fixedNow);
      expect(item).toMatchObject({kind: 'mail', title: 'Account security message', summary: '', mail: {important: false}});
      expect(JSON.stringify(item)).not.toContain(credential);
      expect(redactMail(snippet)).toBe('[security code]');
    }
  });

  it.each(['Your 2-step verification number', 'Authorization code', 'Your account verification number is:'])(
    'binds a bare credential snippet to its authentication subject: %s', subject => {
      const message = {id: 'fixture-security-subject', internalDate: String(fixedNow.getTime()), labelIds: ['IMPORTANT'],
        payload: {headers: [{name: 'Subject', value: subject}]}};
      for (const credential of ['481726', 'A7B.2C9', '481 726']) {
        const item = indexGmail({...message, snippet: credential + '. It expires in 10 minutes.'}, fixedNow);
        expect(item).toMatchObject({kind: 'mail', title: 'Account security message', summary: '', mail: {important: false}});
        expect(JSON.stringify(item)).not.toContain(credential);
      }
      expect(indexGmail({...message, snippet: 'It expires in 10 minutes.'}, fixedNow))
        .toMatchObject({summary: 'It expires in 10 minutes.', mail: {important: true}});
    });

  it.each([
    ['Sign in to Lemma', '731204', '731204'],
    ['Sign-in required', '731 204', '731 204'],
    ['Verify your account', 'opal-coral', 'opal-coral'],
    ['Sign into Lemma', 'xkpfzr', 'xkpfzr'],
    ['Sign in to Lemma', 'xkp fzr', 'xkp fzr'],
    ['Log in to your work account', 'qz mn pv', 'qz mn pv'],
    ['Sign-in required', '“A7B.2C9”', 'A7B.2C9'],
    ['Sign in to Lemma', '731204. Enter it in the app to continue.', '731204'],
    ['Sign in to Lemma', '731204. Use this code to continue.', '731204'],
    ['Sign into Lemma', 'opal-coral. This code expires in five minutes.', 'opal-coral'],
  ])('binds a complete or directly referenced value under the sign-in subject %s', (subject, snippet, credential) => {
    const item = indexGmail({id: 'fixture-purpose-subject-value', internalDate: String(fixedNow.getTime()),
      labelIds: ['IMPORTANT'], snippet, payload: {headers: [{name: 'Subject', value: subject}]}}, fixedNow);
    expect(item).toMatchObject({kind: 'mail', title: 'Account security message', summary: '',
      mail: {sender: 'Gmail', important: false}});
    expect(item?.event).toBeUndefined();
    expect(item?.at).toBeUndefined();
    expect(JSON.stringify(item)).not.toContain(credential);
  });

  const signInAttempt = 'A new device tried to sign in.';
  it.each([
    ['Security alert', signInAttempt + ' If this was you, enter 731204 to approve the request.', '731204'],
    ['Security alert', 'A new device tried to sign in, if this was you, enter 731204 to approve the request.', '731204'],
    ['Security alert', 'An unrecognized browser attempted to log into your account:\n'
      + 'If it was you, copy and paste xkp fzr to authorize this request.', 'xkp fzr'],
    ['Security alert', signInAttempt + ' To approve the request, enter the following code: opal-coral.'
      + ' Seminar December 8, 2026 at 16:00.', 'opal-coral'],
    ['Security alert', 'We detected a new sign-in attempt. The code to approve the request is below.\n731204', '731204'],
    ['Security alert', signInAttempt + ' Use 731204 in the app to confirm the attempt.', '731204'],
    ['A new device tried to sign in', 'If this was you, enter 731204 to approve the request.', '731204'],
    ['New sign-in attempt', 'To approve the request, enter xkp fzr.', 'xkp fzr'],
  ])('binds an approval value to a specific authentication request under %s', (subject, snippet, credential) => {
    const item = indexGmail({id: 'fixture-authentication-request-value', internalDate: String(fixedNow.getTime()),
      labelIds: ['IMPORTANT'], snippet, payload: {headers: [{name: 'Subject', value: subject}]}}, fixedNow);
    expect(item).toMatchObject({kind: 'mail', title: 'Account security message', summary: '',
      mail: {sender: 'Gmail', important: false}});
    expect(item?.event).toBeUndefined();
    expect(item?.at).toBeUndefined();
    expect(JSON.stringify(item)).not.toContain(credential);
    if (subject === 'Security alert') expect(redactMail(snippet)).toBe('[security code]');
  });

  it.each([
    ['Sign in to Lemma', 'Verified.', 'Verified.'],
    ['Sign in to Lemma', 'No action needed.', 'No action needed.'],
    ['Sign in to Lemma', 'Monday morning.', 'Monday morning.'],
    ['Sign in to Lemma', 'December 08', 'December 08'],
    ['Sign in to Lemma', '2026-12-08 at 16:00.', '2026-12-08 at 16:00.'],
    ['Sign in to Lemma', 'Course MATH621', 'Course MATH621'],
    ['Sign in to Lemma', 'Room 205', '[address]'],
    ['Sign in to Lemma', 'Trusted device.', 'Trusted device.'],
    ['Sign in to Lemma', '“Google”', '“Google”'],
    ['Sign in to Lemma', 'MATH621. Use this course code to continue.', 'MATH621. Use this course code to continue.'],
    ['Sign in to RSVP', '731204', '731204'],
  ])('preserves ordinary previews under the subject %s', (subject, snippet, summary) => {
    const item = indexGmail({id: 'fixture-purpose-subject-reference', internalDate: String(fixedNow.getTime()),
      labelIds: ['IMPORTANT'], snippet, payload: {headers: [{name: 'Subject', value: subject}]}}, fixedNow);
    expect(item).toMatchObject({title: subject, summary, mail: {important: true}});
    expect(redactMail(snippet)).toBe(summary);
  });

  it.each([
    ['Security alert', 'If this was you, enter 731204 to approve the request.'],
    ['Security alert', 'Sign in to RSVP. If this was you, enter 731204 to approve the request.'],
    ['Security alert', signInAttempt + ' The library received a hold request. Use 731204 to approve the request.'],
    ['Security alert', 'A new device tried to sign in, and the library received a hold request. Use 731204 to approve the request.'],
    ['Security alert', signInAttempt + ' Enter 731204 to approve the request for the library hold.'],
    ['Security alert', signInAttempt + ' To approve the request, enter 731204, your library hold reference.'],
    ['Security alert', signInAttempt + ' To approve the request, enter 731204 (the course enrollment number).'],
    ['Security alert', signInAttempt + ' To approve the request, enter 731204. This is the library hold reference.'],
    ['Security alert', signInAttempt + ' The code to approve the request appears in the app.'],
    ['Security alert', signInAttempt + ' If this was you, use access card to approve the request.'],
    ['Security alert', signInAttempt + ' If this was you, use trusted device to approve the request.'],
    ['New sign-in request guide', 'If this was you, enter 731204 to approve the request.'],
  ])('preserves ordinary approvals and authentication method references under %s', (subject, prefix) => {
    const snippet = prefix + ' Seminar December 8, 2026 at 16:00.';
    const item = indexGmail({id: 'fixture-authentication-request-reference', internalDate: String(fixedNow.getTime()),
      labelIds: ['IMPORTANT'], snippet, payload: {headers: [{name: 'Subject', value: subject}]}}, fixedNow);
    expect(item).toMatchObject({kind: 'seminar', title: subject, summary: snippet,
      event: {date: '2026-12-08', time: '16:00'}, mail: {important: true}});
    expect(redactMail(snippet)).toBe(snippet);
  });

  it.each([
    'Your 2-step verification number is available in Settings.',
    'Your authorization code is visible once you sign in.',
    'Authorization numbers are available in your account.',
    'Your verification number expires after use.',
    'The library catalogue number is 481726. Sign in to find the book.',
    'The workshop reservation confirmation number is 481726.',
    'Meeting location: 10 breakout rooms, Zoom.',
    'Meeting location: ID 481726 in Google Meet.',
    'Workshop venue: online session 10.',
    'Venue: 10 participants, virtual.',
    'Venue: 10 example handouts, December 8, 2026 at 16:00.',
    'Seminar location: 2026-12-08 at 16:00.',
    'Your 2-step verification number: 2026-12-08 at 16:00.',
    'Your verification number: DECEMBER 8, 2026 at 16:00.',
    'The venue for the seminar is Zoom.',
    'The location of the meeting is ID 481726 in Google Meet.',
    'The venue for the workshop is 10 breakout rooms, Zoom.',
    'The location of the seminar handout is 12 Project Examples.',
    'The venue for the workshop has changed. There are 12 sample handouts.',
  ])('retains ordinary references and dates beside new authentication and venue labels: %s', prefix => {
    const snippet = prefix + ' Seminar December 8, 2026 at 16:00.';
    const item = indexGmail({id: 'fixture-label-control', internalDate: String(fixedNow.getTime()), labelIds: ['IMPORTANT'],
      snippet, payload: {headers: [{name: 'Subject', value: 'Calendar reminder'}]}}, fixedNow);
    expect(item).toMatchObject({kind: 'seminar', summary: snippet,
      event: {date: '2026-12-08', time: '16:00'}, mail: {important: true}});
    expect(redactMail(snippet)).toBe(snippet);
  });

  it.each([
    'sign-in verification token', 'login confirmation token', 'account verification token', '2-step verification token',
    'authentication token', 'authenticator token', 'authorisation token', 'access token', 'refresh token',
    'bearer token', 'password reset token', 'session token', 'OAuth 2.0 token',
  ])('suppresses named authentication tokens in either order and across fields: %s', label => {
    for (const [snippet, credential, subject] of [
      ['The temporary ' + label + ' is: “ABCD.EFG9”.', 'ABCD.EFG9', 'Workspace notice'],
      ['482 639 is your ' + label + '.', '482 639', 'Workspace notice'],
      ['482639. It expires in 10 minutes.', '482639', 'Your ' + label],
    ]) {
      const item = indexGmail({id: 'fixture-token', internalDate: String(fixedNow.getTime()), labelIds: ['IMPORTANT'],
        snippet, payload: {headers: [{name: 'Subject', value: subject}]}}, fixedNow);
      expect(item).toMatchObject({title: 'Account security message', summary: '', kind: 'mail', mail: {important: false}});
      expect(JSON.stringify(item)).not.toContain(credential);
      if (subject === 'Workspace notice') expect(redactMail(snippet)).toBe('[security code]');
    }
  });

  it.each([
    ['refresh token', 'abcd-efgh-ijkl-mnop'], ['access token', 'abcdefghjkmnpqrstvwxy'],
    ['session token', 'qrst-UVWX-yzab-CDER'], ['authentication token', 'aQWrtUiPQlmNIxzt'],
  ])('suppresses an explicitly labelled opaque %s without requiring digits', (label, credential) => {
    for (const [snippet, subject] of [
      ['Your ' + label + ' is ' + credential + '.', 'Workspace notice'],
      [credential + ' is your ' + label + '.', 'Workspace notice'],
      [credential + '. It expires in 10 minutes.', 'Your ' + label],
    ]) {
      const item = indexGmail({id: 'fixture-opaque-token', internalDate: String(fixedNow.getTime()), labelIds: ['IMPORTANT'],
        snippet, payload: {headers: [{name: 'Subject', value: subject}]}}, fixedNow);
      expect(item).toMatchObject({title: 'Account security message', summary: '', kind: 'mail', mail: {important: false}});
      expect(JSON.stringify(item)).not.toContain(credential);
    }
  });

  it.each(['6-digit code', 'six-digit code', '6 digit code', '６‑digit code', 'six-character token', 'eight character token', 'ten-letter code'])(
    'shares a counted credential descriptor across authentication instructions: %s', descriptor => {
      for (const snippet of [
        'Use this ' + descriptor + ' to log in: 482639.',
        '482639 is your ' + descriptor + ' to log in.',
        'To log in, enter your ' + descriptor + ': 482639.',
        'Use the following ' + descriptor + ' 482639 in the app to sign in.',
        'Confirm your sign-in with the following ' + descriptor + ': 482639.',
      ]) {
        const item = indexGmail({id: 'fixture-counted-code', internalDate: String(fixedNow.getTime()), labelIds: ['IMPORTANT'],
          snippet, payload: {headers: [{name: 'Subject', value: 'Workspace notice'}]}}, fixedNow);
        expect(item).toMatchObject({title: 'Account security message', summary: '', kind: 'mail', mail: {important: false}});
        expect(JSON.stringify(item)).not.toContain('482639');
        expect(redactMail(snippet)).toBe('[security code]');
      }
    });

  it.each([
    'Your access token is available in Settings.',
    'Your 2-step verification token will appear in your profile.',
    'Refresh tokens are regenerated automatically.',
    'Your authentication token is cryptographically verified.',
    'Your verification token is case-insensitive.',
    'OAuth 2.0 tokens are available after approval.',
    'Your six-digit course code is 481726.',
    'Your six-digit catalogue identifier is 481726.',
    'Use your six-digit reservation number to check your ticket.',
    'Your booking confirmation number is 481726.',
    'Your RSVP registration token is 481726.',
    '481726 is your course completion token.',
    'Your token is 481726. Confirm your attendance.',
    'Your six-digit token is 481726. Sign in separately to see the readings.',
    'The access token: December 8, 2026 at 16:00.',
  ])('keeps value-free and academic token references separate from sign-in challenges: %s', prefix => {
    const snippet = prefix + ' Seminar December 8, 2026 at 16:00.';
    const item = indexGmail({id: 'fixture-token-control', internalDate: String(fixedNow.getTime()), labelIds: ['IMPORTANT'],
      snippet, payload: {headers: [{name: 'Subject', value: 'Calendar reminder'}]}}, fixedNow);
    expect(item).toMatchObject({summary: snippet, kind: 'seminar',
      event: {date: '2026-12-08', time: '16:00'}, mail: {important: true}});
    expect(redactMail(snippet)).toBe(snippet);
  });

  it.each([
    ['Join us at 18 Orchard Gardens, Sampleton.', '18 Orchard Gardens|Sampleton'],
    ['Join us at 18 orchard gardens, sampleton.', '18 orchard gardens|sampleton'],
    ['Seminar venue: 10 Test Parade.', '10 Test Parade'],
    ['Meeting location: 10 Example Parade. Bring a notebook.', '10 Example Parade'],
    ['Seminar venue: 16 Orchard Promenade\n', '16 Orchard Promenade'],
    ['Workshop location = No. 8 Lower Harbor Parade;', '8 Lower Harbor Parade'],
    ['Venue: 10 test parade.', '10 test parade'],
    ['Venue: 13 Broadway.', '13 Broadway'],
    ['Event venue: 18 Rue de la Mer.', '18 Rue de la Mer'],
    ['Meeting location: 26 Queen Anne Promenade?', '26 Queen Anne Promenade'],
  ])('redacts civic location cues and keeps a following calendar sentence: %s', (prefix, privateParts) => {
    const snippet = prefix + ' Seminar on 2026-12-08 at 16:00.';
    const item = indexGmail({id: 'fixture-civic-location', internalDate: String(fixedNow.getTime()),
      snippet, payload: {headers: [{name: 'Subject', value: 'Workspace notice'}]}}, fixedNow);
    expect(item).toMatchObject({kind: 'seminar', event: {date: '2026-12-08', time: '16:00'}});
    expect(item?.summary).toMatch(/\[address\].*Seminar on 2026-12-08 at 16:00/);
    for (const part of privateParts.split('|')) expect(JSON.stringify(item)).not.toContain(part);
    if (prefix.includes('Bring a notebook.')) expect(item?.summary).toContain('Bring a notebook.');
    expect(redactMail(snippet)).toBe(item?.summary);
  });

  it.each([
    'Seminar venue: 7 Willow Esplanade on 2026-12-08 at 16:00.',
    'Seminar location is 24B Market Quadrant, December 8, 2026 at 16:00.',
    'Seminar venue: #14 Orchard Quadrant — December 8, 2026 at 16:00.',
  ])('stops a civic venue at the adjacent event date: %s', snippet => {
    const item = indexGmail({id: 'fixture-venue-date', internalDate: String(fixedNow.getTime()),
      snippet, payload: {headers: [{name: 'Subject', value: 'Workspace notice'}]}}, fixedNow);
    expect(item).toMatchObject({kind: 'seminar', event: {date: '2026-12-08', time: '16:00'}});
    expect(item?.summary).toContain('[address]');
    expect(item?.summary).toContain('2026');
    expect(JSON.stringify(item)).not.toMatch(/Willow Esplanade|Market Quadrant|Orchard Quadrant/);
  });

  it.each([
    ['Application deadline 2026-12-09 at 17:00. Sign in to submit.', 'deadline', '2026-12-09', '17:00'],
    ['Seminar December 8, 2026 at 4 pm. Sign in to RSVP.', 'seminar', '2026-12-08', '16:00'],
    ['Application deadline 2026-12-09 at 17:00. Use MATH621 to find your course. Sign in to submit.', 'deadline', '2026-12-09', '17:00'],
    ['Course code: MATH621. Seminar December 8, 2026 at 4 pm. Sign in to RSVP.', 'seminar', '2026-12-08', '16:00'],
    ['Sent to participants. The deadline is December 9, 2026 at 17:00.', 'deadline', '2026-12-09', '17:00'],
    ['MATH621 is your course code. Seminar December 8, 2026 at 4 pm.', 'seminar', '2026-12-08', '16:00'],
    ['Enter 123456 into the library catalogue to find the paper. Seminar December 8, 2026 at 4 pm.', 'seminar', '2026-12-08', '16:00'],
    ['Your temporary course code is MATH621. Seminar December 8, 2026 at 4 pm.', 'seminar', '2026-12-08', '16:00'],
    ['Your code for the seminar is MATH621. Seminar December 8, 2026 at 4 pm.', 'seminar', '2026-12-08', '16:00'],
    ['Use MATH621 to finish registering for the seminar. Seminar December 8, 2026 at 4 pm. Sign in to RSVP.', 'seminar', '2026-12-08', '16:00'],
    ['Finish signing in to RSVP. Seminar December 8, 2026 at 4 pm.', 'seminar', '2026-12-08', '16:00'],
    ['Take Route 24 to campus. Seminar December 8, 2026 at 4 pm.', 'seminar', '2026-12-08', '16:00'],
    ['Take Route 24 to the seminar on December 8, 2026 at 4 pm.', 'seminar', '2026-12-08', '16:00'],
    ['Use MATH621 to find your course. Seminar December 8, 2026 at 4 pm. Log into your account to RSVP.', 'seminar', '2026-12-08', '16:00'],
    ['The classroom access code will appear after you sign in. Seminar December 8, 2026 at 4 pm.', 'seminar', '2026-12-08', '16:00'],
    ['Access codes are available from the course office. Seminar December 8, 2026 at 4 pm.', 'seminar', '2026-12-08', '16:00'],
    ['Use MATH621 to confirm your seminar registration. Seminar December 8, 2026 at 4 pm.', 'seminar', '2026-12-08', '16:00'],
    ['Your train is headed to B-17, then continues toward campus. Seminar December 8, 2026 at 4 pm.', 'seminar', '2026-12-08', '16:00'],
    ['The tutorial meets at B-17, then participants move to the library. Seminar December 8, 2026 at 4 pm.', 'seminar', '2026-12-08', '16:00'],
    ['The course code is MATH621. Sign in to RSVP. Seminar December 8, 2026 at 4 pm.', 'seminar', '2026-12-08', '16:00'],
    ['Use MATH621 in the library app to find your course. Sign in to RSVP. Seminar December 8, 2026 at 4 pm.', 'seminar', '2026-12-08', '16:00'],
    ['Enter 482731 into the library catalogue to find the reading. Sign in on your phone to RSVP. Seminar December 8, 2026 at 4 pm.', 'seminar', '2026-12-08', '16:00'],
    ['Meeting location: the online classroom. Seminar December 8, 2026 at 4 pm.', 'seminar', '2026-12-08', '16:00'],
    ['Read 10 example handouts, December 8, 2026. Seminar December 8, 2026 at 4 pm.', 'seminar', '2026-12-08', '16:00'],
  ])('preserves dated reminders with ordinary sign-in instructions: %s', (snippet, kind, date, time) => {
    const item = indexGmail({id: 'fixture-reminder', internalDate: String(fixedNow.getTime()),
      labelIds: ['INBOX', 'IMPORTANT'], snippet,
      payload: {headers: [{name: 'Subject', value: 'Calendar reminder'}]}}, fixedNow);
    expect(item).toMatchObject({kind, event: {date, time}, summary: snippet, mail: {important: true}});
  });

  it('recognizes a code instruction under its sign-in subject without misreading a Code4Math seminar', () => {
    const message = {id: 'fixture-header', internalDate: String(fixedNow.getTime()), labelIds: ['IMPORTANT']};
    expect(indexGmail({...message, snippet: 'Enter A7B.2C9. It expires in ten minutes.',
      payload: {headers: [{name: 'Subject', value: 'Sign-in required'}]}}, fixedNow))
      .toMatchObject({kind: 'mail', title: 'Account security message', summary: '', mail: {important: false}});
    expect(indexGmail({...message, snippet: 'December 8, 2026 at 16:00.',
      payload: {headers: [{name: 'Subject', value: 'Code4Math seminar'}]}}, fixedNow))
      .toMatchObject({kind: 'seminar', title: 'Code4Math seminar', event: {date: '2026-12-08', time: '16:00'}, mail: {important: true}});
  });

  it.each([
    'Applications are due December 9, 2026 at 5 p.m.',
    'Please submit your essay by 2026-12-09 at 17:00.',
  ])('extracts an ordinary deadline without a deadline label: %s', snippet => {
    expect(indexGmail({id: 'fixture-due', internalDate: String(fixedNow.getTime()), snippet,
      payload: {headers: [{name: 'Subject', value: 'Application reminder'}]}}, fixedNow))
      .toMatchObject({kind: 'deadline', summary: snippet, event: {date: '2026-12-09', time: '17:00'}});
  });

  it('does not turn causal due-to wording into a deadline', () => {
    expect(calendarFinding('Application reminder', 'The office is closed due to maintenance on December 9, 2026.', fixedNow))
      .toEqual({kind: 'mail'});
  });

  it('keeps a relative deadline addable while asking the owner to confirm its date', () => {
    const item = indexGmail({id: 'fixture-relative-due', internalDate: String(fixedNow.getTime()),
      snippet: 'Your assignment is due tomorrow at noon.', payload: {headers: [{name: 'Subject', value: 'Course update'}]}}, fixedNow);
    expect(item?.kind).toBe('deadline');
    expect(item?.event).toBeUndefined();
    expect(item?.at).toBeUndefined();
    expect(calendarFinding('Due diligence seminar', 'December 8, 2026 at 4 pm.', fixedNow))
      .toMatchObject({kind: 'seminar', event: {date: '2026-12-08', time: '16:00'}});
  });

  const markedCalendarNotices = [
    {id: 'fixture-invited-seminar', subject: 'Department seminar', kind: 'seminar',
      snippet: 'Join us on 8 December 2026 at 16:00.'},
    {id: 'fixture-last-day', subject: 'Submission deadline', kind: 'deadline',
      snippet: 'The last day to apply is 8 December 2026 at 16:00.'},
  ];

  it('imports dated invitations and closing notices through the Gmail read', async () => {
    const client = fetchMock(url => {
      const id = url.pathname.split('/').at(-1);
      if (id === 'messages') return Response.json({messages: markedCalendarNotices.map(message => ({id: message.id}))});
      const message = markedCalendarNotices.find(notice => notice.id === id);
      if (!message) throw new Error('Unexpected Gmail fixture request: ' + url.pathname);
      return Response.json({id, internalDate: String(fixedNow.getTime()), labelIds: ['IMPORTANT'], snippet: message.snippet,
        payload: {headers: [{name: 'Subject', value: message.subject}]}});
    });
    const {items} = await gmail(client, 'recorded-access', fixedNow);
    expect(items.map(({key, kind, summary, event}) => ({key, kind, summary, event})))
      .toEqual(markedCalendarNotices.map(({id, kind, snippet}) => ({key: id, kind, summary: snippet,
        event: {date: '2026-12-08', time: '16:00'}})));
  });

  it.each([
    ...markedCalendarNotices.map(({subject, snippet, kind}) => [subject, snippet, kind]),
    ['Department seminar', 'Dear colleagues,\nJoin us on 8 December 2026 at 16:00.', 'seminar'],
    ['Department seminar', 'We look forward to seeing you on 8 December 2026 at 16:00.', 'seminar'],
    ['Department seminar', 'Registration opens on 7 December 2026 at 08:00. Join us on 8 December 2026 at 16:00.', 'seminar'],
    ['Submission deadline', 'The final day to submit your signed application is 8 December 2026 at 16:00.', 'deadline'],
    ['Submission deadline', 'Applications close on 8 December 2026 at 16:00 and registration starts on 9 December 2026.', 'deadline'],
  ])('associates invitation and closing dates under a calendar subject: %s', (subject, snippet, kind) => {
    expect(calendarFinding(subject, snippet, fixedNow)).toEqual({kind, event: {date: '2026-12-08', time: '16:00'}});
  });

  it.each([
    ['Department seminar', 'The invitation was posted: Join us on 8 December 2026 at 16:00.', 'seminar'],
    ['Department seminar', 'Join us on 8 December 2026 at 16:00 when registration begins.', 'seminar'],
    ['Department seminar', 'Registration closes on 8 December 2026 at 16:00.', 'seminar'],
    ['Submission deadline', 'Applications open on 8 December 2026 at 16:00.', 'deadline'],
    ['Submission deadline', 'The last day to apply will be published on 8 December 2026 at 16:00.', 'deadline'],
    ['Notice', 'Join us on 8 December 2026 at 16:00.', 'mail'],
  ])('leaves unrelated calendar dates unassigned: %s', (subject, snippet, kind) => {
    expect(calendarFinding(subject, snippet, fixedNow)).toEqual({kind});
  });

  it('preserves calendar precision and uncertainty in invitations and closing notices', () => {
    expect(calendarFinding('Submission deadline', 'The last day to apply is 8 December 2026.', fixedNow))
      .toEqual({kind: 'deadline', event: {date: '2026-12-08', time: null}});
    expect(calendarFinding('Department seminar 2026-12-08', 'Join us on 8 December 2026 at 16:00.', fixedNow))
      .toEqual({kind: 'seminar', event: {date: '2026-12-08', time: '16:00'}});
    expect(calendarFinding('Submission deadline 2026-12-08 at 16:00', 'The last day to apply is 8 December 2026 at 16:00 UTC.', fixedNow))
      .toEqual({kind: 'deadline', at: '2026-12-08T16:00:00.000Z'});
    expect(calendarFinding('Department seminar', 'Join us on 8 December 2026 at 16:00 EST.', fixedNow))
      .toEqual({kind: 'seminar', event: {date: '2026-12-08', time: null}});
    expect(calendarFinding('Department seminar', 'Join us on 8 December 2026 at 16:00 or 9 December 2026 at 16:00.', fixedNow))
      .toEqual({kind: 'seminar'});
    expect(calendarFinding('Submission deadline 2026-12-08 at 17:00', 'The last day to apply is 8 December 2026 at 16:00.', fixedNow))
      .toEqual({kind: 'deadline'});
  });

  it.each(['2026-12-08', 'December 8, 2026', '8 Dec 2026'])(
    'preserves exact times after comma-separated dates: %s', date => {
      for (const join of [', at ', ',at ', ', ', ' , at ']) {
        const snippet = 'Seminar on ' + date + join + '16:00.';
        const expected = {kind: 'seminar', event: {date: '2026-12-08', time: '16:00'}};
        expect(calendarFinding('Notice', snippet, fixedNow)).toEqual(expected);
        expect(calendarFinding(snippet, '', fixedNow)).toEqual(expected);
        expect(calendarFinding('Deadline', 'Submit by ' + date + join + '16:00.', fixedNow))
          .toEqual({...expected, kind: 'deadline'});
        const item = indexGmail({id: 'fixture-comma-time', internalDate: String(fixedNow.getTime()), labelIds: ['IMPORTANT'],
          snippet, payload: {headers: [{name: 'Subject', value: 'Notice'}]}}, fixedNow);
        expect(item).toMatchObject({...expected, summary: snippet, mail: {important: true}});
        expect(redactMail(snippet)).toBe(snippet);
      }
    });

  it('keeps comma times precise with offsets and compatible evidence but retains ambiguity', () => {
    expect(calendarFinding('Seminar', '2026-12-08, at 16:00+05:30.', fixedNow))
      .toEqual({kind: 'seminar', at: '2026-12-08T10:30:00.000Z'});
    expect(calendarFinding('Seminar', 'December 8, 2026, at 4 pm GMT+05:30.', fixedNow))
      .toEqual({kind: 'seminar', at: '2026-12-08T10:30:00.000Z'});
    expect(calendarFinding('Seminar on 2026-12-08', '2026-12-08, at 16:00.', fixedNow))
      .toEqual({kind: 'seminar', event: {date: '2026-12-08', time: '16:00'}});
    for (const snippet of ['Seminar on 2026-12-08, at 16:00 EST.', 'Seminar on 2026-12-08, at the library.']) {
      expect(calendarFinding('Notice', snippet, fixedNow))
        .toEqual({kind: 'seminar', event: {date: '2026-12-08', time: null}});
    }
    expect(calendarFinding('Notice', 'Seminar on 2026-12-08, at 16:00. Seminar on 2026-12-08, at 17:00.', fixedNow))
      .toEqual({kind: 'seminar'});
    expect(redactMail('Seminar on 2026-12-08, at 16:00. Call 555-0101.'))
      .toBe('Seminar on 2026-12-08, at 16:00. Call [phone or account number].');
  });

  it('associates dates in the same clause and preserves explicit calendar offsets', () => {
    expect(calendarFinding('Registration deadline',
      'The materials are dated 2026-12-04 at 08:00. The deadline will be announced later.', fixedNow))
      .toEqual({kind: 'deadline'});
    expect(calendarFinding('Deadline', '2026-12-04 at 08:00 is when registration opens.', fixedNow))
      .toEqual({kind: 'deadline'});
    expect(calendarFinding('Announcement', 'The seminar is December 8, 2026 at 4 pm GMT+05:30.', fixedNow))
      .toEqual({kind: 'seminar', at: '2026-12-08T10:30:00.000Z'});
    expect(calendarFinding('Seminar', 'December 8, 2026 at 4 pm EST.', fixedNow))
      .toEqual({kind: 'seminar', event: {date: '2026-12-08', time: null}});
    expect(calendarFinding('Seminar', 'December 8, 2026 at 4 pm est.', fixedNow))
      .toEqual({kind: 'seminar', event: {date: '2026-12-08', time: null}});
    expect(calendarFinding('Seminar', 'December 8, 2026 at 4 pm America/New_York.', fixedNow))
      .toEqual({kind: 'seminar', event: {date: '2026-12-08', time: null}});
    expect(calendarFinding('Seminar 2026-12-09 at 05:00 PM', '', fixedNow))
      .toEqual({kind: 'seminar', event: {date: '2026-12-09', time: '17:00'}});
    expect(calendarFinding('Application due date: 2026-12-09 at 17:00', '', fixedNow))
      .toEqual({kind: 'deadline', event: {date: '2026-12-09', time: '17:00'}});
  });

  it.each([
    ['Topology seminar on December 8, 2026', 'Topology seminar on December 8, 2026 at 4 pm.'],
    ['Topology seminar on December 8, 2026 at 4 pm', 'Topology seminar on December 8, 2026.'],
    ['Topology seminar on December 8, 2026', 'December 8, 2026 at 4 pm.'],
    ['Topology seminar on December 8, 2026 at 4 pm', 'December 8, 2026.'],
  ])('keeps the more precise compatible time when a subject repeats the date: %s', (subject, snippet) => {
    expect(indexGmail({id: 'fixture-repeated-date', internalDate: String(fixedNow.getTime()), snippet,
      payload: {headers: [{name: 'Subject', value: subject}]}}, fixedNow))
      .toMatchObject({kind: 'seminar', event: {date: '2026-12-08', time: '16:00'}});
  });

  it('refines a repeated date/time with an explicit offset but preserves conflicting or uncertain evidence', () => {
    for (const snippet of ['Seminar December 8, 2026 at 4 pm UTC.', 'December 8, 2026 at 4 pm UTC.']) {
      expect(calendarFinding('Seminar December 8, 2026 at 4 pm', snippet, fixedNow))
        .toEqual({kind: 'seminar', at: '2026-12-08T16:00:00.000Z'});
    }
    expect(calendarFinding('Seminar December 8, 2026', 'Seminar December 9, 2026 at 4 pm.', fixedNow))
      .toEqual({kind: 'seminar'});
    expect(calendarFinding('Seminar December 8, 2026 at 4 pm', 'Seminar December 8, 2026 at 5 pm.', fixedNow))
      .toEqual({kind: 'seminar'});
    expect(calendarFinding('Seminar December 8, 2026', 'December 9, 2026 at 4 pm.', fixedNow))
      .toEqual({kind: 'seminar'});
    expect(calendarFinding('Seminar December 8, 2026 at 4 pm UTC', 'Seminar December 8, 2026 at 4 pm EST.', fixedNow))
      .toEqual({kind: 'seminar'});
    expect(calendarFinding('Seminar December 8, 2026', 'Seminar December 8, 2026 at 4 pm EST.', fixedNow))
      .toEqual({kind: 'seminar', event: {date: '2026-12-08', time: null}});
  });

  it('uses a project reservation before each YouTube request and leaves the cache untouched on quota failure', async () => {
    const client = fetchMock(url => {
      expect(url.origin).toBe('https://www.googleapis.com');
      expect(url.searchParams.get('q')).toBe('topology');
      expect(url.searchParams.get('type')).toBe('video');
      return Response.json(youtubeFixture);
    });
    const reserve = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    await expect(youtube(client, 'topology', 'test-key', reserve)).rejects.toMatchObject({kind: 'quota'});
    expect(client).not.toHaveBeenCalled();
    expect(await youtube(client, 'topology', 'test-key', reserve)).toEqual([{
      key: 'aaaaaaaaaaa', kind: 'web', title: 'Compactness & limits', summary: 'An example lecture.',
      url: 'https://www.youtube.com/watch?v=aaaaaaaaaaa',
    }]);
    expect(reserve).toHaveBeenCalledTimes(2);
    await expect(youtube(fetchMock(() => Response.json({error: {errors: [{reason: 'quotaExceeded'}]}}, {status: 403})),
      'topology', 'test-key', async () => true)).rejects.toMatchObject({kind: 'quota'});
  });

  it('loads arXiv Atom and public GitHub events from fixed origins', async () => {
    const papers = await arxiv(fetchMock(url => {
      expect(url.href).toContain('https://export.arxiv.org/api/query?');
      expect(url.searchParams.get('search_query')).toBe('cat:math.GN');
      return new Response(xml);
    }), 'cat:math.GN');
    expect(papers).toEqual([{key: '2612.01234v1', kind: 'web', title: 'Compact spaces & their limits',
      summary: 'A fictional study note.', url: 'https://arxiv.org/abs/2612.01234v1'}]);
    const publicEvents = await github(fetchMock(url => {
      expect(url.href).toBe('https://api.github.com/users/example/events/public?per_page=30');
      return Response.json(githubFixture);
    }), 'example', 'test-token');
    expect(publicEvents).toEqual([{key: '10001', title: 'Pull request · example/logic', kind: 'web',
      summary: '', at: '2026-12-04T10:00:00Z', url: 'https://github.com/example/logic'}]);
    expect(() => normalizeConfig('github', {login: 'other.invalid/path'})).toThrow();
    expect(normalizeConfig('arxiv', {queries: [' cat:math.GN ', 'cat:math.GN', 'cat:math.AT']}))
      .toEqual({queries: ['cat:math.GN', 'cat:math.AT']});
  });
});

const endpoint = 'https://lemma.example.test/functions/v1/life-sync';
const cronSecret = 'fixture-only-cron-secret-long-enough';
const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request(endpoint, {method: 'POST', headers, body: JSON.stringify(body)});

function deps(overrides: Partial<SyncDependencies> = {}): SyncDependencies {
  return {
    fetch: fetchMock(() => {throw new Error('Unexpected provider request');}), cronSecret, callbackUrl: endpoint,
    appUrl: 'https://lemma.example.test/workspace/', now: () => fixedNow, sleep: async () => undefined,
    owner: async authorization => authorization === 'Bearer first-party' ? 'verified-owner' : null,
    key: async name => 'fixture-' + name, control: async () => ({applied: true}),
    stageOAuth: async () => null, takeOAuth: async () => null, claim: async () => [], active: async () => true,
    finish: async () => true, reserveYouTube: async () => true,
    ...overrides,
  };
}

it('binds one-use Gmail state to the verified owner, uses PKCE and keeps refresh tokens out of responses', async () => {
  let state: {stateHash: string; verifier: string; proofHash: string; native: boolean; code?: string} | undefined;
  const control = vi.fn<SyncDependencies['control']>(async (_owner, _provider, action, payload) => {
    if (action === 'start') state = payload as typeof state;
    if (action === 'disconnect') return {revoke: 'stored-refresh'};
    return {applied: true};
  });
  const stageOAuth: SyncDependencies['stageOAuth'] = async (hash, code) => {
    if (!state || hash !== state.stateHash || state.code) return null;
    state.code = code;
    return {native: state.native};
  };
  const takeOAuth: SyncDependencies['takeOAuth'] = async (owner, proofHash) => {
    if (owner !== 'verified-owner' || !state?.code || proofHash !== state.proofHash) return null;
    const {stateHash, verifier, code} = state;
    state = undefined;
    return {stateHash, verifier, code};
  };
  let verifier: string | undefined;
  const de = deps({control, stageOAuth, takeOAuth,
    owner: async auth => auth === 'Bearer first-party' ? 'verified-owner' : auth === 'Bearer other' ? 'other' : null,
    fetch: fetchMock((url, init) => {
    if (url.pathname === '/revoke') {
      expect(String(init?.body)).toBe('token=stored-refresh');
      return new Response();
    }
    expect(url.href).toBe('https://oauth2.googleapis.com/token');
    const body = new URLSearchParams(String(init?.body));
    expect(body.get('code_verifier')).toBe(verifier);
    expect(body.get('redirect_uri')).toBe(endpoint);
    return Response.json({access_token: 'stored-access', refresh_token: 'stored-refresh', scope: gmailScope});
  })});
  expect((await handleLifeSync(post({action: 'connect', provider: 'gmail'}), de)).status).toBe(401);
  const response = await handleLifeSync(post({action: 'connect', provider: 'gmail', owner: 'untrusted-owner'},
    {Authorization: 'Bearer first-party'}), de);
  const consent = await response.json();
  const authorization = new URL(consent.authorize);
  expect(authorization.origin).toBe('https://accounts.google.com');
  expect(authorization.searchParams.get('scope')).toBe(gmailScope);
  expect(authorization.searchParams.get('code_challenge_method')).toBe('S256');
  const rawState = authorization.searchParams.get('state')!;
  verifier = state?.verifier;
  expect(state?.stateHash).toMatch(/^[a-f0-9]{64}$/);
  expect(rawState).not.toBe(state?.stateHash);
  const callback = () => new Request(endpoint + '?' + new URLSearchParams({code: 'fixture', state: rawState}));
  const redirect = await handleLifeSync(callback(), de);
  expect(redirect.status).toBe(303);
  expect(redirect.headers.get('location')).toBe('https://lemma.example.test/workspace/#/settings?section=integrations&gmail=confirm');
  expect(control).toHaveBeenCalledTimes(1);
  const confirm = (proof: string, bearer = 'first-party') => handleLifeSync(
    post({action: 'confirm', provider: 'gmail', proof}, {Authorization: 'Bearer ' + bearer}), de);
  expect((await confirm(consent.confirmation, 'other')).status).toBe(409);
  expect((await confirm(rawState)).status).toBe(409);
  expect(await (await confirm(consent.confirmation)).json()).toEqual({status: 'ready'});
  expect((await confirm(consent.confirmation)).status).toBe(409);
  expect(control.mock.calls[1]).toEqual(['verified-owner', 'gmail', 'complete',
    expect.objectContaining({refresh: 'stored-refresh'})]);
  expect((await handleLifeSync(callback(), de)).status).toBe(400);
  const disconnected = await handleLifeSync(post({action: 'disconnect', provider: 'gmail'}, {Authorization: 'Bearer first-party'}), de);
  expect(await disconnected.json()).toEqual({status: 'disconnected'});
});

it('processes a cron batch with per-job provider results and quota failures', async () => {
  const job = (provider: Job['provider'], config: Job['config']): Job => ({
    owner: 'verified-owner', provider, config, job: provider, refresh: null, continuation: null,
  });
  const seen = new Map<string, Result>();
  const de = deps({
    claim: async () => [job('youtube', {queries: ['topology']}), job('arxiv', {queries: ['one', 'two']}), job('gmail', {})],
    finish: async (source, result) => {seen.set(source.provider, result); return true;},
    fetch: fetchMock(url => {
      expect(url.origin).toBe('https://export.arxiv.org');
      return new Response(xml);
    }),
    reserveYouTube: async () => false,
    sleep: vi.fn(async () => undefined),
  });
  const action = {action: 'sync'};
  expect((await handleLifeSync(post(action, {'X-Lemma-Life-Sync': 'invalid'}), de)).status).toBe(401);
  expect(seen.size).toBe(0);
  const result = await handleLifeSync(post(action, {'X-Lemma-Life-Sync': cronSecret}), de);
  expect(await result.json()).toEqual({processed: 3});
  expect(seen.get('gmail')).toEqual({status: 'needs_auth'});
  expect(seen.get('youtube')).toMatchObject({status: 'quota'});
  expect(seen.get('arxiv')?.items).toHaveLength(1);
  expect(de.sleep).toHaveBeenCalledWith(3100);
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => {resolve = done;});
  return {promise, resolve};
}

it.each([
  ['list-quota', 429, 'quota', false],
  ['list-server', 503, 'error', false],
  ['list-timeout', 408, 'error', false],
  ['list-network', 0, 'error', false],
  ['list-body', 200, 'error', false],
  ['list-invalid', 400, 'error', true],
  ['detail-invalid', 400, 'error', false],
  ['token-invalid', 400, 'error', false],
  ['list-auth', 401, 'needs_auth', false],
] as const)('marks only a rejected continued Gmail list as an invalid cursor: %s', async (fault, status, outcome, invalid) => {
  const source: Job = {owner: 'verified-owner', provider: 'gmail', config: {}, job: 'continued-lease',
    refresh: 'fixture-refresh', continuation: 'next-page'};
  const finish = vi.fn<SyncDependencies['finish']>(async () => true);
  const worker = deps({claim: async () => [source], finish, fetch: fetchMock(url => {
    const stage = url.pathname === '/token' ? 'token' : url.pathname.endsWith('/messages') ? 'list' : 'detail';
    if (stage === 'list') expect(url.searchParams.get('pageToken')).toBe(source.continuation);
    if (fault.startsWith(stage + '-')) {
      if (fault === 'list-network') throw new TypeError('Synthetic connection failure');
      if (fault === 'list-body') return new Response('{incomplete', {status});
      return Response.json({error: 'synthetic-response'}, {status});
    }
    if (stage === 'token') return Response.json({access_token: 'fixture-access', refresh_token: 'fixture-rotated'});
    if (stage === 'list') return Response.json({messages: [{id: 'message-one'}]});
    throw new Error('Unexpected detail request');
  })});
  expect(await (await handleLifeSync(post({action: 'sync'}, {'X-Lemma-Life-Sync': cronSecret}), worker)).json())
    .toEqual({processed: 1});
  expect(finish).toHaveBeenCalledOnce();
  const result = finish.mock.calls[0][1];
  expect(result.status).toBe(outcome);
  expect(result.invalidContinuation === true).toBe(invalid);
  expect(result.refresh).toBe(fault === 'token-invalid' ? undefined : 'fixture-rotated');
});

it.each(['token', 'list', 'detail-batch'] as const)(
  'starts no further Gmail reads after disconnect during a pending %s response', async pause => {
    let connected = true;
    const reached = deferred<void>(), release = deferred<void>();
    const reads: string[] = [];
    const source: Job = {owner: 'verified-owner', provider: 'gmail', config: {}, job: 'fixture-lease',
      refresh: 'fixture-refresh', continuation: null};
    const finish = vi.fn<SyncDependencies['finish']>(async () => true);
    const worker = deps({claim: async () => [source], active: async () => connected, finish,
      fetch: fetchMock(async url => {
        reads.push(url.pathname);
        if (url.pathname === '/token') {
          if (pause === 'token') {reached.resolve(undefined); await release.promise;}
          return Response.json({access_token: 'fixture-access', refresh_token: 'fixture-rotated', scope: gmailScope});
        }
        if (url.pathname.endsWith('/messages')) {
          if (pause === 'list') {reached.resolve(undefined); await release.promise;}
          return Response.json({messages: Array.from({length: 7}, (_, n) => ({id: 'fixture-' + n}))});
        }
        if (pause === 'detail-batch' && reads.filter(path => /\/messages\//.test(path)).length <= 6) {
          if (reads.filter(path => /\/messages\//.test(path)).length === 6) reached.resolve(undefined);
          await release.promise;
        }
        return Response.json({id: url.pathname.split('/').at(-1), internalDate: String(fixedNow.getTime()),
          snippet: 'An ordinary fixture notice.', payload: {headers: [{name: 'Subject', value: 'Fixture notice'}]}});
      }),
    });
    // These are separate Edge request dependencies; cancellation is shared
    // only through the database-shaped connection state.
    const owner = deps({control: async (_owner, provider, action) => {
      expect([provider, action]).toEqual(['gmail', 'disconnect']);
      connected = false;
      return {applied: true, revoke: 'fixture-refresh'};
    }, fetch: fetchMock(url => {
      expect(url.href).toBe('https://oauth2.googleapis.com/revoke');
      throw new Error('Transient fixture revocation failure');
    })});
    const syncing = handleLifeSync(post({action: 'sync'}, {'X-Lemma-Life-Sync': cronSecret}), worker);
    await reached.promise;
    const disconnected = await handleLifeSync(post({action: 'disconnect', provider: 'gmail'},
      {Authorization: 'Bearer first-party'}), owner);
    expect(await disconnected.json()).toEqual({status: 'disconnected'});
    const alreadyStarted = [...reads];
    release.resolve(undefined);
    expect(await (await syncing).json()).toEqual({processed: 0});
    expect(reads).toEqual(alreadyStarted);
    expect(finish).not.toHaveBeenCalled();
    expect(owner.fetch).toHaveBeenCalledTimes(1);
  });

it('stops a disconnected arXiv job before its next delayed query', async () => {
  let connected = true;
  const reached = deferred<void>(), release = deferred<void>();
  const source: Job = {owner: 'verified-owner', provider: 'arxiv', config: {queries: ['first', 'second']},
    job: 'fixture-arxiv-lease', refresh: null, continuation: null};
  const fetch = fetchMock(() => new Response(xml)), finish = vi.fn<SyncDependencies['finish']>(async () => true);
  const worker = deps({claim: async () => [source], active: async () => connected, fetch, finish,
    sleep: async () => {reached.resolve(undefined); await release.promise;}});
  const syncing = handleLifeSync(post({action: 'sync'}, {'X-Lemma-Life-Sync': cronSecret}), worker);
  await reached.promise;
  const owner = deps({control: async () => {connected = false; return {applied: true};}});
  expect(await (await handleLifeSync(post({action: 'disconnect', provider: 'arxiv'},
    {Authorization: 'Bearer first-party'}), owner)).json()).toEqual({status: 'disconnected'});
  release.resolve(undefined);
  expect(await (await syncing).json()).toEqual({processed: 0});
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(finish).not.toHaveBeenCalled();
});

it.each(['gmail', 'youtube', 'arxiv', 'github'] as const)('skips a retired %s lease before provider work or quota use', async provider => {
  const source: Job = {owner: 'verified-owner', provider, config: {queries: ['topology'], login: 'example'},
    job: 'retired-fixture', refresh: 'fixture-refresh', continuation: null};
  const finish = vi.fn<SyncDependencies['finish']>(async () => true), reserveYouTube = vi.fn(async () => true);
  const de = deps({claim: async () => [source], active: async () => false, finish, reserveYouTube});
  expect(await (await handleLifeSync(post({action: 'sync'}, {'X-Lemma-Life-Sync': cronSecret}), de)).json())
    .toEqual({processed: 0});
  expect(de.fetch).not.toHaveBeenCalled();
  expect(finish).not.toHaveBeenCalled();
  expect(reserveYouTube).not.toHaveBeenCalled();
});

it('fails closed on a late lease lookup failure without saving the rotated token as a provider error', async () => {
  let exchanged = false;
  const source: Job = {owner: 'verified-owner', provider: 'gmail', config: {},
    job: 'fixture-lease', refresh: 'fixture-refresh', continuation: null};
  const finish = vi.fn<SyncDependencies['finish']>(async () => true);
  const de = deps({claim: async () => [source], active: async () => {
    if (exchanged) throw new Error('Lease lookup unavailable');
    return true;
  }, finish, fetch: fetchMock(url => {
    expect(url.href).toBe('https://oauth2.googleapis.com/token');
    exchanged = true;
    return Response.json({access_token: 'fixture-access', refresh_token: 'fixture-rotated', scope: gmailScope});
  })});
  expect((await handleLifeSync(post({action: 'sync'}, {'X-Lemma-Life-Sync': cronSecret}), de)).status).toBe(503);
  expect(de.fetch).toHaveBeenCalledTimes(1);
  expect(finish).not.toHaveBeenCalled();
});
