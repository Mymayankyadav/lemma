export const providers = ['gmail', 'youtube', 'arxiv', 'github'] as const;
export type Provider = typeof providers[number];
export type Config = {queries?: string[]; login?: string};
export type Item = {
  key: string;
  title: string;
  summary: string;
  kind: 'mail' | 'seminar' | 'deadline' | 'web';
  at?: string;
  event?: {date: string; time: string | null};
  url?: string;
  mail?: {sender: string; received: string; important: boolean};
};
export type Fetch = typeof fetch;
type ObjectRow = Record<string, unknown>;

const object = (value: unknown): ObjectRow => value && typeof value === 'object' && !Array.isArray(value) ? value as ObjectRow : {};
const array = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const string = (value: unknown) => typeof value === 'string' ? value : '';
const bounded = (value: string, size: number) => Array.from(value.trim()).slice(0, size).join('');
const dayMs = 86_400_000;
const named: Record<string, string> = {amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' '};
export const gmailScope = 'https://www.googleapis.com/auth/gmail.readonly';

export function isProvider(value: unknown): value is Provider {
  return typeof value === 'string' && providers.some(provider => provider === value);
}

export function normalizeConfig(provider: Provider, input: unknown): Config {
  const config = object(input);
  if (provider === 'gmail') return {};
  if (provider === 'github') {
    const login = string(config.login).trim();
    if (!/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i.test(login)) throw new Error('Enter a valid GitHub username.');
    return {login};
  }
  const values = Array.from(new Set(array(config.queries).map(value => string(value).trim()).filter(Boolean)));
  const max = provider === 'arxiv' ? 5 : 1;
  if (!values.length || values.length > max || values.some(value => value.length > 160)) {
    throw new Error(provider === 'arxiv' ? 'Enter up to five queries of at most 160 characters.' : 'Enter one search query of at most 160 characters.');
  }
  return {queries: values};
}

export function decodeEntities(text: string): string {
  return text.replace(/&(?:#(x[\da-f]{1,6}|\d{1,7})|([a-z]{2,6}));/gi, (entity, numeric, name) => {
    if (name) return named[name.toLowerCase()] ?? entity;
    const point = numeric.startsWith('x') || numeric.startsWith('X') ? parseInt(numeric.slice(1), 16) : Number(numeric);
    return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : ' ';
  });
}

function safeText(text: string, keepLines = false): string {
  return decodeEntities(decodeEntities(text.slice(0, 8000)))
    .replace(/<[^>]*>/g, ' ')
    .replace(/[\p{Cc}\p{Cf}]/gu, char => keepLines && char === '\n' ? '\n' : ' ')
    .replace(keepLines ? /[^\S\n]+/g : /\s+/g, ' ').trim();
}

const months = ['january','february','march','april','may','june','july','august','september','october','november','december'];
const monthPattern = 'Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?';
const dateTimeJoin = String.raw`(?:\s*,\s*|\s+)(?:at\s+)?`;
const isoPattern = String.raw`\b(20\d{2}-\d\d-\d\d)(?:(?:T|${dateTimeJoin})([0-2]?\d:[0-5]\d)(?::[0-5]\d)?(?:\s*(am|pm|a\.m\.|p\.m\.)(?![A-Za-z]))?(Z|[+-]\d\d:\d\d)?)?`;
const writtenPattern = String.raw`\b(?:(${monthPattern})\.?\s+(\d{1,2})|(\d{1,2})\s+(${monthPattern})\.?)(?:,)?\s+(20\d{2})\b(?:${dateTimeJoin}(?:(\d{1,2}):([0-5]\d)(?:\s*(am|pm|a\.m\.|p\.m\.))?|(\d{1,2})\s*(am|pm|a\.m\.|p\.m\.)))?`;

const credentialLabel = String.raw`\b(?:passwords?|pass[\p{Pd} ]?phrases?|otps?|pins?|passcodes?|cvv|cvc|(?:credit|debit) card numbers?|(?:verification|security|confirmation|authentication|authenticator|one[- ]time|log[- ]?in|sign[- ]?in|reset|two[- ]factor|2fa|mfa) codes?)\b`;
const credentialReference = new RegExp(credentialLabel, 'iu');
const labelledCredential = new RegExp(credentialLabel +
  String.raw`(?:[\s:=#-]+(?:code|is|number)\b){0,2}[\s:=#-]*\p{Nd}{3,10}(?!\p{Nd})`, 'giu');
