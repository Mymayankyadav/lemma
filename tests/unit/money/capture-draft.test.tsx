import { StrictMode, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { publishAuth } from '../../../src/data/authBoundary';
import { readMoneyCaptureDraft, setMoneyCaptureText, type MoneyCaptureRoute } from '../../../src/data/money/capture';
import { SelectField, useMoneyCaptureDraft } from '../../../src/features/money/forms';

function CaptureDestination({ route }: { route: MoneyCaptureRoute }) {
  return <output>{useMoneyCaptureDraft(route)}</output>;
}

describe('Money Capture drafts and labels', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    publishAuth({ id: 'capture-owner' });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    publishAuth(null);
    vi.unstubAllGlobals();
  });

  it('preserves a one-shot draft through Strict Mode and consumes it on its own destination', async () => {
    setMoneyCaptureText('₹120 chai cash', '/money/log');
    await act(async () => root.render(<StrictMode><CaptureDestination key="ask" route="/money/ask"/></StrictMode>));
    expect(host.textContent).toBe('');
    expect(readMoneyCaptureDraft('/money/log')?.text).toBe('₹120 chai cash');
    await act(async () => root.render(<StrictMode><CaptureDestination key="log" route="/money/log"/></StrictMode>));
    expect(host.textContent).toBe('₹120 chai cash');
    expect(readMoneyCaptureDraft('/money/log')).toBeNull();
    await act(async () => root.render(<StrictMode><CaptureDestination key="second-log" route="/money/log"/></StrictMode>));
    expect(host.textContent).toBe('');
  });

  it('clears a draft when the signed-in owner changes', () => {
    setMoneyCaptureText('₹120 chai cash', '/money/log');
    publishAuth({ id: 'another-owner' });
    expect(readMoneyCaptureDraft('/money/log')).toBeNull();
  });

  it('labels an account select with the field name alone', async () => {
    await act(async () => root.render(<SelectField label="Account" defaultValue="cash"><option value="">Choose account</option><option value="cash">Cash</option></SelectField>));
    const input = host.querySelector('select')!;
    expect(input.value).toBe('cash');
    expect(input.labels?.[0]?.textContent).toBe('Account');
  });
});
