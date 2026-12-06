import {expect, it} from 'vitest';
import {crashPlanFixture} from '../../../e2e/reader/crash-plan-fixture';

it.each([
  {},
  {failCreateResponse: true},
  {failAnswerResponseFor: 'loop'},
  {emptyAttachedCheckReads: 2},
])('constructs the crash-plan browser fixture with options %j', async options => {
  const fixture = await crashPlanFixture(options);
  expect(fixture.winding).toBeDefined();
  expect(fixture.formula).toBeDefined();
  expect(fixture.theorem).toMatchObject({kind: 'theorem', source_id: fixture.ids.latex,
    parent_id: fixture.cauchy.id, minutes: {original: 20, explained: 8, crash: 2}});
  expect(fixture.sections.filter(section => section.id === fixture.theorem.id)).toHaveLength(1);
  expect(new Set(fixture.sections.map(section => section.id)).size).toBe(fixture.sections.length);
});
