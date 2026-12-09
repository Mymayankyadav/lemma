import {demoRowVisible} from './rowActions';

export type WebResult = {id: string; title: string; summary: string; external_url: string;
  source_kind: string; source_label: string; occurred_at?: string};

export const demoWebResults: readonly WebResult[] = [
  {id: 'paper', title: 'Notes on compact spaces', summary: 'A saved arXiv query result.',
    external_url: 'https://arxiv.org/abs/0000.01234', source_kind: 'arxiv', source_label: 'arXiv'},
  {id: 'video', title: 'Topology lecture series', summary: 'A public YouTube search result.',
    external_url: 'https://www.youtube.com/results?search_query=topology', source_kind: 'youtube', source_label: 'YouTube'},
];

export function visibleDemoWebResults() {
  return demoWebResults.filter(row => demoRowVisible({kind: 'activity', id: row.id}, new Date()));
}
