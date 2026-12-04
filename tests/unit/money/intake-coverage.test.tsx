import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { expect, it } from 'vitest';
import { hasIncompleteIntakeCoverage, IntakeCoverageMessage } from '../../../src/features/money/DeviceIntakeCoverage';
import type { NativeMoneyIntakeStatus } from '../../../src/platform/bridge';

it('shows a statement reconciliation warning when disabling intake cleared unsynced alerts', () => {
  const status: NativeMoneyIntakeStatus = {
    smsPermission: 'granted', notificationAccess: false, smsEnabled: false, notificationsEnabled: false, pending: 0,
    overflow: false, storageError: false, expired: false, signOutLoss: false, consentLoss: true, reconciliationId: 'private-device-marker',
  };
  expect(hasIncompleteIntakeCoverage(status)).toBe(true);
  expect(hasIncompleteIntakeCoverage({ ...status, consentLoss: false, reconciliationId: null })).toBe(false);
  const markup = renderToStaticMarkup(<MemoryRouter><IntakeCoverageMessage status={status}/></MemoryRouter>);
  expect(markup).toContain('role="status"');
  expect(markup).toContain('Turning off alert intake cleared some unsynced alerts from this device.');
  expect(markup).toContain('Reconcile the affected period against bank or card statements.');
  expect(markup).not.toContain('private-device-marker');
});
