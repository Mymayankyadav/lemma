export const ruleActions = {
  read: 'Read a page', navigate: 'Navigate', download: 'Download', 'field.edit': 'Edit fields',
  'form.submit': 'Submit forms', upload: 'Upload', 'account.sign_in': 'Sign in',
  'sensitive.input': 'Passwords and verification codes', send: 'Send messages',
  'account.create': 'Create accounts', order: 'Place orders', payment: 'Pay',
} as const;

export type RuleAction = keyof typeof ruleActions;
export const fixedActions: ReadonlySet<RuleAction> = new Set(['sensitive.input', 'send', 'account.create', 'order', 'payment']);
export const decisions = ['blocked', 'ask-every-time', 'session-only', 'allow'] as const;
export type RuleDecision = typeof decisions[number];
export const decisionName: Record<RuleDecision, string> = {
  blocked: 'Block', 'ask-every-time': 'Ask each time', 'session-only': 'Allow this session', allow: 'Allow',
};
export const loosens = (prior: RuleDecision | null, requested: RuleDecision) =>
  decisions.indexOf(requested) > decisions.indexOf(prior ?? 'blocked');

export type RuleTarget = {kind: 'site' | 'group'; target: string; label: string; inheritedGroup?: string};
export type RuleChoice = {
  action: RuleAction;
  decision: RuleDecision | null;
  scopedDecision?: RuleDecision | null;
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
  defaultsRevision: string | null;
  sessionId: string | null;
  sessionRevision: string | null;
  targets: (RuleTarget & {permanent: RuleChoice[]; session: RuleChoice[]})[];
};
export type RuleProof = {statement: string; signature: string};
