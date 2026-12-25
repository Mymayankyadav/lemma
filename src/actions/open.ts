import {getMode} from '../data/mode';
import {defineAction, type PathValue, type PlaceValue, type RunContext} from './types';

export interface OpenValues {command?:string; to: string; title: string; path: PathValue | null}
export interface AddressValues {url: string; host: string}

/** The page a path or one of its steps lives on. */
export const pathPlace = (path: PathValue): PlaceValue => ({
  to: '/p/' + encodeURIComponent(path.slug) + (path.step ? '/cp/' + encodeURIComponent(path.step.code) : ''),
  title: path.step?.title ?? path.title,
});
/** Read the path again: a renamed or removed path stops every action that points at it. */
export async function samePath(path: PathValue): Promise<boolean> {
  const {getApi} = await import('../data');
  const {project, checkpoints} = await getApi().getProject(path.slug);
  return project.id === path.id && project.title === path.title && project.status !== 'archived' &&
    (!path.step || checkpoints.some(step => step.code === path.step!.code && (!path.step!.id || step.id === path.step!.id)));
}
export async function checkPath(path: PathValue | null) {
  if (!path) return null;
  try {return await samePath(path) ? null : {ok: false as const, why: 'changed' as const, says: 'That path was renamed or removed.'};}
  catch {return getMode() === 'demo' ? {ok: false as const, why: 'gone' as const, says: 'That path was renamed or removed.'}
    : {ok: false as const, why: 'offline' as const, says: 'This needs a connection.'};}
}
function goTo(to: string, title: string, context: RunContext) {
  const before = context.getLocation();
  context.navigate(to);
  return {message: title + ' opened', undo: async () => {
    if (context.getLocation() === to) context.navigate(before, {replace: true});
  }};
}

export const open = defineAction<OpenValues>({
  name: 'Open something', area: 'open', says: ['compactness', 'open topology', 'show my calendar', 'settings privacy'],
  class: 'runs', undo: 'none', offline: 'works', leaves: 'nothing', knows: ['paths'],
  reads: {
    cues: [{words: '^open', weight: .72}, {words: '^open up', weight: .72}, {words: '^go to', weight: .72}, {words: '^show', weight: .62},
      {words: '^show me', weight: .62}, {words: '^take me to', weight: .72}, {words: '^kholo', weight: .72}, {words: 'kholo$', weight: .72},
      {words: 'khol do$', weight: .72}, {words: 'dikhao$', weight: .66}, {words: '^only open', weight: .72}, {words: '^just open', weight: .72}],
    bare: .7, bareNeeds: [], slots: {path: 'takes', place: 'takes'}, text: 'none',
    make({values}) {
      const place = values.place ?? (values.path && pathPlace(values.path));
      return place && !(values.place && values.path) ? {values: {...place, path: values.path ?? null}, surer:.1} : null;
    },
  },
  needs: [], touches: () => null, button: () => 'Open', tells: values => values.title,
  async check(values,c) {
    if (values.command) {
      if (!/^\/(settings|research|read)(?:\s|$)/i.test(values.command)) return {ok:false,why:'not-allowed',says:'Unknown command.'};
      const {previewSearchCommands} = await import('../features/search/commands');
      return previewSearchCommands(values.command)[0]?.execute ? {ok:true} : {ok:false,why:'not-allowed',says:'This page isn’t available.'};
    }
    if (!/^\/(?![/\\])/.test(values.to) || /[\u0000-\u001f\\]/.test(values.to)) return {ok:false,why:'not-allowed',says:'Unknown page.'};
    return c.online === false ? {ok:true} : await checkPath(values.path) ?? {ok:true};
  },
  async run(values, context) {
    if (values.command) {
      const {previewSearchCommands,runSearchCommand} = await import('../features/search/commands');
      context.assertCurrent();
      return runSearchCommand(previewSearchCommands(values.command)[0],context);
    }
    return goTo(values.to, values.title, context);
  },
});

export const openAddress = defineAction<AddressValues>({
  name: 'Open a web page', area: 'open', says: ['topology.example', 'https://arxiv.org/abs/1234.5678'],
  class: 'runs', undo: 'none', offline: 'needs', leaves: 'web', knows: [],
  reads: {cues: [{words: '^open', weight: .3}, {words: '^go to', weight: .3}], bare: .97, bareNeeds: ['url'], slots: {url: 'needs'}, text: 'none',
    make({values}) {return values.url ? {values: {url: values.url, host: new URL(values.url).host}} : null;}},
  needs: [], touches: () => null, button: () => 'Go', tells: values => values.host,
  async check(values, context) {
    const url = new URL(values.url);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
      return {ok: false, why: 'not-allowed', says: 'This link is not a supported web address.'};
    return context.openAddress ? {ok: true} : {ok: false, why: 'not-allowed', says: 'Pages cannot be opened here.'};
  },
  async run(values, context) {await context.openAddress!(values.url); return {message: values.host + ' opened', undo: null};},
});
