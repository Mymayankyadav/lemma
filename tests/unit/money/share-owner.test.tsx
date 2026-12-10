import { StrictMode, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { publishAuth } from '../../../src/data/authBoundary';
import { MoneyShareChoice } from '../../../src/features/money/ShareChoice';
import { MoneyPrivacyProvider } from '../../../src/features/money/components';
import { setMoneyImportFile, useMoneyImportFile, type MoneyImportRoute } from '../../../src/features/money/importFile';
import { parseInvestmentImport } from '../../../src/features/money/parseInvestmentImport';
import type { SharedItem } from '../../../src/platform/bridge';
import { MONEY_SHARE_RECEIVED, holdMoneyShare, holdSharedSources, sharedItems, takeMoneyShare, takeSharedSources } from '../../../src/platform/share';

const authFixture=vi.hoisted(()=>({verifying:false,saved:null as {ownerId:string;sessionId:string}|null}));
vi.mock('../../../src/data/authBoundary',async importOriginal=>{
  const actual=await importOriginal<typeof import('../../../src/data/authBoundary')>();
  return {...actual,authSignedOut:()=>!authFixture.verifying&&actual.authSignedOut()};
});
vi.mock('../../../src/data/deviceSession',async importOriginal=>({
  ...await importOriginal<typeof import('../../../src/data/deviceSession')>(),
  readDeviceSession:()=>authFixture.saved,
}));

describe('owner-bound native shares', () => {
  beforeEach(() => publishAuth({ id: 'owner-a' }));

  it('drops a native read completed under a different owner', async () => {
    let complete!: (result: { items: SharedItem[] }) => void;
    const result = sharedItems({ shareTake: () => new Promise(resolve => { complete = resolve; }) });
    publishAuth({ id: 'owner-b' });
    complete({ items: [{ kind: 'text', text: 'Previous owner capture' }, {
      kind: 'file', files: [{ name: 'statement.pdf', path: 'private-device-file', mime: 'application/pdf', size: 3 }],
    }] });
    expect(await result).toEqual([]);
  });

  it('clears remaining share and Study staging when the account changes', () => {
    const file = new File(['file'], 'statement.pdf', { type: 'application/pdf' });
    holdMoneyShare([file]);
    holdSharedSources([file]);
    publishAuth({ id: 'owner-b' });
    expect(takeMoneyShare()).toEqual([]);
    expect(takeSharedSources()).toEqual([]);
  });
});

describe('Money share destination', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    authFixture.verifying=false;authFixture.saved=null;
    publishAuth({ id: 'owner-share' });
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
    publishAuth(null);
  });

  function renderChoice(blur = true) {
    root.render(<StrictMode><MemoryRouter initialEntries={['/money/share']}>
      <Routes>
        <Route path="/money/share" element={<MoneyPrivacyProvider blur={blur}><MoneyShareChoice/></MoneyPrivacyProvider>}/>
        <Route path="/projects/new" element={<h1>New path</h1>}/>
      </Routes>
    </MemoryRouter></StrictMode>);
  }

  function ImportDestination({ route }: { route: MoneyImportRoute }) {
    return <output>{useMoneyImportFile(route)?.name}</output>;
  }

  it('keeps private names out of a batch and holds remaining files when one goes to Study', async () => {
    const pdf = new File(['pdf'], 'Private equity statement.pdf', { type: 'application/pdf' });
    const csv = new File(['csv'], 'Private bank export.csv', { type: 'text/csv' });
    holdMoneyShare([pdf]);
    await act(async () => renderChoice());
    expect(host.textContent).not.toContain(pdf.name);
    expect(host.textContent).toContain('Use as a study source');
    await act(async () => {
      holdMoneyShare([csv]);
      window.dispatchEvent(new Event(MONEY_SHARE_RECEIVED));
    });
    expect(Array.from(host.querySelectorAll('option')).map(option => option.textContent)).toEqual(['File 1', 'File 2']);
    expect(host.textContent).not.toContain(csv.name);
    await act(async () => Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Use as a study source')!.click());
    expect(host.textContent).toContain('New path');
    expect(takeSharedSources()).toEqual([pdf]);
    expect(takeMoneyShare()).toEqual([csv]);
  });

  it('shows names when Money privacy is disabled', async () => {
    const file = new File(['csv'], 'Bank export.csv', { type: 'text/csv' });
    holdMoneyShare([file]);
    await act(async () => renderChoice(false));
    expect(host.textContent).toContain(file.name);
  });
  it('BUG2103 retains acknowledged files when a text share unmounts the chooser, until a choice or cancellation', async () => {
    const first = new File(['pdf'], 'Retained statement.pdf', {type:'application/pdf'});
    const second = new File(['csv'], 'Later statement.csv', {type:'text/csv'});
    holdMoneyShare([first]);
    await act(async () => renderChoice(false));
    expect(host.textContent).toContain(first.name);
    await act(async () => root.render(<h1>Capture shared text</h1>));
    holdMoneyShare([second]);
    await act(async () => renderChoice(false));
    expect(Array.from(host.querySelectorAll('option')).map(option=>option.textContent)).toEqual([first.name,second.name]);
    await act(async () => Array.from(host.querySelectorAll('button')).find(button=>button.textContent==='Use as a study source')!.click());
    expect(takeSharedSources()).toEqual([first]);
    await act(async () => root.render(<h1>Another route</h1>));
    await act(async () => renderChoice(false));
    expect(host.textContent).toContain(second.name);
    expect(host.textContent).not.toContain(first.name);
    await act(async () => Array.from(host.querySelectorAll('button')).find(button=>button.textContent==='Cancel')!.click());
    await act(async () => root.render(<h1>Another route</h1>));
    await act(async () => renderChoice(false));
    expect(host.textContent).toContain('No shared file waiting');
    expect(takeMoneyShare()).toEqual([]);
  });

  it('shows every previously received file when more arrive in the open chooser', async () => {
    const files = Array.from({length: 12}, (_, index) => new File(['csv'], 'Statement ' + index + '.csv', {type: 'text/csv'}));
    holdMoneyShare(files.slice(0, 4));
    holdMoneyShare(files.slice(4, 8));
    await act(async () => renderChoice(false));
    await act(async () => {
      holdMoneyShare(files.slice(8));
      window.dispatchEvent(new Event(MONEY_SHARE_RECEIVED));
    });
    expect(Array.from(host.querySelectorAll('option')).map(option => option.textContent)).toEqual(files.map(file => file.name));
  });

  it('keeps already staged files when the saved owner is first verified and clears them on a real account change', async () => {
    publishAuth(null);
    authFixture.verifying=true;
    authFixture.saved={ownerId:'owner-share',sessionId:'restored-session'};
    const file = new File(['csv'], 'Returning owner.csv', {type: 'text/csv'});
    holdMoneyShare([file]);
    await act(async () => renderChoice(false));
    expect(host.textContent).toContain(file.name);
    await act(async () => { authFixture.verifying=false;publishAuth({id:'owner-share'}); });
    expect(host.textContent).toContain(file.name);
    await act(async () => publishAuth({id:'other-owner'}));
    expect(host.textContent).toContain('No shared file waiting');
    expect(host.textContent).not.toContain(file.name);
  });

  it('lets a study source from a mixed delivery go to New path without losing the statement', async () => {
    const study = new File(['source'], 'Lemma proof.tex', {type: 'application/x-tex'});
    const statement = new File(['csv'], 'Statement.csv', {type: 'text/csv'});
    holdMoneyShare([statement, study]);
    await act(async () => renderChoice(false));
    await act(async () => {
      const chooser = host.querySelector('select')!;
      chooser.value = '1';
      chooser.dispatchEvent(new Event('change', {bubbles:true}));
    });
    expect(host.textContent).not.toContain('Bank or card statement');
    await act(async () => Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Use as a study source')!.click());
    expect(host.textContent).toContain('New path');
    expect(takeSharedSources()).toEqual([study]);
    expect(takeMoneyShare()).toEqual([statement]);
  });

  it('keeps a staged file through Strict Mode for its selected import route', async () => {
    const file = new File(['csv'], 'Owner statement.csv', { type: 'text/csv' });
    setMoneyImportFile(file, '/money/invest/import');
    await act(async () => root.render(<StrictMode><ImportDestination key="bank" route="/money/import"/></StrictMode>));
    expect(host.textContent).toBe('');
    await act(async () => root.render(<StrictMode><ImportDestination key="investment" route="/money/invest/import"/></StrictMode>));
    expect(host.textContent).toBe(file.name);
    await act(async () => root.render(<StrictMode><ImportDestination key="again" route="/money/invest/import"/></StrictMode>));
    expect(host.textContent).toBe('');
  });
});

describe('Detailed CAS preview parsing', () => {
  it('keeps folio identifiers available for local hashing and out of the preview payload', () => {
    const rawFolio = 'ACCOUNT-FOLIO-771';
    const report = parseInvestmentImport('cas', [
      `Folio No: ${rawFolio} Fixture index fund ISIN: INF879O01027`,
      'Opening balance: 2', 'Closing balance: 2', 'NAV: 10', 'Market value: 20',
    ].join('\n'));
    expect(report.valid).toBe(true);
    expect(report.casFolioIds).toEqual([rawFolio]);
    expect(JSON.stringify(report.payload)).not.toContain(rawFolio);
    expect(report.payload?.folios).toEqual([expect.objectContaining({ label: 'Fixture index fund' })]);
  });
});
