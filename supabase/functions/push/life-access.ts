import type {Sender} from './fcm.ts';

type AccessNotice = {kind: 'drive_request' | 'access_request'; requestId: string; clientLabel: string};
type Token = {id: string; token: string};

async function deliverLifeNotice(sender: Sender,tokens: Token[],data: Record<string,string>,collapseKey: string) {
  const deliveries = await Promise.all(tokens.map(token => sender.send(token.token,data, {
    collapseKey,ttlSeconds:60,
  })));
  return deliveries.filter(outcome => outcome === 'sent').length;
}

export function sendLifeAccessNotice(sender: Sender, tokens: Token[], notice: AccessNotice) {
  return deliverLifeNotice(sender,tokens,{kind:notice.kind,request_id:notice.requestId,client_label:notice.clientLabel},notice.requestId);
}

export function sendLifeStopNotice(sender: Sender,tokens: Token[],epoch: string) {
  return deliverLifeNotice(sender,tokens,{kind:'stop',epoch},'life-stop');
}
