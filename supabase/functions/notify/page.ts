import {notifyTitle} from '../_shared/notify-text.ts';

export type PageNotice = {id: string; title: string; created_at: string};

/** FCM's notice envelope contains a local route, never the external address.
 * The authenticated app retrieves that address only on the receiving device. */
export function pageNotice(ownerId: string, {id, title}: PageNotice): Record<string, string> {
  if (!/^[1-9][0-9]{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n) {
    throw new Error('Invalid page send');
  }
  return {type: 'notice', kind: 'page', ownerId, id, title: notifyTitle(title),
    body: '', url: '#/browser?send=' + id};
}
