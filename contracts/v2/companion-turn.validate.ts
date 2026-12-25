import type {CompanionTabV2} from '../../src/contracts/index.ts';

function record(value: unknown): value is Record<string,unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function nonblank(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/** Additional invariants after the closed wire schema has been checked. */
export function companionTabsSemantics(tabs: unknown): boolean {
  if (tabs === undefined) return true;
  if (!Array.isArray(tabs)) return false;
  const refs = new Set<string>();
  let active = 0;
  for (const tab of tabs) {
    if (!record(tab) || typeof tab.tab_ref !== 'string' || typeof tab.origin !== 'string' ||
        refs.has(tab.tab_ref)) return false;
    try { if (new URL(tab.origin).origin !== tab.origin) return false; }
    catch { return false; }
    refs.add(tab.tab_ref);
    if (tab.active === true) active++;
  }
  return active <= 1;
}

export function sameCompanionTabs(a: readonly CompanionTabV2[] | undefined,
  b: readonly CompanionTabV2[] | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  return a.length === b.length && a.every((tab,i) => {
    const other = b[i];
    return tab.tab_ref === other.tab_ref && tab.title === other.title &&
      tab.origin === other.origin && tab.active === other.active;
  });
}

export function companionStepSemantics(wire: unknown): boolean {
  if (!record(wire)) return false;
  if (wire.kind === 'guide') {
    if (!Array.isArray(wire.boxes)) return false;
    const targets = new Set<string>();
    for (const box of wire.boxes) {
      if (!record(box) || !nonblank(box.element_id) || targets.has(box.element_id) ||
          !nonblank(box.title) || !nonblank(box.text)) return false;
      targets.add(box.element_id);
      if (box.from === 'lemma' && (!nonblank(box.words) || /[\p{Cf}\u034f\u180b-\u180f\ufe00-\ufe0f]/u.test(box.words) ||
          /\b(?:password|passcode|pin|otp|one[- ]time(?: (?:pass)?code)?|verification code|security code|cvv|cvc|card(?: number)?)\b/i.test(box.title))) return false;
      if (box.link !== undefined && !companionStepSemantics({kind:'say',links:[box.link]})) return false;
    }
  }
  if (wire.kind === 'ask_owner') {
    if (!nonblank(wire.question) || !Array.isArray(wire.choices) ||
        (!wire.choices.length && wire.allow_text !== true)) return false;
    const ids = new Set<string>(), labels = new Set<string>();
    for (const choice of wire.choices) {
      if (!record(choice) || typeof choice.id !== 'string' || !nonblank(choice.label) ||
          ids.has(choice.id) || labels.has(choice.label.trim())) return false;
      ids.add(choice.id);
      labels.add(choice.label.trim());
    }
  }
  if (wire.kind === 'say' && wire.links !== undefined) {
    if (!Array.isArray(wire.links)) return false;
    for (const link of wire.links) {
      if (!record(link) || !nonblank(link.label)) return false;
      if (link.url !== undefined) {
        if (typeof link.url !== 'string') return false;
        try {
          const url = new URL(link.url);
          if (!['http:','https:'].includes(url.protocol) || url.username || url.password) return false;
        } catch { return false; }
      }
    }
  }
  return true;
}

/** A question is a single step, not an instruction to perform further actions. */
export function companionBatchSemantics(steps: readonly unknown[]): boolean {
  return !steps.some(step => record(step) && (step.kind === 'ask_owner' || step.kind === 'guide')) || steps.length === 1;
}
