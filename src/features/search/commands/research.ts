import {recentSession} from '../../../ui/v7/recentScope';
import {researchEnabled, researchHref} from '../../research/links';
import type {SearchCommand} from './types';

export const researchCommand: SearchCommand = {
  name: 'research',
  usage: '/research question',
  enabled: researchEnabled,
  preview(args) {
    const question = args.slice(0, 1000);
    const researchSession = recentSession();
    return {
      title: question ? `Research “${question}” with Claude` : 'New research with Claude',
      detail: 'Open Research setup',
      async execute(context) {
        context.assertCurrent();
        if (researchSession !== recentSession()) throw Error('Your account changed. Reopen search to try again.');
        if (!researchEnabled()) throw Error('Research is disabled.');
        const previous = context.getLocation();
        const to = researchHref({setup: true});
        context.navigate(to, {state: {question,researchSession}});
        return {message: 'Research setup opened', async undo() {
          if (context.getLocation() === to) context.navigate(previous, {replace: true});
        }};
      },
    };
  },
};
