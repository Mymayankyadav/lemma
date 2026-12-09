import {isFlagOn} from '../../flags';

export const researchEnabled = () => isFlagOn('researchRuns');

/** Mount Research through the existing Reader route while it has no Life route slot. */
export function researchHref(view: {runId?: string; setup?: boolean} = {}) {
  const params = new URLSearchParams({research: '1'});
  if (view.runId) params.set('run', view.runId);
  if (view.setup) params.set('new', '1');
  return `/read?${params}`;
}

export const researchId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?![\s\S])/;

export function isResearchReport(filename: string) {
  return filename.startsWith('research-report-') && filename.endsWith('.md') &&
    researchId.test(filename.slice('research-report-'.length, -'.md'.length));
}
