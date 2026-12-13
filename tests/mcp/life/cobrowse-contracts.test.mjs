import assert from 'node:assert/strict';
import test from 'node:test';
import legacyCommands from '../../../contracts/v1/device-command.fixtures.json' with {type:'json'};
import steps from '../../../contracts/v2/browser-view-step.schema.json' with {type:'json'};
import stepFixtures from '../../../contracts/v2/browser-view-step.fixtures.json' with {type:'json'};
import captureFixtures from '../../../contracts/v2/owner-capture.fixtures.json' with {type:'json'};
import mediaFixtures from '../../../contracts/v2/media-info.fixtures.json' with {type:'json'};
import turnFixtures from '../../../contracts/v2/handoff-turn.fixtures.json' with {type:'json'};
import siteRule from '../../../contracts/v2/site-rule.schema.json' with {type:'json'};
import siteRuleFixtures from '../../../contracts/v2/site-rule.fixtures.json' with {type:'json'};
import {browserContractSchemas} from '../../../supabase/functions/mcp/browser-contract-schema.ts';
import {projectMediaInfo,validHandoffTurn,validMediaInfo,validOwnerCapture} from '../../../supabase/functions/mcp/browser-cobrowse-wire.ts';
import {phoneBrowserArgs,phonePayload,resultForBrowserCommand,validBrowserViewStep,validDeviceCommand,
  validDeviceResult} from '../../../supabase/functions/mcp/browser-wire.ts';
import {matchesInput} from '../../../supabase/functions/mcp/life-schema.ts';

const legacyAct = legacyCommands.valid.find(command => command.kind === 'act');
const act = viewSteps => ({...legacyAct,args:{steps:viewSteps}});

function checkFixtures(validate, {valid,invalid,invalidSemantic = []}) {
  assert.ok(valid.length > 0);
  assert.ok(invalid.length > 0);
  for (const [index,fixture] of valid.entries()) assert.equal(validate(fixture),true,`valid[${index}]`);
  for (const [index,fixture] of invalid.entries()) assert.equal(validate(fixture),false,`invalid[${index}]`);
  for (const [index,fixture] of invalidSemantic.entries()) assert.equal(validate(fixture),false,`invalidSemantic[${index}]`);
}

test('view steps keep their wire shape from browser_act through the phone command', () => {
  const {valid,invalid,invalidSemantic} = stepFixtures;
  checkFixtures(phonePayload(steps,steps.$id),stepFixtures);
  checkFixtures(validBrowserViewStep,stepFixtures);
  assert.deepEqual(valid.map(step => step.kind),['say','annotate','clear_marks','highlight','dim','hide','scroll_to','say','ask_owner','ask_owner']);
  for (const step of valid) {
    const args = phoneBrowserArgs('act',{steps:[step]});
    assert.deepEqual(args,{steps:[step]});
    assert.equal(validDeviceCommand({...legacyAct,args}),true);
  }
  for (const step of [...invalid,...invalidSemantic]) {
    assert.equal(phoneBrowserArgs('act',{steps:[step]}),null);
    assert.equal(validDeviceCommand(act([step])),false);
  }
  assert.equal(validDeviceCommand(act(valid.slice(0,5))),true);
  assert.equal(validDeviceCommand(act(valid.slice(0,6))),false);
  assert.equal(phoneBrowserArgs('act',{steps:valid.slice(0,6)}),null);
});

test('the secure-field fixture uses an indexed refusal bound to the view command', () => {
  const {session_mode,secure_field_element_ids,step,expected} = stepFixtures.invalidContext
    .find(fixture => fixture.expected.code === 'secure_field');
  assert.equal(session_mode,'watch');
  assert.equal(validBrowserViewStep(step),true);
  assert.deepEqual(step.marks.map(mark => mark.target.element_id),secure_field_element_ids);

  const indexedRefusal = {step_index:0,...expected};
  const validateRefusal = phonePayload(steps.$defs.SecureFieldRefusal,steps.$id);
  assert.equal(validateRefusal(indexedRefusal),true);
  assert.equal(validateRefusal({...indexedRefusal,target:secure_field_element_ids[0]}),false);
  const result = {
    protocol_version:legacyAct.protocol_version,command_id:legacyAct.command_id,completed_at:'2026-12-08T10:00:01Z',
    outcome:'refused',payload:{kind:'steps',results:[indexedRefusal]},
  };
  assert.equal(validDeviceResult(result),true);
  assert.equal(resultForBrowserCommand(act([step]),result),true);
  assert.equal(resultForBrowserCommand(legacyAct,result),false);
  assert.equal(resultForBrowserCommand(act([step]),{
    ...result,payload:{...result.payload,results:[{...indexedRefusal,value:'fixture-secret'}]},
  }),false);
});

test('the capture fixtures pass the relay checks for image bounds, privacy and cleaned outlines', () => {
  checkFixtures(validOwnerCapture,captureFixtures);
  const element = captureFixtures.valid.find(capture => capture.kind === 'element');
  for (const outline of [
    '<p><h2>Misordered tags</p></h2>',
    '<a href="javascript:alert(1)">Script link</a>',
    '<a href="javascript&#58;alert(1)">Encoded script link</a>',
    `<p>${'é'.repeat(8192)}</p>`,
  ]) assert.equal(validOwnerCapture({...element,outline}),false);
});

test('the hand-off and media fixtures use the relay validators with closed projections', () => {
  checkFixtures(validHandoffTurn,turnFixtures);
  checkFixtures(validMediaInfo,mediaFixtures);
  const {media:[direct]} = mediaFixtures.valid[0];
  const source = 'https://media.example.invalid/lecture.mp4';
  const wire = {media:[{...direct,title:source,licence:{...direct.licence,url:source}}]};
  assert.equal(validMediaInfo(wire),true);
  const [projected] = projectMediaInfo(wire).media;
  assert.equal(projected.title,undefined);
  assert.equal(projected.licence.url,undefined);
  assert.equal(projected.source,direct.source);
});

test('the media-save site rule uses the v2 wire shape and the existing exact origin bounds', () => {
  const inline = browserContractSchemas([siteRule]);
  const schema = inline(siteRule,siteRule.$id);
  checkFixtures(wire => matchesInput(schema,wire),siteRuleFixtures);
});
