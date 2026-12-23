import {surfaceBetaEnabled} from './app/surfaceBetaPreference';

/**
 * Feature flags. Production follows the explicit defaults below; releasing a flag changes its default in a
 * reviewed PR. The seven U4 signature defaults were authorized by the Owner on 13 Nov 2026 (N159).
 *
 * Overrides (dev, tests and e2e builds only; ignored in production builds):
 *   - URL:  `?flags=a,b`   (the query string, i.e. before the `#/route` part)
 *   - env:  `VITE_FLAGS=a,b`
 * A plain name turns the flag on; a name with a leading `-` turns it off (`?flags=-v6Shell`), which is how
 * tests and e2e builds exercise a flag's off path once its default is on. Env flags apply first, the URL last.
 * An override is honoured only when `import.meta.env.DEV`, `MODE === 'test'` or
 * `VITE_ALLOW_FLAG_OVERRIDES=1` (set by the e2e web server). Unknown names are ignored. Production builds
 * never honour overrides, so rolling a flag back there is a reviewed PR that changes its default.
 */
export const FLAG_DEFAULTS = {
  /** OS-L50: v8 roles, Quiet Grounds, shared components and dock; opt in on Beta testing devices. */
  v8Look: false,
  /** V12: the v12 look (lemma-control assets-v12): one app bar in four tiers, one mark, the bottom navigation and rails,
   *  one tab style, the calendar strip, sheets and artwork. It builds on the v8 components, so it takes effect only
   *  with `v8Look` on; on for Beta testing devices. */
  v12Look: false,
  /** OS-L109: the new look: one bar and four places around every screen, new colours and typefaces, and the pages drawn
   *  for it. It builds on the v12 look, so it takes effect only with `v8Look` and `v12Look` on; on for Beta testing devices. */
  lineLook: false,
  /** OS-L29: Reader is available to Beta testing devices as reader surfaces land. */
  reader: false,
  /** OS-L47: Research runs in the owner's Claude chat, with reports in the Reader. */
  researchRuns: false,
  driveTasks: false,
  /** OS-L68: enable workflow surfaces. Resource grants remain explicit. */
  workflows: false,
  /** OS-L71: only verified installation modes may pick up scoped requests. */
  workflowHosts: false,
  /** OS-L39: workspace links and Search can open the Android browser on Beta testing devices. */
  browserLinks: false,
  /** OS-L48: open links in Android's mini browser from the workspace. */
  miniBrowser: false,
  /** OS-L61: More › Phone data opens the Canary's phone data screen (A29); opt in on Beta testing devices. */
  phoneDataEntry: false,
  /** OS-L49: desktop Open beside, iPad link hint and floating study views. */
  popOut: false,
  /** OS-L75: approved habit measures. Source consent is always separate. */
  habitGoals: false,
  /** N261: Money is Build work. Each capability needs its own release qualification. */
  money: false,
  // OS-L98 · layout preferences are read only inside Money.
  moneyWorkspace: false,
  // OS-L101 · dated terms are independent of the workspace.
  moneyTerms: false,
  // OS-L97 · an owner reviews a screenshot before any write.
  moneyEvidence: false,
  // OS-L89 · the selected workspace also needs a tested binding.
  actionBarAgents: false,
  moneySupplies: false,
  moneyInvest: false,
  moneyChat: false,
  moneyAdvanced: false,
  moneyExecute: false,
  /** N302 (Owner): + opens a small menu (task, time block, card, thought, Money) and the drawer then opens for that one
   *  thing; Money leaves Today's header. Build work, on for Beta testing devices with core Money. */
  captureMenu: false,
  /** OS-L9: device tokens for Shortcut capture. */
  lifeCapture: false,
  /** OS-L10/OS-L20: Life hub, memory and collection review. */
  life: false,
  /** OS-L13: Study, Life and the experimental Browser navigation. */
  osNav: false,
  /** OS-L24: optional morning brief and weekly review. */
  lifeBriefing: false,
  /** OS-L44: the Lemma bar unifies search; Build defaults off outside Beta testing devices. */
  universalSearch: false,
  /** OS-L85: local action previews require universalSearch and confer no grants. */
  actionBar: false,
  /** OS-L94: allow an owner-local draft to select files before choosing a destination. */
  fileIntake: false,
  /** OS-L103: preview Money views. Grant checks remain separate for every placement. */
  moneyWidgetProposals: false,
  /** Placeholder used by tests to prove the mechanism; remove when the first real flag lands. */
  ciSelfTest: false,
  /** N198: first study and scoped review use the shared server release control. */
  uiRepairV1: true,
  /** OS-L78: bounded custom calculations. Each source still needs its own grant. */
  customViews: false,
  /** OS-L82: Checkpoint Tutor embeds also need customViews and a live placement grant. */
  tutorWidgets: false,
  /** Manual copy/paste tutoring is a default-off, demo-only preview. */
  tutorManualDemo: false,
  /** Owner-requested tutor page. Live writes also require the server release capability. */
  tutorThreads: true,
  /** N241: exam setup and prep ledger on a Path. N251 (Owner): on by default at the Owner's request (needs a review),
   *  with the exam tutor, Today's exam card, return to study and card ideas (docs/current/N251.md).
   *  `?flags=-examMode` turns it off in dev/test/e2e builds. */
  examMode: true,
  /** N249 (Owner): draw one symbol at a time over the tutor's keys; the strip offers its readings and a confident,
   *  complete one goes in by itself (docs/current/N249.md). On by default at the Owner's request (needs a review);
   *  `?flags=-tutorKeyInk` turns it off in dev/test/e2e builds. */
  tutorKeyInk: true,
  /** N223 (Owner): the tutor's rich answer, with equations as rendered chips, the pencil's scratch pad and image
   *  attachments, on by default; `?flags=-tutorScratch` shows the plain text answer in dev/test/e2e builds. */
  tutorScratch: true,
  /** Android TWA shell remains opt-in until N7 is complete. */
  androidShell: false,
  /** Service-worker notification handling remains opt-in until N5 is complete. */
  notificationsPush: false,
  /** v6 navigation, screens and shared shell (default on since N102; `?flags=-v6Shell` shows the legacy app in dev/test/e2e builds). */
  v6Shell: true,
  /** Constellation, on by default since the Owner's release of 12 Nov 2026 (release gates waived by the Owner). v6Shell
   *  stays on underneath it as the rollback: changing this default back to false restores v6 with no data change. */
  v7Shell: true,
  /** N131 · A4 the focus orbit (an SVG prototype, plan r3 §7): open-mode sessions trace a ring once a minute; paused and drifted states show on it. */
  focusOrbit: false,
  /** N157 · U1 S11 the margin: a 292 px notes column beside Path, Checkpoint, Session, Card and Review (a sheet below 1100 px). */
  v7Margin: false,
  /** N157 · U1 V09 / U4 S5 Review as an open notebook: from 840 px (and in book posture) question left, answer right. */
  v7Spread: true,
  /** N158 · U3 room and rhythm, from the approved r3 boards. */
  v7Room: false,
  /** N157 · U4 S1 the ruler: Today's day as a ruler with a needle for now (a slider with spoken times). */
  v7Ruler: true,
  /** N157 · U4 S2–S4 the ∎ as the one ending: a task's tick becomes the square; Close the day as one page (V25). */
  v7Qed: true,
  /** N157 · U4 S6 scratch paper: a sheet of graph paper for an attempt before the reveal; nothing is stored. */
  v7Scratch: true,
  /** N198: full-page Pad in Settings and the device-local offline entry. */
  padLocal: true,
  /** N222: explicit Equation Assist and notation slots in the local Pad. */
  equationAssist: false,
  /** N223 (Owner): the tutor keyboard's suggestions are always on, with no settings; the old Writing assistance settings
   *  (modes, surfaces, learning) stay behind this flag. */
  writingAidSettings: false,
  /** N223 (Owner): the writing aid's grey-text continuation is off; it returns later as a proof-assist option. */
  proofAssistGhost: false,
  /** N233/N235: the keyboard's Kneser-Ney next-word model, the maths slot, the question-aware learner-choice rule and the
   *  LaTeX grammar inside equations. Default off until Harden; a default-on change needs an independent review. */
  typeaheadV2: false,
  /** N234: the tutor's answer aids (phrase bank, terms, symbols, withheld words) shape the strip. */
  tutorAnswerAids: false,
  /** N157 · U4 S14 paper and sky: Plain, Graph, Dot or Ruled paper by day; Clear or Stars by night. */
  v7Paper: true,
  /** N157 · U4 S16 desk clock: Focus as large digits, the intention and a ring; the screen stays awake while it runs. */
  v7DeskClock: true,
  /** N157 · U4 S15 the week page: the weekly digest as a page (/week), the Sunday notification's destination. */
  v7Week: true,
  /** N172–N179 · Atlas v3 screens (model health, facets, link proposals, course template and conversion review, Atlas settings).
   *  On by default from the Owner's Atlas v3 activation (N182, docs/current/N180.md step 9); `?flags=-atlasV3` shows the off path in dev/test/e2e builds.
   *  Rollback: change this back to false (no data change; the migrated owner keeps Atlas v3 in MCP). */
  atlasV3: true,
  /** N198: one account preference for future agenda and learning decisions. */
  atlasAgendaV1: true,
  /** OS-F11: unified AI Inbox and processing controls. */
  aiInbox: false,
  /** OS-L15: review a Life connection on Beta testing devices. */
  oauthConsent: false,
} as const satisfies Record<string, boolean>;
/** Beta testing devices get features in Build. */
const betaDefaults = {...FLAG_DEFAULTS, aiInbox:true, v8Look:true, v12Look:true, reader:true, researchRuns:true, driveTasks:true, browserLinks:true, miniBrowser:true, phoneDataEntry:true, popOut:true, money:true, moneySupplies:true, moneyInvest:true, moneyChat:true, moneyAdvanced:true, moneyExecute:true, captureMenu:true, oauthConsent:true, lifeCapture:true, life:true, osNav:true, lifeBriefing:true};