// Date text stays a date even after a value-bearing authentication label.
const challengeDate = String.raw`(?:20\d{2}-\d\d-\d\d|(?:${monthPattern})\.?\s+\d{1,2},?\s+20\d{2}|\d{1,2}\s+(?:${monthPattern})\.?,?\s+20\d{2})(?!\d)`;
// Share boundaries with validation so a reference after a grouped literal
// cannot make the parser reject the real credential that precedes it.
const nonLiteralCredentialWord = String.raw`(?:you|she|her|him|who|this|that|these|those|them|they|here|there|above|below|following|what|which|whom|where|when|whose|your|ours|theirs|from|with|and|the|please|will|use|enter|code|token|number|available|unavailable|valid|invalid|active|inactive|enabled|disabled|pending|ready|required|optional|visible|hidden|stored|encrypted|expired|revoked|rotated|regenerated|renewed|generated|expires?|expiring|changes?|rotates?|displayed|printed|shown|given|sent|received|provided|issued|saved|protected|case[- ]?(?:in)?sensitive)`;
const challengePart = String.raw`[\p{L}\p{Nd}]{2,8}`;
const conditionalIntro = String.raw`(?:when|if|once|as)`;
const requestIntro = String.raw`(?:on|upon)`;
const groupedConnector = String.raw`(?:${conditionalIntro}|${requestIntro}|and|are|at|before|by|for|from|in|is|it|or|the|to|via|we|will|with|may|must|can|could|should|would|has|have|was|were|you|your|which|that|this)`;
const unquotedChallengePart = String.raw`(?!(?:${groupedConnector}|${nonLiteralCredentialWord})(?![\p{L}\p{M}\p{Nd}]))${challengePart}`;
const quotedChallengeGroups = String.raw`(?<=["'“‘«‹][ \t]*)(?:${challengePart}[ \t]+){1,3}${challengePart}(?=[ \t]*["'”’»›])`;
const groupedChallenge = String.raw`(?:${quotedChallengeGroups}|(?:${unquotedChallengePart}[ \t]+){1,3}${unquotedChallengePart})`;
const challengeToken = String.raw`(?<![\p{L}\p{Nd}])(?!(?:${challengeDate}))((?:\p{Nd}[ \p{Pd}−]?){4,9}\p{Nd}|${groupedChallenge}|[\p{L}\p{Nd}._+-]{3,128})(?![\p{L}\p{Nd}])[)"'“”‘’«»‹›]*`;
const codePunctuation = String.raw`[\s:=#\p{Pd}−("'“”‘’«»‹›]*`;
const codeConnector = codePunctuation + String.raw`(?:(?:is|are|as)\b` + codePunctuation + ')?';
const loginEventName = String.raw`(?:sign|log)[\p{Pd} ]?in`;
const authenticationEvent = String.raw`(?:(?:account|new|recent)\s+)?${loginEventName}(?:\s+(?:attempt|request|activity))?`;
const authenticationTarget = String.raw`(?:${authenticationEvent}|account|identity|e-?mail(?:\s+address)?|phone(?:\s+number)?|mobile(?:\s+number)?)`;
const authNamedNoun = String.raw`(?:(?:your|the|this|my|our|an?)\s+)?(?:\p{L}[\p{L}\p{Nd}.'’-]{0,24}\s+){0,2}`;
const authServiceHost = String.raw`(?:[\p{L}\p{Nd}](?:[\p{L}\p{M}\p{Nd}-]{0,61}[\p{L}\p{Nd}])?\.){1,5}\p{L}[\p{L}\p{M}\p{Nd}-]{1,31}\b`;
const authServiceName = String.raw`\p{L}[\p{L}\p{M}\p{Nd}\p{Pd}'’]{0,31}(?:[ \t]+(?!(?:is|are|as|with|in|into|on|via|using|through|within|and|but|or|then|to|for)\b)[\p{L}\p{Nd}][\p{L}\p{M}\p{Nd}\p{Pd}'’]{0,31}){0,3}\b`;
const loginGoal = String.raw`(?:rsvp|(?:re)?register|(?:re)?submit|attend|book|browse|check|choose|claim|complete|continue|download|find|follow|get|go|join|learn|open|pay|read|reply|reserve|return|review|save|see|send|share|start|take|upload|use|verify|view|watch)\b`;
const namedAccountDestination = String.raw`(?:${authServiceName}|${authNamedNoun}(?:account|app|dashboard|portal|profile|site|website|workspace)\b)`;
const authenticationDestination = String.raw`(?:${authServiceHost}|${namedAccountDestination})`;
const spacedAuthenticationDestination = String.raw`(?:${authServiceHost}|(?!(?:${loginGoal}))${namedAccountDestination})`;
const authenticationChannelPhrase = String.raw`\s+(?:in(?:to)?|on|within|via|through|using)\s+${authNamedNoun}(?:app|browser|dashboard|device|field|form|page|phone|portal|screen|site|website|workspace)\b`;
const authenticationChannel = String.raw`(?:${authenticationChannelPhrase})?`;
const loginDestination = String.raw`in(?:to\b(?:\s+${authenticationDestination})?|\s+to\b(?:\s+${spacedAuthenticationDestination})?)?`;
const authenticationLogin = String.raw`(?:sign(?:ing)?|log(?:ging)?)[ \p{Pd}]?${loginDestination}`;
const loginRecipient = String.raw`[ \t]+you[ \t]+(?:back[ \t]+)?${loginDestination}\b(?:[ \t]+automatically\b)?`;
const transitiveLogin = String.raw`(?:automatically[ \t]+)?(?:sign|log)${loginRecipient}`;
const authenticationDeterminer = String.raw`(?:(?:your|the|this|my|our|an?)\s+)?`;
const verificationVerb = String.raw`(?:verif(?:y|ying)|confirm(?:ing)?|validat(?:e|ing)|approv(?:e|ing)|authori[sz](?:e|ing))`;
const authenticationAction = String.raw`(?:${authenticationLogin}|authenticat(?:e|ing)|${verificationVerb}\s+${authenticationDeterminer}${authenticationTarget}|(?:access(?:ing)?|activat(?:e|ing)|recover(?:ing)?|unlock(?:ing)?)\s+${authenticationDeterminer}account|${authenticationTarget}\s+(?:verification|confirmation|authentication|access|activation|recovery))`;
const authenticationPurpose = String.raw`(?:(?:finish|complete|continue|resume)\s+(?:(?:your|the|this)\s+)?)?${authenticationAction}${authenticationChannel}`;
// An action that signs the recipient in needs a bound link or code.
const credentialPurpose = String.raw`(?:${authenticationPurpose}|${transitiveLogin}${authenticationChannel})`;
const instructionClauseStart = String.raw`(?:^|[.!?;\n])\s*`;
// A prior conditional sign-in does not give the following instruction an authentication purpose.
const authenticationInstructionPurpose = String.raw`(?:\b${authenticationPurpose}|${instructionClauseStart}to[ \t]+${transitiveLogin}${authenticationChannel})\b`;
const promptVerb = String.raw`(?:prompted|asked|requested|required|instructed)`;
const requestCondition = String.raw`(?:${conditionalIntro}[ \t]+(?:you(?:[ \t]+(?:are|were)|['’]re)[ \t]+)?${promptVerb}|${requestIntro}[ \t]+(?:request|being[ \t]+${promptVerb}))\b`;
const conditionalValue = String.raw`(?:${requestCondition}|\(${requestCondition}\))`;
const valuePurposePrefix = String.raw`${authenticationChannel}(?:(?:[ \t]+|[ \t]*,[ \t]*)${conditionalValue}${authenticationChannel})?`;
const codeDeterminer = String.raw`(?:your|the|this)\s+`;
const codeLifetime = String.raw`(?:(?:temporary|single[\p{Pd} ]use|one[\p{Pd} ]time)\s+)?`;
const credentialCount = String.raw`(?:(?:\p{Nd}{1,2}|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)[ \t\p{Pd}−]?(?:digits?|characters?|letters?)\s+)?`;
// Authentication numbers need an explicit purpose; a booking confirmation
// number or an ordinary reference number alone is not a sign-in challenge.
const authenticationFactor = String.raw`(?:(?:2|two|multi)[\p{Pd} ]?(?:step|factor)|2fa|mfa)`;
const authenticationNumberPurpose = String.raw`(?:verification|security|authenticat(?:ion|or)|authori[sz]ation)`;
const authenticationCodePurpose = String.raw`${authenticationNumberPurpose}|confirmation|access|recovery|activation|reset`;
const factorQualified = String.raw`${authenticationFactor}(?:\s+(?:${authenticationCodePurpose}))?`;
const accountOrLoginPurpose = String.raw`account\s+(?:access|recovery|activation|verification)|(?:sign|log)[\p{Pd} ]?in(?:\s+(?:${authenticationCodePurpose}))?`;
const authenticationTokenPurpose = String.raw`${authenticationNumberPurpose}|${factorQualified}|${accountOrLoginPurpose}|access|refresh|bearer|session|oauth(?:\s*2(?:\.0)?)?|(?:password\s+)?reset|recovery|activation`;
const namedCodeNoun = String.raw`${codeLifetime}${credentialCount}(?:(?:${authenticationCodePurpose}|${factorQualified}|${accountOrLoginPurpose})\s+codes?|(?:${authenticationNumberPurpose}|${factorQualified}|${accountOrLoginPurpose})\s+numbers?|(?:${authenticationTokenPurpose})\s+tokens?)\b`;
const bareCodeNoun = String.raw`${codeLifetime}${credentialCount}codes?\b`;
const bareTokenNoun = String.raw`${codeLifetime}${credentialCount}tokens?\b`;
const codeNoun = String.raw`(?:${namedCodeNoun}|${bareCodeNoun})`;
const valueLocator = String.raw`(?:(?:shown|listed|provided|given|displayed|printed|appears?)[ \t]+)?(?:here|below|above|as[ \t]+follows)\b`;
const valueLocatorSentenceSeparator = String.raw`[ \t]*[.!?](?=[ \t\n])`;
const valueLocatorSeparator = String.raw`(?:${valueLocatorSentenceSeparator}|(?=[ \t]*(?:[:=]|\n|(?!-)[\p{Pd}−]|-(?=[ \t]))|[ \t]+(?:is|are|as)\b))`;
const valueConnector = String.raw`(?:${codeConnector}${valueLocator}${valueLocatorSeparator}${codeConnector}|${codeConnector})`;
const challengeLabelPrefix = String.raw`(?:${codeDeterminer})?(?:following\s+)?`;
const challengeDescriptor = String.raw`${challengeLabelPrefix}(?:(?:${codeNoun}|${bareTokenNoun})${valueConnector}|${codeConnector})`;
const instructionObligation = String.raw`(?:(?:need|have|ought)[ \t]+to|be[ \t]+(?:${promptVerb}|expected)[ \t]+to)`;
const instructionActor = String.raw`you(?:[ \t]+(?:must|should|can|could|(?:will|may|might)(?:[ \t]+${instructionObligation})?|(?:need|have|ought)[ \t]+to|(?:are|were)[ \t]+(?:${promptVerb}|expected)[ \t]+to)|[\x27’]ll(?:[ \t]+${instructionObligation})?|[\x27’]re[ \t]+(?:${promptVerb}|expected)[ \t]+to)`;
const instructionPrelude = String.raw`(?:(?:please|kindly)[ \t]+)?(?:${instructionActor}[ \t]+)?(?:(?:please|kindly|first|simply|just)[ \t]+)?`;
const pasteEntryVerb = String.raw`past(?:e|ing)(?:[ \t]+in)?`;
const clipboardDash = String.raw`[ \t]*[\p{Pd}−][ \t]*`;
const clipboardLink = String.raw`(?:[ \t]+(?:and[ \t]+)?(?:then[ \t]+)?|[ \t]*[&/+][ \t]*|${clipboardDash}(?:and${clipboardDash})?)`;
const clipboardEntryVerb = String.raw`(?:cop(?:y|ying)(?:${clipboardLink}${pasteEntryVerb})?|${pasteEntryVerb})`;
const extendedEntryVerb = String.raw`(?:${clipboardEntryVerb}|(?:key(?:ing)?|typ(?:e|ing)|enter(?:ing)?|put(?:ting)?|fill(?:ing)?)[ \t]+in|submit(?:ting)?|insert(?:ing)?)`;
const directEntryVerb = String.raw`(?:enter(?:ing)?|us(?:e|ing)|typ(?:e|ing)|provid(?:e|ing)|input(?:ting)?)`;
const directChallengeInstruction = directEntryVerb + String.raw`\s+` + challengeDescriptor;
// Clipboard and phrasal entry verbs need an authentication purpose or subject;
// keep neutral catalogue instructions outside the standalone-number fallback.
const challengeInstruction = instructionPrelude + String.raw`(?:${extendedEntryVerb}|${directEntryVerb})\s+` + challengeDescriptor;
const valueToPurpose = String.raw`${valuePurposePrefix}\s+(?:to|for)\s+`;
const instructedChallenge = new RegExp(String.raw`\b` + challengeInstruction +
  challengeToken + valueToPurpose + credentialPurpose + String.raw`\b`, 'dgiu');
const purposeToInstruction = String.raw`(?:\s*[:,\p{Pd}−]\s*|\s+)(?:by\s+)?`;
const purposeThenChallenge = new RegExp(authenticationInstructionPurpose +
  purposeToInstruction + challengeInstruction + challengeToken, 'dgiu');
