export const activeFocusKey = (demo: boolean, owner: string | null, generation: number) =>
  ['active-focus', demo ? 'demo' : 'live', owner, generation] as const;
