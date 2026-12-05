import type {Sender} from './fcm.ts';

type AccessNotice = {kind: 'drive_request' | 'access_request'; requestId: string; clientLabel: string};
type Token = {id: string; token: string};

export async function sendLifeAccessNotice(sender: Sender, tokens: Token[], notice: AccessNotice) {
  const data = {kind: notice.kind, request_id: notice.requestId, client_label: notice.clientLabel};
  const deliveries = await Promise.all(tokens.map(token => sender.send(token.token,data, {
    collapseKey:notice.requestId,ttlSeconds:60,
  })));
  return deliveries.filter(outcome => outcome === 'sent').length;
}