const challengeWith = new RegExp(String.raw`\b` + credentialPurpose + String.raw`\s+with\s+` + challengeDescriptor + challengeToken, 'dgiu');
const codeHead = String.raw`(?:^|[.!?;\n]\s*|\b${codeDeterminer}|\b(?:enter|use|type|provide|input)\s+${challengeLabelPrefix})`;
const codeQualification = String.raw`${valueToPurpose}${credentialPurpose}\b`;
const qualifiedCode = String.raw`(?:${codeQualification})?`;
const credentialPhrase = String.raw`(?:${codeNoun}${qualifiedCode}|${bareTokenNoun}${codeQualification})`;
const qualifiedEntryCode = String.raw`\b${instructionPrelude}${extendedEntryVerb}\s+${challengeLabelPrefix}(?:${bareCodeNoun}|${bareTokenNoun})${codeQualification}`;
const genericCode = new RegExp(String.raw`(?:${codeHead}${credentialPhrase}|\b${namedCodeNoun}${qualifiedCode}|${qualifiedEntryCode})` + valueConnector + challengeToken, 'dgiu');
const codeBeforeLabel = new RegExp(challengeToken + codeConnector + codeDeterminer + credentialPhrase, 'dgiu');
const leadingChallenge = new RegExp(String.raw`^\s*` + challengeInstruction + challengeToken, 'diu');
const standaloneChallenge = new RegExp(String.raw`^\s*(?:please\s+)?` + directChallengeInstruction + challengeToken, 'diu');
const authenticationSubject = new RegExp(String.raw`^(?:please\s+)?` + credentialPurpose +
  String.raw`(?:\s+(?:required|request|confirmation|challenge))?[.!]?\s*$`, 'iu');
