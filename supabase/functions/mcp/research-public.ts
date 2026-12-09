import {lookup} from 'node:dns/promises';
import {request as httpRequest} from 'node:http';
import {request as httpsRequest, type RequestOptions} from 'node:https';
import {isIP} from 'node:net';
import {classifyResearchPage, type ResearchPage} from './research-page.ts';

// B27's installed never-ask fixture hosts and the v9 face-search additions.
const neverAsk = [
  'never-ask.fixture.invalid','restricted.fixture.invalid','pimeyes.com','facecheck.id',
  '1password.com','bitwarden.com','dashlane.com','lastpass.com','keepersecurity.com',
  'paypal.com','stripe.com','razorpay.com','paytm.com','phonepe.com','npci.org.in',
  'uidai.gov.in','incometax.gov.in','gst.gov.in','irs.gov',
  'onlinesbi.sbi','sbi.co.in','hdfcbank.com','icicibank.com','axisbank.com',
  'bankofamerica.com','wellsfargo.com','chase.com','citibank.com',
];
const sensitiveHost = /(?:^|[.-])(?:bank(?:ing)?|wallet|payment(?:s)?|password(?:s)?|password-manager|never-ask)(?:[.-]|$)/i;
const reservedName = /(?:^|\.)(?:localhost|local|internal|lan|onion|home\.arpa)$/i;
const sensitiveRoute = /(?:^|[\/._-])(?:login|log[-_]?in|sign[-_]?in|sign[-_]?out|log[-_]?out|oauth2?|sso|checkout|pay(?:ment)?|password|cart|basket|delete|unsubscribe|subscribe|confirm|register|transfer|admin|graphql|webhook)(?:[\/._-]|$)/i;
const secretParameter = /(?:token|secret|password|passwd|credential|auth|api[-_]?key|session[-_]?id|signature|^code$|^sid$|^otp$|^pin$)/i;
const writeParameter = /(?:^|[-_])(?:add|remove|write|create|update|delete|submit|send|cancel|order|buy|pay|change|mutation)(?:[-_]|$)/i;
const dnsName = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const redirectStatuses = new Set([301,302,303,307,308]);
const maxPageBytes = 512 * 1024;

type PublicPageReason = 'invalid_url'|'never_ask'|'unsafe_url'|'unavailable';
export class PublicPageError extends Error {
  readonly reason: PublicPageReason;
  constructor(reason: PublicPageReason) {
    super(reason);
    this.reason = reason;
  }
}

function webUrl(value: string, base?: URL): URL {
  let url: URL;
  try { url = new URL(value,base); }
  catch { throw new PublicPageError('invalid_url'); }
  if (value !== value.trim() || /[\u0000-\u001f\u007f\\]/u.test(value) ||
      (url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password ||
      url.hostname.length > 253 || !dnsName.test(url.hostname) || url.href.length > 2048) {
    throw new PublicPageError('invalid_url');
  }
  return url;
}

export function researchOrigin(value: string): string {
  const url = webUrl(value);
  if (url.pathname !== '/' || url.search || url.hash) throw new PublicPageError('invalid_url');
  return url.origin;
}

export function publicResearchUrl(value: string, base?: URL): URL {
  const url = webUrl(value,base);
  const {hostname} = url;
  if (neverAsk.some(host => hostname === host || hostname.endsWith('.' + host)) || sensitiveHost.test(hostname)) {
    throw new PublicPageError('never_ask');
  }
  let path: string;
  try { path = decodeURIComponent(url.pathname); }
  catch { throw new PublicPageError('invalid_url'); }
  if (reservedName.test(hostname) || url.port || sensitiveRoute.test(path) || /%[0-9a-f]{2}/i.test(path) ||
      /[a-f\d]{48,}|[\u0000-\u001f\u007f\\]/i.test(path) ||
      [...url.searchParams].some(([key,val]) => secretParameter.test(key) || writeParameter.test(key) ||
        (/^(?:action|method|operation|do|op)$/i.test(key) && writeParameter.test(val)))) {
    throw new PublicPageError('unsafe_url');
  }
  url.hash = '';
  return url;
}

/** Only route to global unicast addresses. The checked literal is used at the socket. */
export function publicResearchAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) {
    const [a,b,c,d] = address.split('.').map(Number);
    return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99))) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113) || (a === 168 && b === 63 && c === 129 && d === 16));
  }
  if (version !== 6 || address.includes('%')) return false;
  const normalized = new URL('http://[' + address + ']/').hostname.slice(1,-1);
  const [prefix,subnet = '0'] = normalized.split(':');
  const first = Number.parseInt(prefix,16), second = Number.parseInt(subnet || '0',16);
  return first >= 0x2000 && first < 0x4000 && first !== 0x2002 && first !== 0x3fff &&
    !(first === 0x2001 && (second <= 0x1ff || second === 0xdb8));
}