Object.assign(betaDefaults, {workflows:true, workflowHosts:true});
export type FlagName = keyof typeof FLAG_DEFAULTS;
Object.assign(betaDefaults, {habitGoals:true});
Object.assign(betaDefaults, {universalSearch:true});
Object.assign(betaDefaults, {customViews:true});
Object.assign(betaDefaults, {tutorWidgets:true});
// OS-L85
Object.assign(betaDefaults, {actionBar:true});
// OS-L94
Object.assign(betaDefaults, {fileIntake:true});
Object.assign(betaDefaults, {moneyWorkspace: true});
Object.assign(betaDefaults, {moneyTerms: true});
Object.assign(betaDefaults, {moneyEvidence: true});
Object.assign(betaDefaults, {actionBarAgents: true});
// OS-L103
Object.assign(betaDefaults, {moneyWidgetProposals:true});
// OS-L109
Object.assign(betaDefaults, {lineLook:true});

export type FlagEnv = {
  /** Whether overrides may apply at all (false in production builds). */
  allowOverrides: boolean;
  /** Raw `search` string, e.g. `?demo=1&flags=a,b`. */
  search?: string;
  /** Comma separated names from VITE_FLAGS. */
  envFlags?: string;
  /** The existing device-local Beta testing preference. */
  betaTesting?: boolean;
};

