import privateContract from '../../../contracts/v2/private-companion.schema.json' with {type:'json'};
import messageContract from '../../../contracts/v2/owner-message.schema.json' with {type:'json'};
import captureContract from '../../../contracts/v2/owner-capture.schema.json' with {type:'json'};
import mediaContract from '../../../contracts/v2/media-info.schema.json' with {type:'json'};
import turnContract from '../../../contracts/v2/handoff-turn.schema.json' with {type:'json'};
import viewStepContract from '../../../contracts/v2/browser-view-step.schema.json' with {type:'json'};
import {validateOwnerCaptureSemantics} from '../../../contracts/v2/owner-capture.validate.ts';
import {companionTabsSemantics} from '../../../contracts/v2/companion-turn.validate.ts';
import type {CompanionNoAnswerV2,HandoffTurnV2,MediaInfoV2,OwnerCaptureImageV2,OwnerCaptureV2,OwnerMessageV2} from '../../../src/contracts/index.ts';
import {browserContractSchemas} from './browser-contract-schema.ts';
import {isObject,matchesInput,type InputSchema} from './life-schema.ts';

const inline = browserContractSchemas([captureContract,mediaContract,turnContract,viewStepContract,messageContract,privateContract]);
const privateSchema = inline(privateContract as unknown as InputSchema,privateContract.$id);
export const validPrivateCompanionUploadShape = (wire: unknown) => matchesInput(privateSchema,wire);
const captureSchema = inline(captureContract as InputSchema,captureContract.$id);
const mediaSchema = inline(mediaContract as InputSchema,mediaContract.$id);
const turnSchema = inline(turnContract as InputSchema,turnContract.$id);
const messageSchema = inline(messageContract as InputSchema,messageContract.$id);
const noAnswerSchema = inline(messageContract.$defs.NoAnswer as InputSchema,messageContract.$id);
const timestamp: InputSchema = {type:'string',format:'date-time'};
const turnFields = ['question','capture_ids','url','title'] as const;
const turnUploadSchema: InputSchema = {
  type:'object',additionalProperties:false,required:[...turnFields,'turn_id','sent_at'],
  properties:{
    ...Object.fromEntries(turnFields.map(field => [field,turnSchema.properties![field]])),
    tabs:turnSchema.properties!.tabs,turn_id:{$ref:'#/$defs/id'},sent_at:timestamp,
  },
  $defs:{id:inline({$ref:'../v1/common.schema.json#/$defs/WireUuid'},turnContract.$id)},
};

export type HandoffUpload = Pick<HandoffTurnV2,typeof turnFields[number] | 'tabs'> & {turn_id:string;sent_at:string};
export const validCobrowseTimestamp = (wire: unknown): wire is string => matchesInput(timestamp,wire);

const outlineTags = new Set('h1 h2 h3 h4 h5 h6 p ul ol li table thead tbody tr th td a code pre figure figcaption img'.split(' '));
const controlOrBackslash = /[\u0000-\u0020\u007f-\u009f\\]/u;