interface PageResponse {status: number; location?: string; mime?: string; body?: string}
type PageRequest = RequestOptions & {signal: AbortSignal};
export interface ResearchNetwork {
  resolve(host: string): Promise<string[]>;
  request(options: PageRequest): Promise<PageResponse>;
}

const supportsText = (mime?: string) => mime === 'text/html' || mime === 'application/xhtml+xml' || mime === 'text/plain';

function requestPage(options: PageRequest): Promise<PageResponse> {
  return new Promise((resolve,reject) => {
    const request = options.protocol === 'https:' ? httpsRequest : httpRequest;
    const outgoing = request(options, response => {
      void (async () => {
        const status = response.statusCode ?? 0;
        const mime = response.headers['content-type']?.split(';',1)[0].trim().toLowerCase();
        const location = response.headers.location;
        const encoding = response.headers['content-encoding'];
        if (status !== 200 || !supportsText(mime) || response.headers['www-authenticate'] ||
            (encoding && encoding !== 'identity') || Number(response.headers['content-length']) > maxPageBytes) {
          response.destroy();
          return {status,mime,location};
        }
        const decoder = new TextDecoder();
        let body = '', bytes = 0;
        for await (const chunk of response) {
          options.signal.throwIfAborted();
          bytes += chunk.byteLength;
          if (bytes > maxPageBytes) throw new PublicPageError('unavailable');
          body += decoder.decode(chunk,{stream:true});
        }
        return {status,mime,body:body + decoder.decode()};
      })().then(resolve,reject);
    });
    outgoing.on('error',reject);
    outgoing.end();
  });
}

const network: ResearchNetwork = {
  resolve: async host => (await lookup(host,{all:true})).map(record => record.address),
  request: requestPage,
};

async function withAbort<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  return await new Promise<T>((resolve,reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort',abort,{once:true});
    void pending.then(resolve,reject).finally(() => signal.removeEventListener('abort',abort));
  });
}

/** ai:public has no browser session, credential store, active HTML or subresources. */
export async function fetchResearchPage(start: URL, signal: AbortSignal, beforeRequest: (url: URL) => Promise<void>,
  transport: ResearchNetwork = network): Promise<ResearchPage> {
  let url = start;
  const visited = new Set<string>();
  for (let hops = 0; hops < 4; hops++) {
    signal.throwIfAborted();
    if (visited.has(url.href)) break;
    visited.add(url.href);
    await beforeRequest(url);
    signal.throwIfAborted();
    const addresses = await withAbort(transport.resolve(url.hostname),signal);
    if (!addresses.length || addresses.some(address => !publicResearchAddress(address))) throw new PublicPageError('unsafe_url');
    // Pin the literal above. Host and TLS name still identify the original site.
    const address = addresses[0];
    const response = await withAbort(transport.request({
      protocol:url.protocol,hostname:address,port:url.protocol === 'https:' ? 443 : 80,
      family:isIP(address),servername:url.hostname,rejectUnauthorized:true,agent:false,
      method:'GET',path:url.pathname + url.search,signal,
      headers:{Host:url.host,Accept:'text/html, application/xhtml+xml, text/plain',
        'Accept-Encoding':'identity','User-Agent':'LemmaResearch/1.0'},
    }),signal);
    signal.throwIfAborted();
    if (redirectStatuses.has(response.status) && response.location) {
      url = publicResearchUrl(response.location,url);
      continue;
    }
    if (response.status !== 200 || !response.body || !supportsText(response.mime)) break;
    return classifyResearchPage(url,response.body,response.mime !== 'text/plain');
  }
  throw new PublicPageError('unavailable');
}