function names(raw: string | null | undefined): string[] {
  return (raw ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

/** Resolve all flags for the given environment. Pure, so it is unit-testable. */
export function resolveFlags(env: FlagEnv): Record<FlagName, boolean> {
  const out: Record<FlagName, boolean> = { ...(env.betaTesting ? betaDefaults : FLAG_DEFAULTS) };
  if (!env.allowOverrides) return out;
  const fromQuery = names(new URLSearchParams(env.search ?? '').get('flags'));
  for (const n of [...names(env.envFlags), ...fromQuery]) {
    const off = n.startsWith('-');
    const name = off ? n.slice(1) : n;
    if (name in FLAG_DEFAULTS) out[name as FlagName] = !off;
  }
  return out;
}

function currentEnv(): FlagEnv {
  const meta = import.meta.env;
  const allow = Boolean(meta.DEV) || meta.MODE === 'test' || meta.VITE_ALLOW_FLAG_OVERRIDES === '1';
  return {
    allowOverrides: allow,
    search: typeof window === 'undefined' ? '' : window.location.search,
    envFlags: typeof meta.VITE_FLAGS === 'string' ? meta.VITE_FLAGS : '',
  };
}

let overrides: {search?:string;envFlags?:string;betaTesting:boolean;flags:ReturnType<typeof resolveFlags>} | undefined;

function activeFlags(): Readonly<Record<FlagName, boolean>> {
  const env=currentEnv();
  const betaTesting=surfaceBetaEnabled();
  if(!env.allowOverrides)return betaTesting?betaDefaults:FLAG_DEFAULTS;
  if(!overrides||overrides.search!==env.search||overrides.envFlags!==env.envFlags||overrides.betaTesting!==betaTesting)
    overrides={search:env.search,envFlags:env.envFlags,betaTesting,flags:resolveFlags({...env,betaTesting})};
  return overrides.flags;
}

export function isFlagOn(name: FlagName): boolean {
  return activeFlags()[name];
}

/** Select one visual shell without changing the independently resolved flags. */
export type EffectiveShell = 'v7' | 'v6' | 'legacy';
export function resolveEffectiveShell(flags: Pick<Record<FlagName, boolean>, 'v6Shell' | 'v7Shell'>): EffectiveShell {
  return flags.v7Shell ? 'v7' : flags.v6Shell ? 'v6' : 'legacy';
}

export function currentEffectiveShell(): EffectiveShell {
  return resolveEffectiveShell(activeFlags());
}

// OS-L50: consent is a separate HTML entry without AppShell. Load only its visual
// foundation here; OAuth authorization and policy remain owned by the consent entry.
if (typeof window !== 'undefined' && /\/oauth\/consent\/?$/.test(window.location.pathname) && isFlagOn('v8Look')) {
  void import('./styles/v8-consent').then(({setupV8ConsentAppearance}) => {
    if (isFlagOn('v8Look')) setupV8ConsentAppearance(isFlagOn('v12Look'));
  }).catch(() => {/* The existing consent page remains usable if optional styling cannot load. */});
}
