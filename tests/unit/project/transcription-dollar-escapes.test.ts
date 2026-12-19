import {expect, it} from 'vitest';
import {sourceTex} from '../../../src/features/project/transcriptionExport';
import type {TranscribedSourcePage} from '../../../src/data/types';

it('keeps a formula after paired backslashes and literal currency after an unpaired backslash', () => {
  const body = String.raw`- Path \\$x^2$ costs \\\$5; compare $$x+\$5$$.`;
  const page: TranscribedSourcePage = {sourceId: 'local', page: 1, label: '1', body, transcribedBy: 'claude', confidence: 'high'};
  expect(sourceTex('Example', [page])).toContain(
    String.raw`\par\textbullet\ Path \textbackslash{}\textbackslash{}$x^2$ costs \textbackslash{}\textbackslash{}\$5; compare $$x+\$5$$.`,
  );
});
