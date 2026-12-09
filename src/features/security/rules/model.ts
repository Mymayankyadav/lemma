export const ruleActions = {
  read: 'Read a page', navigate: 'Navigate', download: 'Download', 'field.edit': 'Edit fields',
  'form.submit': 'Submit forms', upload: 'Upload', 'account.sign_in': 'Sign in',
  'sensitive.input': 'Passwords and verification codes', send: 'Send messages',
  'account.create': 'Create accounts', 'account.change': 'Change accounts', delete: 'Delete or cancel',
  order: 'Place orders', payment: 'Pay',
  'secret.fill.code': 'Codes from SMS', 'secret.fill.password': 'Password fill',
} as const;

export type RuleAction = keyof typeof ruleActions;
export const fixedActions: ReadonlySet<RuleAction> = new Set(['sensitive.input', 'payment']);
const passkeyActions: ReadonlySet<RuleAction> = new Set([
  'send', 'account.create', 'account.change', 'delete', 'order', 'secret.fill.code', 'secret.fill.password',
]);
export const decisions = ['blocked', 'passkey', 'ask-every-time', 'session-only', 'allow'] as const;
export type RuleDecision = typeof decisions[number];
export const decisionName: Record<RuleDecision, string> = {
  blocked: 'Block', passkey: 'Passkey', 'ask-every-time': 'Ask each time', 'session-only': 'Allow this session', allow: 'Allow',
};
export const loosens = (prior: RuleDecision | null, requested: RuleDecision) =>
  decisions.indexOf(requested) > decisions.indexOf(prior ?? 'blocked');
export function decisionsFor(action: RuleAction): readonly RuleDecision[] {
  if (fixedActions.has(action)) return [];
  return passkeyActions.has(action) ? ['blocked', 'passkey'] : ['blocked', 'ask-every-time', 'session-only', 'allow'];
}

export const browserSafetyActions = {smsCodes: 'secret.fill.code', passwordFill: 'secret.fill.password'} as const;
export type BrowserSafetySetting = keyof typeof browserSafetyActions;
export type BrowserSafetySettings = Record<BrowserSafetySetting, boolean>;
/** Reserved policy target used by the global secure-fill switches. */
export const browserSafetyTarget = '_browser_safety';

export function isBrowserSafetyAction(action: RuleAction) {
  return action === browserSafetyActions.smsCodes || action === browserSafetyActions.passwordFill;
}

export type RuleTarget = {kind: 'site' | 'group'; target: string; label: string; inheritedGroup?: string};
export type RuleChoice = {
  action: RuleAction;
  decision: RuleDecision | null;
  scopedDecision?: RuleDecision | null;
  browserScopedDecision?: RuleDecision | null;
  unsigned: boolean;
  policyEdit?: {statement: string; signatureBase64: string};
};
export type RuleChange = {
  targetKind: RuleTarget['kind'];
  target: string;
  action: RuleAction;
  scope: 'session' | 'permanent';
  decision: RuleDecision;
  revision: string;
  sessionId: string | null;
};
export type RuleSnapshot = {
  revision: string;
  signingWindow?: {notBefore: number; serverTimeMs: number};
  defaultsRevision: string | null;
  sessionId: string | null;
  sessionRevision: string | null;
  targets: (RuleTarget & {permanent: RuleChoice[]; session: RuleChoice[]})[];
  browserSafety?: BrowserSafetySettings;
};
export type RuleProof = {statement: string; signature: string};
