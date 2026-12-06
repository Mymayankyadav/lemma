// @vitest-environment node

import {expect, it} from 'vitest';
import {crashPlanFixture} from '../../../e2e/reader/crash-plan-fixture';

it.each([
  {},
  {failCreateResponse: true},
  {failAnswerResponseFor: 'loop'},
  {emptyAttachedCheckReads: 2},
  {timedTheorem: true},
  {autoAttachCheck: false},
  {failPlanCompletionResponse: true},
])('constructs the crash-plan browser fixture with options %j', async options => {
  const fixture = await crashPlanFixture(options);
  expect(fixture.winding).toBeDefined();
  expect(fixture.formula).toBeDefined();
  expect(fixture.theorem).toMatchObject({kind: 'theorem', source_id: fixture.ids.latex,
    parent_id: fixture.cauchy.id});
  const minutes = 'timedTheorem' in options && options.timedTheorem ? {original: 20, explained: 8, crash: 2} : {};
  expect(fixture.theorem.minutes).toEqual(minutes);
  expect(fixture.sections.filter(section => section.id === fixture.theorem.id).map(section => section.minutes)).toEqual([minutes]);
  expect(new Set(fixture.sections.map(section => section.id)).size).toBe(fixture.sections.length);
});