const credentialSubject = new RegExp(String.raw`^(?:${codeDeterminer})?${namedCodeNoun}${qualifiedCode}${codeConnector}(?:${valueLocator}${codePunctuation})?$`, 'iu');
const bareCredentialValue = new RegExp(String.raw`^\s*(?:\([ \t]*)?["'“‘«‹]?[ \t]*` + challengeToken + String.raw`(?=[\s.!?;,]|$)`, 'diu');
const credentialNounReference = new RegExp(String.raw`\b(?:${codeNoun}|${bareTokenNoun})`, 'iu');
const nonLiteralCredential = new RegExp(`^${nonLiteralCredentialWord}$`, 'iu');
const authenticationMethod = /^(?:(?:first|last|full|given|family) name|e-?mail address|date of birth|(?:school|work|personal|company|university) (?:account|profile|login)|(?:hardware|security|access) key|(?:text|sms|push) message|(?:video|voice|phone) call|(?:email|phone|device) verification|(?:two|2)[- ]factor authentication|(?:mobile|authenticator|browser|2fa|mfa) app|account|profile|phone|mobile|e-?mail|sms|(?:(?:trusted|registered) )?device|tablet|(?:access|security) card|passwordless|computer|browser|app|link|passkey|security[- ]?key|authenticator|biometrics?|fingerprint|single[- ]?sign[- ]?on|sso|saml|oauth|oidc|webauthn|google|apple|microsoft|github|facebook|touch[- ]?id|face[- ]?id|credentials?|user[ -]?name)(?:[ \t]+(?:details|instructions?|settings|name|id|identifier))?$/iu;
const referenceDeterminer = /\b(?:your|my|our|their|its|the|this|that|an?)\s*$/iu;
const quoteBeforeValue = /["'“‘«‹][ \t]*$/u;
const reverseLabelSeparator = /^[ \t]*(?:[=:\p{Pd}−]|(?:is|are|as)\b)/iu;
const valueContinuation = /^[\t ]*(?:$|[,.!?;()\n]|before[\t ]+(?:(?:(?:the|your|this)[\t ]+)?(?:code|token|timer|session|window)|it)[\t ]+(?:expires?|ends?|runs[\t ]+out)\b|(?:(?:and|which)\s+)?(?:expires?|will\s+expire|valid\s+(?:only\s+)?for)\b)/iu;
const promptAfterValue = new RegExp(String.raw`^[ \t]*${conditionalValue}${authenticationChannel}(?=[ \t]*(?:[,.!?:;()\n]|$)|\s+(?:to|for)\s+${credentialPurpose}\b)`, 'iu');
const valueChannel = new RegExp('^' + authenticationChannelPhrase + String.raw`(?=[ \t]*(?:[.!?;\n]|$))`, 'iu');
// An explicit locator can bind the next sentence to a value, but ordinary
// follow-on instructions and authentication methods remain references.
const sentenceAfterValueLocator = new RegExp(String.raw`${valueLocator}${valueLocatorSentenceSeparator}${codeConnector}$`, 'iu');
const locatorSentenceReference = new RegExp(String.raw`^(?:${loginGoal}|(?:do|does|did)[ \t]+not|details|instructions?|notes?|reminders?)(?=[ \t]|$)`, 'iu');
type CredentialValuePosition = 'clause' | 'before-purpose' | 'before-label';
// Bind literals to their instruction or label; case and digit content do not
// decide whether a sign-in value is private. References and methods stay useful.
function literalCredentialValue(text: string, match: RegExpMatchArray, position: CredentialValuePosition, namedSubject = false): boolean {
  const range = match.indices?.[1];
  if (!range) return false;
  const [start, end] = range, raw = match[1];
  const value = raw.replace(/\.+$/, '');
  if (!/[\p{L}\p{Nd}]/u.test(value)) return false;
  const prefix = text.slice(match.index, start), tail = text.slice(end).replace(/^[ \t]*["'”’»›]+/, '');
  const labelled = namedSubject || position === 'before-label' || credentialNounReference.test(prefix);
  const quoted = quoteBeforeValue.test(prefix) && /^[ \t]*["'”’»›]/u.test(text.slice(end));
  if (!quoted && value.split(/[ \t]+/u).some(part => nonLiteralCredential.test(part))) return false;
  if (!quoted && sentenceAfterValueLocator.test(prefix) && (authenticationMethod.test(value) || locatorSentenceReference.test(value))) return false;
  if (!quoted && !labelled && (referenceDeterminer.test(prefix) || authenticationMethod.test(value))) return false;
  if (/\p{Nd}/u.test(value)) return true;
  if (position === 'before-label' && !quoted) return reverseLabelSeparator.test(tail);
  return quoted || position !== 'clause' || /\.$/u.test(raw) || valueContinuation.test(tail) || promptAfterValue.test(tail) || valueChannel.test(tail);
}
// The full matchers bind a value to its surrounding grammar. Check their
// required words first so ordinary subjects and previews do not compile and
// run all of the large Unicode expressions in a cold Edge worker.
const credentialNounCue = /(?:codes?|tokens?|numbers?)\b/iu;
const signInWords = String.raw`\b(?:sign(?:ing)?|log(?:ging)?)[ \p{Pd}]?in(?:to)?\b`;
const signInCue = new RegExp(signInWords, 'iu');
const authenticationCue = new RegExp(signInWords +
  String.raw`|\b(?:authenticat|verif|confirm|validat|approv|authori[sz]|access|activat|recover|unlock|(?:sign|log)[ \t]+you\b)`, 'iu');
const directChallengeCue = new RegExp('^\\s*(?:please\\s+)?' + directEntryVerb + '\\s+', 'iu');
const credentialMatchers = [
  [credentialNounCue, genericCode, 'clause'], [credentialNounCue, codeBeforeLabel, 'before-label'],
  [authenticationCue, instructedChallenge, 'before-purpose'], [authenticationCue, purposeThenChallenge, 'clause'],
  [authenticationCue, challengeWith, 'clause'],
] as const;
const instructionClauseEnd = String.raw`(?=[ \t]*(?:[.!?;\n]|,[ \t]*(?:then|and)\b|$))`;
// A purpose-only subject binds a complete literal value or a direct value continuation.
const previewValueReference = String.raw`(?:this|the|your)[ \t]+(?:code|token)\b`;
const bareSubjectExpiry = String.raw`(?:(?:(?:it\b|${previewValueReference})[ \t]+)?(?:expires?|will[ \t]+expire)\b|(?:is[ \t]+)?valid[ \t]+(?:only[ \t]+)?for\b)`;
const bareSubjectUse = String.raw`${instructionPrelude}(?:${extendedEntryVerb}|${directEntryVerb})[ \t]+(?:(?:it\b|${previewValueReference})${authenticationChannel}[ \t]+to[ \t]+(?:continue|${credentialPurpose})\b|${previewValueReference})${instructionClauseEnd}`;
const bareSubjectValueTail = new RegExp(String.raw`^(?:[ \t]*[.!?]?[ \t]*$|[ \t]*(?:[.!?;\p{Pd}−][ \t\n]*|\s+)(?:${bareSubjectExpiry}|${bareSubjectUse}))`, 'iu');
const bareSubjectReference = /^(?:hello|welcome|thanks?|try again|windows hello|(?:security|account|access|sign-in|login) (?:alert|notice|update|help|instructions?)|session (?:complete|ended|expired|timed out)|approved|confirmed|denied|verified|completed|rejected|updated|status updated|no action (?:needed|required))$/iu;
function hasSubjectChallenge(subject: string, snippet: string) {
  const named = credentialNounCue.test(subject) && credentialSubject.test(subject);
  if (!named && !(authenticationCue.test(subject) && authenticationSubject.test(subject))) return false;
  const instruction = leadingChallenge.exec(snippet);
  if (instruction) return literalCredentialValue(snippet, instruction, 'clause');
  const bare = bareCredentialValue.exec(snippet);
  if (!bare) return false;
  if (!named) {
    const value = bare[1].replace(/\.+$/u, '');
    const tail = snippet.slice(bare[0].length);
    if (!bareSubjectValueTail.test(tail) ||
        authenticationMethod.test(value) || locatorSentenceReference.test(value) || bareSubjectReference.test(value) ||
        calendarPreviewReference.test(value)) return false;
  }
  return literalCredentialValue(snippet, bare, 'clause', named);
}

// “The request” refers back to an adjacent, explicit sign-in attempt or request.
const requestDevice = String.raw`(?:another[ \t]+|${authenticationDeterminer}(?:(?:new|different|unknown|unfamiliar|unrecogni[sz]ed)[ \t]+)?)(?:device|browser)\b`;
const attemptedLogin = String.raw`(?:tried|attempted|(?:is|was)[ \t]+(?:trying|attempting))[ \t]+(?:to[ \t]+${authenticationLogin}|(?:signing|logging)[ \t]+${loginDestination})\b`;
const deviceLoginAttempt = String.raw`(?:${requestDevice}|someone|somebody)[ \t]+(?:just[ \t]+)?${attemptedLogin}`;
const reportedLoginRequest = String.raw`(?:(?:we[ \t]+(?:detected|noticed|received|blocked)[ \t]+)?${authenticationDeterminer}(?:(?:new|recent|unrecogni[sz]ed|unfamiliar)[ \t]+)?(?:${loginEventName}[ \t]+(?:request|attempt)|(?:request|attempt)[ \t]+to[ \t]+${authenticationLogin})\b(?:[ \t]+(?:was[ \t]+)?(?:detected|blocked))?(?:[ \t]+from[ \t]+${requestDevice})?)`;
const authRequestNotice = String.raw`(?:security[ \t]+alert[ \t]*[:\p{Pd}−][ \t]*)?(?:${deviceLoginAttempt}|${reportedLoginRequest})`;
const recognisedRequestCondition = String.raw`if[ \t]+(?:this|that|it)[ \t]+(?:was|is)[ \t]+you\b`;
const precedingAuthRequest = new RegExp(String.raw`${instructionClauseStart}${authRequestNotice}[ \t]*(?:[.!?;:\p{Pd}−](?=[ \t\n])|\n|,(?=[ \t\n]*${recognisedRequestCondition}))\s*`, 'giu');
const authRequestSubject = new RegExp(String.raw`^[ \t]*${authRequestNotice}[ \t]*[:.!?]?[ \t]*$`, 'iu');
const requestApproval = String.raw`${verificationVerb}[ \t]+(?:the|this|that|your)[ \t]+(?:request|attempt)\b`;
const approvalChallengeStart = String.raw`^\s*(?:${recognisedRequestCondition}(?:[ \t]*[,:\p{Pd}−][ \t\n]*|[ \t\n]+))?`;
const valueThenRequestApproval = new RegExp(String.raw`${approvalChallengeStart}${challengeInstruction}${challengeToken}${valueToPurpose}${requestApproval}${authenticationChannel}${instructionClauseEnd}`, 'diu');
const approvalValueConnector = String.raw`(?=[ \t]*(?:[:=\p{Pd}−]|(?:is|are|as)\b|${valueLocator}${valueLocatorSeparator}))${valueConnector}`;
const approvalCodeLabel = String.raw`(?:${instructionPrelude}(?:${extendedEntryVerb}|${directEntryVerb})\s+)?${challengeLabelPrefix}(?:${codeNoun}|${bareTokenNoun})${valueToPurpose}${requestApproval}${approvalValueConnector}`;
const requestApprovalThenValue = new RegExp(String.raw`${approvalChallengeStart}(?:to[ \t]+${requestApproval}${purposeToInstruction}${challengeInstruction}|${requestApproval}[ \t]+with[ \t]+${challengeDescriptor}|${approvalCodeLabel})${challengeToken}`, 'diu');
const ordinaryRequestDomain = String.raw`(?:library|calendar|course|class|campus|catalogue|archive|reading|workshop|meeting|seminar)`;
const ordinaryRequestRecord = String.raw`(?:enrol(?:l)?ment|hold|booking|reservation|registration|attendance)`;
const ordinaryRequestReference = String.raw`(?:(?:${ordinaryRequestDomain}[ \t]+){1,2}(?:${ordinaryRequestRecord}[ \t]+)?|${ordinaryRequestRecord}[ \t]+)(?:reference|id|identifier|number|code|record)\b`;
const annotatedOrdinaryValue = new RegExp(String.raw`^[ \t]*(?:[,(][ \t]*|[.!?][ \t\n]+(?:this|that|it)[ \t]+(?:is|was)[ \t]+)${authenticationDeterminer}${ordinaryRequestReference}`, 'iu');
function hasRequestApprovalValue(text: string) {
  const instructed = valueThenRequestApproval.exec(text);
  if (instructed && literalCredentialValue(text, instructed, 'before-purpose')) return true;
  const value = requestApprovalThenValue.exec(text);
  if (!value) return false;
  const tail = text.slice(value[0].length);
  const endsInPeriod = value[1].endsWith('.');
  if (annotatedOrdinaryValue.test(endsInPeriod ? '.' + tail : tail)) return false;
  return (endsInPeriod || valueContinuation.test(tail) || valueChannel.test(tail)) &&
    literalCredentialValue(text, value, 'clause');
}
function hasAuthRequestApproval(text: string) {
  for (const notice of text.matchAll(precedingAuthRequest)) {
    if (hasRequestApprovalValue(text.slice(notice.index + notice[0].length))) return true;
  }
  return false;
}
const linkWord = String.raw`(?:links?|urls?)\b`;
const linkNounBase = String.raw`${authenticationDeterminer}(?:(?:following|secure|personal)[ \t]+){0,2}${linkWord}`;
const linkLocator = String.raw`[ \t]+${valueLocator}`;
const linkNoun = String.raw`${linkNounBase}(?:${linkLocator})?`;
const namedAuthLink = String.raw`${codeLifetime}(?:personal[ \t]+)?(?:magic|one[\p{Pd} ]time|${accountOrLoginPurpose}|(?:e-?mail|phone)\s+verification|verification|authentication|authori[sz]ation|(?:password\s+)?reset)\s+${linkWord}`;
const linkPurpose = String.raw`${valuePurposePrefix}[ \t]+(?:to|for)[ \t]+${credentialPurpose}\b`;
const qualifiedAuthLink = String.raw`${linkNoun}${linkPurpose}`;
const locatedAuthLink = String.raw`${linkNounBase}${linkLocator}${linkPurpose}`;
const authenticationLinkLabel = String.raw`(?:${namedAuthLink}${qualifiedCode}|${qualifiedAuthLink})`;
const linkLoginEffect = String.raw`${linkNoun}[ \t]+(?:(?:will|can|may|should)[ \t]+${transitiveLogin}|(?:automatically[ \t]+)?(?:sign|log)s${loginRecipient})${authenticationChannel}\b`;
const linkInstruction = String.raw`${instructionPrelude}(?:click(?:[ \t]+on)?|follow|open|${clipboardEntryVerb}|tap(?:[ \t]+on)?|use|visit|go[ \t]+to)[ \t]+`;
const linkValueStart = String.raw`(?:\n[ \t]*){0,2}[<(\["'“‘«‹]*[ \t]*`;
const linkConnector = String.raw`[ \t]*(?:(?:is|are)\b[ \t]*)?(?:${valueLocator}[ \t]*(?:[.!?][ \t]*)?)?(?:[:=\p{Pd}−][ \t]*)?${linkValueStart}`;
const linkSentenceConnector = String.raw`[ \t]*[.!?](?=[ \t\n])[ \t]*${linkValueStart}`;
const authLinkCue = String.raw`[ \t]+(?:here|at|with|via|using)\b`;
const instructedLinkValue = String.raw`${linkInstruction}(?:(?:${linkNoun})?${linkConnector}|${linkNoun}${linkSentenceConnector})`;
const httpLinkValue = String.raw`(https?:\/\/[^\s<>()\[\]{}"'“”‘’«»‹›]+)`;
const afterLinkValue = String.raw`(?<![.!?;])[>)\]"'”’»›]*`;
// A sign-in URL can carry its bearer value in any URL component. Require
// a direct instruction/label binding, not an unrelated RSVP reminder.
const linkInSecurityText = [
  new RegExp(String.raw`(?:\b${authenticationLinkLabel}${linkConnector}|\b${locatedAuthLink}${linkSentenceConnector}|${instructionClauseStart}${linkInstruction}${authenticationDeterminer}${authenticationLinkLabel}${linkSentenceConnector})${httpLinkValue}`, 'giu'),
  new RegExp(String.raw`\b${authenticationPurpose}\b(?:(?:[ \t]*[:=\p{Pd}−]|${authLinkCue}(?:[ \t]+${linkNoun})?)${linkConnector}|${authLinkCue}[ \t]+${linkNoun}${linkSentenceConnector})${httpLinkValue}`, 'giu'),
  new RegExp(String.raw`${authenticationInstructionPurpose}[ \t]*(?:[,:\p{Pd}−][ \t]*|[ \t]+)${instructedLinkValue}${httpLinkValue}`, 'giu'),
  new RegExp(String.raw`\b${linkLoginEffect}(?:${linkConnector}|${linkSentenceConnector})${httpLinkValue}`, 'giu'),
  new RegExp(String.raw`\b${instructedLinkValue}${httpLinkValue}${afterLinkValue}${linkPurpose}`, 'giu'),
  new RegExp(String.raw`${httpLinkValue}${afterLinkValue}(?:[ \t]*[:=,\p{Pd}−(][ \t]*|[ \t]+is[ \t]+)${authenticationDeterminer}${namedAuthLink}`, 'giu'),
];
const linkDeliveryVerb = String.raw`(?:sent|emailed|issued|delivered)`;
const linkDeliveryPrefix = String.raw`(?:we(?:['’]ve|[ \t]+have)?[ \t]+${linkDeliveryVerb}[ \t]+(?:you[ \t]+)?|(?:here(?:['’]s|[ \t]+is)|below[ \t]+is)[ \t]+)`;
const linkDeliverySuffix = String.raw`[ \t]+(?:(?:(?:is|are)[ \t]+(?:now[ \t]+)?)?ready(?:[ \t]+to[ \t]+use)?|(?:is|are)[ \t]+(?:now[ \t]+)?(?:here|below|available)|(?:(?:has|have)[ \t]+been[ \t]+|(?:was|were)[ \t]+)?${linkDeliveryVerb})`;
const authenticationLinkSubject = new RegExp(String.raw`^[ \t]*(?:(?:${linkInstruction}|${linkDeliveryPrefix})?${authenticationDeterminer}${authenticationLinkLabel}(?:${linkLocator}|${linkDeliverySuffix})?|${linkLoginEffect})[ \t]*[:.!?]?[ \t]*$`, 'iu');
// An exact authentication subject binds a leading URL or explicit link
// directive even with trailing prose; reading and reference prefixes do not.
const subjectBoundLeadingUrl = new RegExp(String.raw`^[ \t]*(?:${linkInstruction}${linkNoun}(?:${linkConnector}|${linkSentenceConnector})|${linkConnector})${httpLinkValue}`, 'iu');
const subjectBoundAuthUrl = new RegExp(String.raw`^[ \t]*(?:${instructedLinkValue}|${linkConnector})${httpLinkValue}[>)\]"'”’»›]*[ \t]*(?:(?:[.!?][ \t]*)?$|[.!?]?\s+(?:(?:this|the|your)\s+link|it)\s+(?:will\s+)?expires?\b)`, 'iu');
function isHttpLink(value: string) {
  try {return !!new URL(value.replace(/[.,!?;]+$/, '')).hostname;}
  catch {return false;}
}
const httpLinkCue = /https?:\/\//iu;
const linkNounCue = /(?:links?|urls?)\b/iu;
const hasAuthLink = (text: string) => httpLinkCue.test(text) &&
  (linkNounCue.test(text) || authenticationCue.test(text)) &&
  linkInSecurityText.some(pattern => [...text.matchAll(pattern)].some(match => isHttpLink(match[1])));
function hasSubjectAuthLink(subject: string, snippet: string) {
  if (!httpLinkCue.test(snippet)) return false;
  if (!(authenticationCue.test(subject) && authenticationSubject.test(subject)) &&
      !(linkNounCue.test(subject) && authenticationLinkSubject.test(subject))) return false;
  const match = subjectBoundLeadingUrl.exec(snippet) ?? subjectBoundAuthUrl.exec(snippet);
  return !!match && isHttpLink(match[1]);
}
function securityMessage(text: string) {
  if (credentialReference.test(text)) return true;
  // A course identifier and a separate RSVP sign-in reminder are unrelated.
  // Bind an unlabelled token to its own authentication instruction instead.
  const leading = directChallengeCue.test(text) && standaloneChallenge.exec(text);
  const standaloneNumber = leading && /^\p{Nd}{5,10}$/u.test(leading[1].replace(/\.+$/, '')) &&
    /^[.!]?\s*$/.test(text.slice(leading[0].length));
  return !!standaloneNumber || hasAuthLink(text) || (signInCue.test(text) && hasAuthRequestApproval(text)) ||
    credentialMatchers.some(([cue, pattern, position]) => cue.test(text) &&
      [...text.matchAll(pattern)].some(match => literalCredentialValue(text, match, position)));
}
const calendarTransition = String.raw`(?:\s+|,\s*)(?:(?:on|by|before|when\s*:|date\s*:)\s+)?(?:${isoPattern}|${writtenPattern})`;
const calendarLabel = String.raw`(?:(?:the|your|our)\s+)?(?:deadline|seminar|event|when|calendar|date|meeting|workshop|submit by)\b`;
const previewDay = String.raw`(?:0?[1-9]|[12]\d|3[01])`;
const shortPreviewDate = String.raw`(?:(?:${monthPattern})\.?[ \t]+(?:${previewDay}|20\d{2})|${previewDay}[ \t]+(?:${monthPattern})\.?|20\d{2}-(?:0[1-9]|1[0-2]))`;
const weekdayName = String.raw`(?:Mon(?:day)?|Tue(?:s(?:day)?)?|Wed(?:nesday)?|Thu(?:rs(?:day)?)?|Fri(?:day)?|Sat(?:urday)?|Sun(?:day)?)`;
const relativePreviewDate = String.raw`(?:(?:(?:this|next|last)[ \t]+)?${weekdayName}\.?(?:[ \t]+${previewDay})?|today|tomorrow|yesterday|tonight)(?:[ \t]+(?:morning|afternoon|evening|night))?`;
const calendarPreviewReference = new RegExp(String.raw`^(?:(?:20\d{2}[ \t]+)?${calendarLabel}|(?:room|class|course|library|venue|group)(?:[ \t]|$)|(?:${shortPreviewDate}|${relativePreviewDate}|${monthPattern}\.?)$)`, 'iu');
const addressEnd = String.raw`(?=$|;|\n\s*\n|[.!?]\s*${calendarLabel}|\n\s*${calendarLabel}|${calendarTransition})`;
const addressLabel = String.raw`\b(?:(?:(?:shipping|delivery|billing|mailing|postal|street) )?address|ship(?:ping)? to|deliver(?:y)? to)\s*(?::|=|\p{Pd}|−|\bis\b)\s*`;
const unitAddress = String.raw`\b(?:flat|apartment|apt|suite|unit|room|floor|house|plot|building|bldg|block)(?!\p{L})\.?\s*(?:no\.?\s*|[#:-]\s*)?(?=[\p{L}\p{Nd}/-]*\p{Nd})[\p{L}\p{Nd}/-]{1,16}\b`;
const civicNumber = String.raw`\p{Nd}{1,6}\p{L}?(?:[/\p{Pd}−]\p{Nd}{1,6}\p{L}?)?`;
const streetSuffix = String.raw`(?:Street|St|Road|Rd|Avenue|Ave|Lane|Ln|Drive|Dr|Boulevard|Blvd|Court|Ct|Way|Place|Pl|Square|Sq|Close|Crescent|Cres|Parkway|Pkwy|Terrace|Ter|Walk|Cross|Circle|Alley|Mews|Quay|Row|Highway|Gardens?|Gdns?)`;
const streetPrefix = String.raw`(?:Rue|Avenue|Boulevard|Chemin|Route|Allée|Ruelle|Calle|Avenida|Camino|Rua|Estrada|Via|Viale|Piazza|Ulica)`;
const streetAddress = String.raw`(?<![\p{L}\p{Nd}])${civicNumber}[\s,]+(?:[\p{L}\p{Nd}][\p{L}\p{Nd}.'’-]*\s+){1,6}${streetSuffix}\b\.?`;
const prefixedStreet = String.raw`(?<![\p{L}\p{Nd}])${civicNumber}[\s,]+${streetPrefix}\s+(?=\p{L})`;
// Street-first forms must not cross a sentence or consume a seminar date
// as the civic number in an ordinary instruction such as "Take Route 24".
const namedStreetWord = String.raw`(?!(?:${isoPattern}|${writtenPattern}))\p{L}[\p{L}\p{M}\p{Nd}'’-]*`;
const streetName = String.raw`(?:${namedStreetWord}[ \t]+){1,6}`;
const prefixStreetName = String.raw`${streetPrefix}[ \t]+${streetName}`;
const suffixStreetName = String.raw`${streetName}${streetSuffix}\b\.?[ \t]+`;
const attachedStreetName = String.raw`\p{L}[\p{L}\p{M}.'’-]*(?:straße|strasse|gasse|weg|platz|allee)\b[ \t]+`;
const numberAfterStreet = String.raw`(?<![\p{L}\p{Nd}])(?:${prefixStreetName}|${suffixStreetName}|${attachedStreetName})(?:n(?:o\.?|[º°])\s*|#\s*)?${civicNumber}(?![\p{L}\p{Nd}/\p{Pd}−])(?=[ \t]*(?:[,;\n]|[.!?](?:\s|$)|$)|${calendarTransition})`;
const postBox = String.raw`\b(?:P\.?\s*O\.?|Post\s+Office)\s+Box\s+[\p{L}\p{Nd}-]+\b`;
const deliveryDestination = String.raw`\b(?:(?:deliver(?:ed|ing|y)?|ship(?:ped|ping)?|sent|mail(?:ed|ing)?|return(?:ed|ing)?|head(?:ed|ing)?|en[- ]route|on\s+(?:its|the)\s+way)\s+to|bound\s+for)\b\s*(?::|=)?\s*`;
const deliveryAddress = String.raw`${deliveryDestination}(?=${unitAddress}|${postBox}|${civicNumber}[\s,]+\p{L})`;
const buildingCode = String.raw`\p{L}{1,4}[ \t]*(?:[/\p{Pd}−][ \t]*)?\p{Nd}{1,6}\p{L}?(?:[/\p{Pd}−]\p{Nd}{1,6}\p{L}?)?(?![\p{L}\p{Nd}/\p{Pd}−])`;
const mixedPostCode = String.raw`\p{L}{1,3}\p{Nd}{1,2}\p{L}?[ \t]+\p{Nd}\p{L}{2,3}\b`;
const postCode = String.raw`(?:\p{Nd}{4,6}\b|${mixedPostCode})`;
const locality = String.raw`(?!(?:${isoPattern}|${writtenPattern}))\p{L}[^,;.!?\n]{0,64}`;
const postalLocalities = String.raw`${locality}(?:,[ \t]*${locality}){0,2}[ \t]+`;
const postalEnd = String.raw`(?=[ \t]*(?:[,;.!?\n]|$)|${calendarTransition})`;
const postalContinuation = String.raw`(?=[ \t]*(?:,[ \t]*|[ \t]+)${postalLocalities}${postCode}${postalEnd})`;
const addressName = String.raw`${namedStreetWord}(?:[ \t]+${namedStreetWord}){0,5}?`;
const numberedPostal = String.raw`(?<![\p{L}\p{Nd}/\p{Pd}−])${civicNumber}[ \t]+${addressName}(?=(?:[ \t]*[,\n][ \t]*${postalLocalities}${postCode}|[ \t]+${postalLocalities}${mixedPostCode})${postalEnd})`;
// A building identifier also needs a location cue and postal continuation;
// course, room and transport identifiers alone are not postal addresses.
const contextualBuilding = String.raw`(?:${deliveryDestination}|\bat\s+)${buildingCode}${postalContinuation}`;
// A location cue with a civic address needs no known suffix or postcode.
// Inferred "at" cues also exclude ordinary time and measurement phrases.
const venueEventWord = String.raw`[\p{L}\p{Nd}][\p{L}\p{M}\p{Nd}'’\p{Pd}]{0,29}`;
const venueEventKind = String.raw`(?:(?:appointment|colloquium|conference|event|lecture|lesson|meeting|orientation|panel|presentation|seminar|session|symposium|tutorial|webinar|workshop)s?|class(?:es)?)\b`;
const venueEventReference = String.raw`(?:[ \t]+(?:for|of)[ \t]+(?:(?:the|this|that|our|your|my|their|an?)[ \t]+)?(?:${venueEventWord}[ \t]+){0,3}${venueEventKind})?`;
const venueCopula = String.raw`\b(?:(?:is|was)(?:[ \t]+now)?|will(?:[ \t]+now)?[ \t]+be)\b`;
const venueLabel = String.raw`\b(?:location|venue)\b${venueEventReference}[ \t]*(?::|=|\p{Pd}|${venueCopula})\s*`;
const venueLocality = String.raw`(?!(?:${calendarLabel}|(?:(?:the|an?)\s+)?(?:online|remote|virtual)\b))${locality}?`;
const venueCivicHead = String.raw`(?:(?:n(?:o\.?|[º°])|#)[ \t]*)?${civicNumber}[ \t]+`;
const venueNameEnd = String.raw`(?=[ \t]*(?:[.!?](?=\s|$)|[;\n]|$)|(?:[ \t]*[\p{Pd}−])?${calendarTransition})`;
const venueLocalityTail = String.raw`[ \t]*(?:,\s*|\n[ \t]*)${venueLocality}(?:,[ \t]*${venueLocality}){0,2}?`;
const venueCivicCue = String.raw`(${venueLabel}|(?<=\bat[ \t]+))`;
const civicWithLocality = new RegExp(String.raw`${venueCivicCue}${venueCivicHead}(${addressName})${venueLocalityTail}${venueNameEnd}`, 'giu');
const standaloneVenue = new RegExp(String.raw`${venueCivicCue}${venueCivicHead}(${addressName})${venueNameEnd}`, 'giu');
const nonPostalVenueName = /^(?:breakout|online|remote|virtual|[ap]\.?m\.?)(?=[ \t]|$)|\b(?:participants?|attendees?|people|handouts?|copies|rooms?|seats?|tickets?|codes?|references?)$/iu;
const nonPostalNumberPhrase = /^(?:(?:in|on|at|before|after|by|for|from)\b|(?:today|tomorrow|tonight|sharp|local[ \t]+time|o['’]clock|degrees?|percent|dollars?|euros?|pounds?|seconds?|minutes?|hours?)(?=[ \t]|$))/iu;
const redactCivicVenue = (match: string, labelled: string, name: string) =>
  nonPostalVenueName.test(name) || !labelled && nonPostalNumberPhrase.test(name) ? match : '[address]';
// An address block has a building identifier, localities and a postcode.
const postalComma = String.raw`[ \t]*,[ \t]*(?:\n[ \t]*)?`;
const bareBuildingHead = String.raw`(?<=^|[.!?;\n][ \t]*)(?=\p{L}{1,4}(?:[ \t]*[/\p{Pd}−][ \t]*)?\p{Nd})${buildingCode}${postalComma}`;
const postalReference = String.raw`(?:order|tracking|reference|invoice|ticket|catalog(?:ue)?|course|room|batch|lot|part)(?:[ \t]+(?:number|no\.?|id|code))?`;
const notPostalReference = String.raw`(?!${postalReference}[ \t]+${postCode}${postalEnd})`;
const bareBuildingTail = String.raw`(?:(?:${locality}${postalComma}){1,2}${notPostalReference}${locality}[ \t]+${postCode}|${notPostalReference}${addressName}[ \t]+${mixedPostCode})`;
const bareBuildingPostal = new RegExp(String.raw`${bareBuildingHead}${bareBuildingTail}${postalEnd}`, 'giu');
// An explicit postal subject supplies context for a single locality with a numeric postcode.
const deliveryAddressSubject = /^(?:(?:your|the)[ \t]+)?(?:(?:delivery|shipping|parcel|package)[ \t]+(?:details|update|notice|status)|(?:(?:delivery|shipping|billing|mailing|postal|street)[ \t]+)?address(?:[ \t]+(?:updated?|changed?))?)[.!:]?$/iu;
const deliveryBuildingTail = String.raw`${notPostalReference}${addressName}[ \t]+${postCode}`;
const deliveryBuildingPostal = new RegExp(String.raw`${bareBuildingHead}(?:${bareBuildingTail}|${deliveryBuildingTail})${postalEnd}`, 'giu');
const postalSpan = new RegExp('(?:' + [addressLabel, deliveryAddress, contextualBuilding, numberedPostal, unitAddress, streetAddress, prefixedStreet, numberAfterStreet, postBox].join('|') +
  ')[^;]*?' + addressEnd, 'giu');

function redactPhones(text: string) {
  return text.replace(/(?:\(\p{Nd}{2,4}\)[ ,.\p{Pd}−]*\p{Nd}[\p{Nd} ,.\/\p{Pd}−]{4,}\p{Nd}|[+＋]?\p{Nd}[\p{Nd} (),.\/\p{Pd}−]{5,}\p{Nd})(?:\s*(?:ext\.?|x)\s*\p{Nd}{1,6})?/giu, match => {
    const digits = match.match(/\p{Nd}/gu);
    return digits && digits.length >= 7 ? '[phone or account number]' : match;
  });
}

export function redactMail(value: string, maximum = 200, hasPostalSubject = false): string {
  const safe = safeText(value, true);
  if (securityMessage(safe)) return bounded('[security code]', maximum);
  const text = safe
    .replace(civicWithLocality, redactCivicVenue)
    .replace(standaloneVenue, redactCivicVenue)
    .replace(hasPostalSubject ? deliveryBuildingPostal : bareBuildingPostal, '[address]')
    .replace(postalSpan, '[address]')
    .replace(/\s+/g, ' ')
    .replace(/(?:mailto:)?[\p{L}\p{N}._%+'-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/giu, '[address]')
    .replace(labelledCredential, '[security code]');
  // Recognized calendar text is kept intact when it sits beside a phone number.
  let result = '', offset = 0;
  for (const match of text.matchAll(new RegExp(isoPattern + '|' + writtenPattern, 'gi'))) {
    result += redactPhones(text.slice(offset, match.index)) + match[0];
    offset = match.index + match[0].length;
  }
  return bounded(result + redactPhones(text.slice(offset)), maximum);
}

function writtenDate(match: RegExpExecArray): Item['event'] {
  const [, firstMonth, firstDay, secondDay, secondMonth, year, hh, minutes, suffix, h12, suffix12] = match;
  const month = months.findIndex(value => value.startsWith((firstMonth || secondMonth).slice(0, 3).toLowerCase())) + 1;
  const date = year + '-' + String(month).padStart(2, '0') + '-' + (firstDay || secondDay).padStart(2, '0');
  return {date, time: calendarTime(hh ?? h12, minutes, suffix ?? suffix12)};
}

function calendarTime(hours?: string, minutes?: string, meridiem?: string): string | null {
  const h = Number(hours);
  return hours && (minutes || meridiem) && (meridiem ? h >= 1 && h <= 12 : h < 24) ?
    String(meridiem ? h % 12 + (meridiem[0].toLowerCase() === 'p' ? 12 : 0) : h).padStart(2, '0') + ':' + (minutes ?? '00') : null;
}

const deadlinePattern = String.raw`\b(?:deadlines?|due(?!\s+(?:to|diligence|process|course|respect)\b)|submit(?:\s+(?!by\b)[a-z][a-z'’-]*){0,6}\s+by)\b`;
const seminarPattern = String.raw`\b(?:seminar|colloquium|guest lecture)\b`;
const otherDate = /\b(?:opens?|starts? (?:taking|accepting)|dated|posted|published|issued|announced|sent|updated)\b/i;
const clauseBoundary = /[.!?;\n]/;
const calendarContextStart = String.raw`(?:^|[.!?;\n])[ \t]*`;
const seminarInvitationCue = String.raw`${calendarContextStart}(?:(?:please|do)[ \t]+)?(?:join[ \t]+us|see[ \t]+you|we[ \t]+(?:hope[ \t]+you[ \t]+can[ \t]+join[ \t]+us|look[ \t]+forward[ \t]+to[ \t]+seeing[ \t]+you)|you(?:['’]re|[ \t]+are)[ \t]+invited[ \t]+to[ \t]+join[ \t]+us)\b(?:[ \t]+(?:on|at)\b|[ \t]*:)?`;
const closingAction = String.raw`(?:apply|register|submit|enrol(?:l)?|respond|reply)\b`;
const closingActivity = String.raw`(?:applications?|submissions?|registration|registrations|enrol(?:l)?ment|entries|nominations?)\b`;
const calendarContextOtherDate = String.raw`${closingActivity}[ \t]+(?:will[ \t]+)?(?:begin|start)s?\b`;
const closingQualifier = String.raw`[\p{L}][\p{L}\p{M}\p{Nd}'’\p{Pd}]{0,23}`;
const deadlineClosingCue = String.raw`${calendarContextStart}(?:(?:the[ \t]+)?(?:(?:last|final)[ \t]+(?:day|date)[ \t]+(?:to[ \t]+${closingAction}(?:[ \t]+${closingQualifier}){0,5}|for[ \t]+${closingActivity})|closing[ \t]+date)[ \t]+(?:is|will[ \t]+be)\b|${closingActivity}[ \t]+(?:(?:will[ \t]+)?close(?:s)?|ends?)\b(?:[ \t]+(?:on|at|by)\b)?|(?:please[ \t]+)?${closingAction}[ \t]+(?:by|before|no[ \t]+later[ \t]+than)\b)(?:[ \t]*:)?`;

function zoneAfterTime(tail: string): string | null | undefined {
  const suffix = tail.trimStart().replace(/^\(\s*/, '');
  const numeric = /^(?:(?:UTC|GMT)\s*)?([+-])(\d{1,2})(?::?([0-5]\d))?(?=[\s),.!?;]|$)/i.exec(suffix);
  if (numeric) return Number(numeric[2]) < 24 ? numeric[1] + numeric[2].padStart(2, '0') + ':' + (numeric[3] ?? '00') : null;
  if (/^(?:(?:UTC|GMT)\s*[+-]|[+-]\d)/i.test(suffix)) return null;
  if (/^(?:Z|UTC|GMT)\b/i.test(suffix)) return 'Z';
  // A named zone needs confirmation before we can treat this as an exact local time.
  if (/^(?:[A-Z]{2,5}T\b|[A-Za-z_]+\/[A-Za-z_])/.test(suffix) ||
      /^(?:[ECMP][SD]?T|AK[SD]T|HST|AE[SD]T|AC[SD]T|AWST|[CEW]E?S?T|IST|JST|KST|HKT|SGT|NZ[SD]T|BST|MSK|WIB|WITA|WIT)\b/i.test(suffix) ||
      /^(?:[a-z-]+\s+){1,3}time\b/i.test(suffix)) return null;
  return undefined;
}

function calendarDates(text: string, now: Date) {
  return [
    ...[...text.matchAll(new RegExp(isoPattern, 'gi'))].map(match => {
      const [hour, minute] = match[2]?.split(':') ?? [];
      return {match, value: {date: match[1], time: calendarTime(hour, minute, match[3])}, offset: match[4]};
    }),
    ...[...text.matchAll(new RegExp(writtenPattern, 'gi'))].map(match => ({
      match, value: writtenDate(match), offset: undefined,
    })),
  ].flatMap(({match, value, offset}) => {
    if (!value) return [];
    const {date, time} = value;
    const dateStamp = Date.parse(date + 'T00:00:00Z');
    if (!Number.isFinite(dateStamp) || new Date(dateStamp).toISOString().slice(0, 10) !== date ||
        dateStamp < now.getTime() - 90 * dayMs || dateStamp > now.getTime() + 90 * dayMs) return [];
    const end = match.index + match[0].length;
    const zone = time ? offset?.toUpperCase() ?? zoneAfterTime(text.slice(end)) : undefined;
    const stamp = time && zone ? Date.parse(date + 'T' + time + ':00' + zone) : null;
    if (stamp !== null && !Number.isFinite(stamp)) return [];
    return [{
      start: match.index, end, date, time: zone === null ? null : time, uncertainTime: zone === null,
      at: stamp === null ? undefined : new Date(stamp).toISOString(),
    }];
  });
}

function associatedDate(text: string, markers: RegExpMatchArray[], date: ReturnType<typeof calendarDates>[number], unrelatedDate = otherDate) {
  return markers.some(marker => {
    const markerStart = marker.index ?? 0;
    const markerEnd = markerStart + marker[0].length;
    const dateBeforeMarker = date.end <= markerStart;
    const gap = dateBeforeMarker ? text.slice(date.end, markerStart) : text.slice(markerEnd, date.start);
    const beforeDate = text.slice(0, date.start).split(clauseBoundary).at(-1) ?? '';
    return gap.length <= 64 && !clauseBoundary.test(gap) && !unrelatedDate.test(gap) &&
      (!dateBeforeMarker || !unrelatedDate.test(beforeDate));
  });
}


const contextualUnrelatedDate = new RegExp(String.raw`${otherDate.source}|\b${calendarContextOtherDate}`, 'iu');
function datesFromSubjectContext(text: string, dates: ReturnType<typeof calendarDates>, cues: RegExpMatchArray[]) {
  return cues.flatMap(cue => {
    const end = (cue.index ?? 0) + cue[0].length;
    const related = dates.filter(date => date.start >= end && associatedDate(text, [cue], date, contextualUnrelatedDate));
    const direct = related.find(date => !text.slice(end, date.start).trim());
    if (!direct || contextualUnrelatedDate.test(text.slice(direct.end).split(/(?:[,.!?;\n]|\b(?:and|but|while)\b)/iu)[0])) return [];
    return related;
  });
}
export function calendarFinding(subject: string, snippet: string, now: Date): {
  kind: 'mail' | 'seminar' | 'deadline';
  event?: Item['event'];
  at?: string;
} {
  const segments = [safeText(subject, true), safeText(snippet, true)];
  const markers = (text: string, pattern: string) => [...text.matchAll(new RegExp(pattern, 'giu'))];
  const deadlines = segments.map(text => markers(text, deadlinePattern));
  const seminars = segments.map(text => markers(text, seminarPattern));
  const kind = deadlines.some(matches => matches.length) ? 'deadline' : seminars.some(matches => matches.length) ? 'seminar' : 'mail';
  if (kind === 'mail') return {kind};
  const eventMarkers = kind === 'deadline' ? deadlines : seminars;
  const dates = segments.map(text => calendarDates(text, now));
  const related = dates.flatMap((candidates, index) => candidates.filter(date => associatedDate(segments[index], eventMarkers[index], date)));
  // A labelled subject can introduce a bare date in the snippet.
  const bareDate = dates[1].length === 1 && eventMarkers[0].length ? dates[1][0] : undefined;
  const barePrefix = bareDate ? segments[1].slice(0, bareDate.start).trim() : '';
  const bareSuffix = bareDate ? segments[1].slice(bareDate.end).split(clauseBoundary)[0] : '';
  const bodyContext = eventMarkers[0].length
    ? datesFromSubjectContext(segments[1], dates[1], markers(segments[1], kind === 'deadline' ? deadlineClosingCue : seminarInvitationCue)) : [];
  const possible = [...related, ...bodyContext,
    ...(bareDate && /^(?:on|by|(?:date|when)\s*:)?$/i.test(barePrefix) && !otherDate.test(bareSuffix) ? [bareDate] : []),
  ];
  // A date in the subject can introduce a more precise time in the snippet.
  // Remove only compatible, less specific candidates; retain actual conflicts
  // and named-zone uncertainty for the owner to confirm.
  const precise = possible.filter(item => !possible.some(other => item !== other && item.date === other.date &&
    !item.uncertainTime && (item.time === null && other.time !== null ||
      item.time === other.time && !item.at && !!other.at)));
  const distinct = new Map(precise.map(item => [item.at ?? item.date + 'T' + item.time, item]));
  if (distinct.size !== 1) return {kind};
  const event = distinct.values().next().value!;
  return event.at ? {kind, at: event.at} : {kind, event: {date: event.date, time: event.time}};
}

export function indexGmail(response: unknown, now: Date): Item | null {
  const message = object(response);
  const id = string(message.id);
  const received = Number(message.internalDate);
  if (!/^[a-z0-9_-]{1,100}$/i.test(id) || !received || received < now.getTime() - 90 * dayMs ||
      received > now.getTime() + dayMs) return null;
  const headers = array(object(message.payload).headers).map(object);
  const header = (name: string) => string(headers.find(row => string(row.name).toLowerCase() === name)?.value);
  const subject = header('subject');
  const snippet = string(message.snippet);
  const {kind, event, at} = calendarFinding(subject, snippet, now);
  const cleanSubject = safeText(subject), cleanSnippet = safeText(snippet, true);
  const sensitive = [subject, snippet, header('from')].some(value => securityMessage(safeText(value, true))) ||
    hasSubjectAuthLink(cleanSubject, cleanSnippet) || hasSubjectChallenge(cleanSubject, cleanSnippet) ||
    (signInCue.test(cleanSubject) && authRequestSubject.test(cleanSubject) && hasRequestApprovalValue(cleanSnippet));
  const sender = redactMail(header('from').split('<', 1)[0], 120);
  const title = sensitive ? 'Account security message' : redactMail(subject, 240) || 'No subject';
  return {
    key: id,
    kind: sensitive ? 'mail' : kind,
    title,
    summary: sensitive ? '' : redactMail(snippet, 200, deliveryAddressSubject.test(cleanSubject)),
    ...(sensitive ? {} : {event, at}),
    mail: {sender: !sensitive && sender && sender !== '[address]' ? sender : 'Gmail', received: new Date(received).toISOString(),
      important: !sensitive && (array(message.labelIds).includes('IMPORTANT') || array(message.labelIds).includes('STARRED'))},
  };
}

export class ProviderError extends Error {
  constructor(readonly kind: 'needs_auth' | 'quota' | 'error', readonly invalidContinuation = false) {
    super(kind);
  }
}

async function request(get: Fetch, url: string | URL, init: RequestInit = {}) {
  const response = await get(url, {...init, signal: AbortSignal.timeout(9000), redirect: 'error'});
  if (!response.ok) throw new ProviderError(response.status === 429 ? 'quota' : 'error');
  return response;
}

export type GoogleClient = {id: string; secret: string; redirect: string};

export async function googleTokens(get: Fetch, client: GoogleClient, args: {code: string; verifier: string} | {refresh: string}) {
  const body = new URLSearchParams({client_id: client.id, client_secret: client.secret});
  if ('refresh' in args) {
    body.set('grant_type', 'refresh_token');
    body.set('refresh_token', args.refresh);
  } else {
    body.set('grant_type', 'authorization_code');
    body.set('redirect_uri', client.redirect);
    body.set('code', args.code);
    body.set('code_verifier', args.verifier);
  }
  const response = await get('https://oauth2.googleapis.com/token', {
    method: 'POST', body, signal: AbortSignal.timeout(9000), redirect: 'error',
  });
  const data = object(await response.json());
  if (!response.ok) throw new ProviderError(data.error === 'invalid_grant' ? 'needs_auth' : 'error');
  if (data.scope && !string(data.scope).split(' ').includes(gmailScope)) throw new ProviderError('needs_auth');
  const access = string(data.access_token);
  if (!access) throw new ProviderError('needs_auth');
  return {access, refresh: string(data.refresh_token)};
}

export async function gmail(get: Fetch, accessToken: string, now: Date, continuation?: string): Promise<{items: Item[]; next?: string}> {
  const headers = {Authorization: 'Bearer ' + accessToken};
  const list = new URL('https://gmail.googleapis.com/gmail/v1/users/me/messages');
  list.searchParams.set('q', 'in:inbox newer_than:7d');
  list.searchParams.set('maxResults', '30');
  if (continuation) list.searchParams.set('pageToken', continuation);
  async function getGmail(url: URL) {
    const response = await get(url, {headers, signal: AbortSignal.timeout(9000), redirect: 'error'});
    if (response.status === 401) throw new ProviderError('needs_auth');
    if (response.status === 404) return null;
    // Only rejection of the continued list invalidates its saved cursor.
    // Failures reading metadata or refreshing access must retry the same page.
    if (!response.ok) throw new ProviderError(response.status === 429 ? 'quota' : 'error',
      response.status === 400 && url === list && !!continuation);
    return object(await response.json());
  }
  const page = await getGmail(list);
  if (!page) throw new ProviderError('error');
  const ids = array(page.messages).map(row => string(object(row).id)).filter(id => /^[a-z0-9_-]{1,100}$/i.test(id)).slice(0, 30);
  const output: Item[] = [];
  for (let offset = 0; offset < ids.length; offset += 6) {
    const group = await Promise.all(ids.slice(offset, offset + 6).map(async id => {
      const url = new URL(list.origin + list.pathname + '/' + id);
      url.searchParams.set('format', 'full');
      // Partial response excludes every body and attachment field.
      url.searchParams.set('fields', 'id,internalDate,labelIds,snippet,payload(headers(name,value))');
      const message = await getGmail(url);
      return message ? indexGmail(message, now) : null;
    }));
    for (const item of group) if (item) output.push(item);
  }
  return {items: output, next: bounded(string(page.nextPageToken), 512) || undefined};
}

export async function youtube(get: Fetch, query: string, key: string, reserve: () => Promise<boolean>): Promise<Item[]> {
  if (!await reserve()) throw new ProviderError('quota');
  const url = new URL('https://www.googleapis.com/youtube/v3/search');
  url.search = new URLSearchParams({part: 'snippet', q: query, maxResults: '12', type: 'video', key}).toString();
  const response = await get(url, {signal: AbortSignal.timeout(9000), redirect: 'error'});
  if (!response.ok) {
    const error = object(object(await response.json().catch(() => null)).error);
    const reason = string(object(array(error.errors)[0]).reason);
    throw new ProviderError(response.status === 429 || /quota|dailyLimit/i.test(reason) ? 'quota' : 'error');
  }
  return array(object(await response.json()).items).flatMap(value => {
    const row = object(value);
    const id = string(object(row.id).videoId);
    const snippet = object(row.snippet);
    const title = bounded(safeText(string(snippet.title)), 240);
    if (!/^[\w-]{11}$/.test(id) || !title) return [];
    return [{key: id, kind: 'web', title, summary: bounded(safeText(string(snippet.description)), 400),
      url: 'https://www.youtube.com/watch?v=' + id}];
  });
}

export async function arxiv(get: Fetch, query: string): Promise<Item[]> {
  const url = new URL('https://export.arxiv.org/api/query');
  url.search = new URLSearchParams({search_query: query, max_results: '12', sortBy: 'submittedDate', sortOrder: 'descending'}).toString();
  const response = await request(get, url, {headers: {Accept: 'application/atom+xml'}});
  const xml = (await response.text()).slice(0, 300_000);
  if (!/<feed\b/.test(xml) || /<!DOCTYPE|<!ENTITY/i.test(xml)) throw new ProviderError('error');
  const output: Item[] = [];
  for (const [, entry] of xml.matchAll(/<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/g)) {
    const value = (tag: 'id' | 'title' | 'summary') => new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(entry)?.[1] ?? '';
    const item = /^https?:\/\/arxiv\.org\/abs\/([\w.-]+(?:\/[\w.-]+)?)$/.exec(safeText(value('id')));
    const title = bounded(safeText(value('title')), 240);
    if (!item || !title) continue;
    output.push({key: item[1], kind: 'web', title, summary: bounded(safeText(value('summary')), 400),
      url: 'https://arxiv.org/abs/' + item[1]});
  }
  return output.slice(0, 12);
}

const eventLabels: Record<string, string> = {
  PushEvent: 'Push', PullRequestEvent: 'Pull request', IssuesEvent: 'Issue', IssueCommentEvent: 'Issue comment',
  ReleaseEvent: 'Release', CreateEvent: 'Created a ref', WatchEvent: 'Starred a repository', ForkEvent: 'Fork',
};

export async function github(get: Fetch, login: string, key: string): Promise<Item[]> {
  const url = 'https://api.github.com/users/' + encodeURIComponent(login) + '/events/public?per_page=30';
  const response = await request(get, url, {headers: {
    Authorization: 'Bearer ' + key, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28',
  }});
  return array(await response.json()).flatMap(value => {
    const event = object(value);
    const id = string(event.id);
    const name = string(object(event.repo).name);
    const label = eventLabels[string(event.type)];
    const at = string(event.created_at);
    if (event.public !== true || !/^\d{1,40}$/.test(id) || !/^[\w.-]+\/[\w.-]+$/.test(name) || !label || !Number.isFinite(Date.parse(at))) return [];
    return [{key: id, kind: 'web', title: bounded(label + ' · ' + name, 240), summary: '', at,
      url: 'https://github.com/' + name}];
  });
}
