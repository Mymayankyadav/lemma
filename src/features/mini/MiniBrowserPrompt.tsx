import {Button} from '../../ui/v7/Controls';
import {Sheet} from '../../ui/v7/Sheet';
import {useMiniBrowserPrompt} from './browser';
import {browserLinkLabels} from './browserPreferences';
import './mini-browser-prompt.css';

export function MiniBrowserPrompt() {
  const prompt = useMiniBrowserPrompt();
  if (!prompt) return null;
  return <Sheet open title="Open link in" className="mini-browser-prompt" onClose={() => prompt.choose(null)}>
    <div className="grid gap-3">
      <Button data-v7-autofocus="true" onClick={() => prompt.choose('mini')}>{browserLinkLabels.mini}</Button>
      <Button onClick={() => prompt.choose('full')}>{browserLinkLabels.full}</Button>
      <Button variant="ghost" onClick={() => prompt.choose(null)}>Cancel</Button>
    </div>
  </Sheet>;
}