function safeLink(value: string, relative = false) {
  if (controlOrBackslash.test(value)) return false;
  if (relative && value && !value.startsWith('//') && !/[:&]/u.test(value.split(/[/?#]/u,1)[0])) return true;
  if (!/^https?:\/\//iu.test(value) || !URL.canParse(value)) return false;
  const url = new URL(value);
  return !url.username && !url.password;
}

/** Authenticate the phone's cleaned HTML as an allowlisted, balanced fragment. */
function validOutline(outline: string): boolean {
  const tag = /<(\/?)([a-z][a-z0-9]*)(?:[ \t\n\f\r]+([a-z]+)[ \t\n\f\r]*=[ \t\n\f\r]*(?:"([^"<>]*)"|'([^'<>]*)'|([^\s"'`=<>]+)))?[ \t\n\f\r]*(\/?)>/iy;
  const open: string[] = [];
  for (let start = outline.indexOf('<'); start !== -1; start = outline.indexOf('<',tag.lastIndex)) {
    tag.lastIndex = start;
    const token = tag.exec(outline);
    if (!token) return false;
    const [,closing,name,attribute,doubleQuoted,singleQuoted,unquoted,selfClosing] = token;
    const element = name.toLowerCase();
    const attr = attribute?.toLowerCase();
    if (!outlineTags.has(element)) return false;
    if (closing) {
      if (attr || selfClosing || open.pop() !== element) return false;
      continue;
    }
    if (attr && !(element === 'img' && attr === 'alt') &&
        !(element === 'a' && attr === 'href' && safeLink(doubleQuoted ?? singleQuoted ?? unquoted,true))) return false;
    if (element !== 'img') {
      if (selfClosing) return false;
      open.push(element);
    }
  }
  return open.length === 0;
}

export function validOwnerCapture(wire: unknown): wire is OwnerCaptureV2 & Pick<HandoffTurnV2,'tabs'> {
  if (!matchesInput(captureSchema,wire) || !validateOwnerCaptureSemantics(wire)) return false;
  const {outline,tabs} = wire as OwnerCaptureV2 & Pick<HandoffTurnV2,'tabs'>;
  return companionTabsSemantics(tabs) && (outline === undefined || validOutline(outline));
}

export function validOwnerMessage(wire: unknown): wire is OwnerMessageV2 {
  return matchesInput(messageSchema,wire) && companionTabsSemantics((wire as OwnerMessageV2).tabs);
}

export function validCompanionNoAnswer(wire: unknown): wire is CompanionNoAnswerV2 {
  return matchesInput(noAnswerSchema,wire) && companionTabsSemantics((wire as CompanionNoAnswerV2).tabs);
}

export function validHandoffTurn(wire: unknown): wire is HandoffTurnV2 {
  if (!matchesInput(turnSchema,wire)) return false;
  const {url,tabs} = wire as HandoffTurnV2;
  return (url === '' || safeLink(url)) && companionTabsSemantics(tabs);
}

export function validHandoffUpload(wire: unknown): wire is HandoffUpload {
  if (!matchesInput(turnUploadSchema,wire)) return false;
  const {url,tabs} = wire as HandoffUpload;
  return (url === '' || safeLink(url)) && companionTabsSemantics(tabs);
}

const linkLikeText = /\/\/|\b(?:www\.|https?:|ftp:|blob:|data:|javascript:)/iu;
const displayToken = /[^\s"'‘’“”<>()\[\]{}:,]+/gu;
const relativePathText = /(?:[/\\][\p{L}\p{N}._%+~@-]|[\p{L}\p{N}._%+~@-][/\\])/u;
const relativeQueryText = /\?[\p{L}\p{N}._%+~@$=&-]/u;
const numericRatioText = /^\d+(?:\.\d+)?(?:\/\d+(?:\.\d+)?)+[.;!?]?$/u;
const mediaFilenameText = /[\p{L}\p{N}_%~-]\.(?:aac|ac3|aiff?|alac|amr|asf|avi|flac|flv|isml?|m2ts|m3u8?|m4[asv]|mjpeg|mjpg|mk[av]|mov|mp[234d]|mpe?g|oga|ogg|ogv|opus|srt|ts|vtt|wav|weba|webm|wm[av]|3g[2p])(?![\p{L}\p{N}_-])/iu;

function containsMediaLink(label: string): boolean {
  // A slash-separated token or a query can identify a source without a scheme.
  // Keep numeric labels such as “Part 2/3” and spaced prose such as “Audio / video”.
  const text = label.replace(/%([0-9a-f]{2})/giu,(_encoded,hex) => String.fromCharCode(Number.parseInt(hex,16)));
  if (linkLikeText.test(text) || mediaFilenameText.test(text)) return true;
  for (const [token] of text.matchAll(displayToken)) {
    if (relativeQueryText.test(token) || (relativePathText.test(token) && !numericRatioText.test(token))) return true;
  }
  return false;
}

// The only URL in media metadata identifies an explicit licence document or
// archive details page. A page-supplied URL in another field could be a media source.
function isLicenceLink(kind: string, value: string) {
  if (!safeLink(value)) return false;
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.port || url.search || url.hash) return false;
  if (kind === 'archive_host') {
    return (url.hostname === 'archive.org' && /^\/details\/[a-z0-9_.-]+\/?$/iu.test(url.pathname)) ||
      (url.hostname === 'commons.wikimedia.org' && /^\/wiki\/File:[a-z0-9_%.,'!()@+-]+$/iu.test(url.pathname));
  }
  if (url.hostname !== 'creativecommons.org') return false;
  if (kind === 'cc') {
    return /^\/licenses\/(?:by|by-sa|by-nd|by-nc|by-nc-sa|by-nc-nd)\/(?:1\.0|2\.[05]|3\.0|4\.0)(?:\/[a-z]{2})?(?:\/(?:deed|legalcode)(?:\.[a-z-]+)?)?\/?$/iu.test(url.pathname);
  }
  return kind === 'public_domain' &&
    /^\/publicdomain\/(?:zero|mark)\/1\.0(?:\/(?:deed|legalcode)(?:\.[a-z-]+)?)?\/?$/iu.test(url.pathname);
}

export function validMediaInfo(wire: unknown): wire is MediaInfoV2 {
  return matchesInput(mediaSchema,wire);
}

function safeMediaLabel(label: string | undefined): string | undefined {
  return label !== undefined && !containsMediaLink(label) ? label : undefined;
}

/** Release only safe display data from the closed, signed media projection. */
export function projectMediaInfo(wire: unknown): MediaInfoV2 | null {
  if (!validMediaInfo(wire)) return null;
  return {media:wire.media.map(({element_id,kind,title,duration_s,current_s,source,site_download_links,licence,captions,app_link}) => {
    const safeTitle = safeMediaLabel(title);
    const safeLicenceLabel = safeMediaLabel(licence.label);
    return {
      element_id,kind,source,app_link,
      ...(safeTitle !== undefined && {title:safeTitle}),
      ...(duration_s !== undefined && {duration_s}),
      ...(current_s !== undefined && {current_s}),
      site_download_links:site_download_links.map(({element_id,text}) => ({
        element_id,text:safeMediaLabel(text) ?? 'Site download option',
      })),
      licence:{kind:licence.kind,
        ...(safeLicenceLabel !== undefined && {label:safeLicenceLabel}),
        ...(licence.url !== undefined && isLicenceLink(licence.kind,licence.url) && {url:licence.url}),
      },
      captions:captions.map(({lang,kind}) => ({kind,lang:safeMediaLabel(lang) ?? 'und'})),
    };
  })};
}

/** Private captures have no object-store reference. Reuse all the normal
 * capture checks with a synthetic reference that never leaves this validator. */
export type PrivateCapture = Omit<OwnerCaptureV2,'private'|'image'> & {
  private:true;image?:Omit<OwnerCaptureImageV2,'blob'>;
};

export function validPrivateCapture(wire: unknown): wire is PrivateCapture {
  if (!isObject(wire) || wire.private !== true || typeof wire.url !== 'string' || wire.url.length > 2048) return false;
  const {image,...fields} = wire;
  if (image !== undefined && (!isObject(image) || Object.hasOwn(image,'blob') ||
      image.mime !== 'image/jpeg' || typeof image.bytes !== 'number' || image.bytes > 1_000_000)) return false;
  return validOwnerCapture({...fields,private:false,...(image !== undefined && {image:{...image,blob:'live-only'}})});
}

export function validPrivateHandoffUpload(wire: unknown): wire is HandoffUpload {
  return validHandoffUpload(wire) && wire.title.length <= 300 && wire.url.length <= 2048 &&
    wire.capture_ids.length <= 12 && new Set(wire.capture_ids).size === wire.capture_ids.length;
}
