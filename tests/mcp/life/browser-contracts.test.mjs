import assert from 'node:assert/strict';
import test from 'node:test';
import common from '../../../contracts/v1/common.schema.json' with {type:'json'};
import legacyCommand from '../../../contracts/v1/device-command.fixtures.json' with {type:'json'};
import legacyStep from '../../../contracts/v1/browser-step.schema.json' with {type:'json'};
import legacyStepFixtures from '../../../contracts/v1/browser-step.fixtures.json' with {type:'json'};
import secureFill from '../../../contracts/v2/browser-step.schema.json' with {type:'json'};
import secureFillFixtures from '../../../contracts/v2/browser-step.fixtures.json' with {type:'json'};
import safetyResult from '../../../contracts/v2/browser-step-result.schema.json' with {type:'json'};
import safetyFixtures from '../../../contracts/v2/browser-step-result.fixtures.json' with {type:'json'};
import {browserSecureFillInput, phoneBrowserArgs, phonePayload, resultForBrowserCommand,
  validDeviceCommand, validDeviceResult} from '../../../supabase/functions/mcp/browser-wire.ts';
import {matchesInput} from '../../../supabase/functions/mcp/life-schema.ts';

function checkFixtures(validate, valid, invalid) {
  assert.ok(valid.length > 0);
  assert.ok(invalid.length > 0);
  for (const fixture of valid) assert.equal(validate(fixture), true, JSON.stringify(fixture));
  for (const fixture of invalid) assert.equal(validate(fixture), false, JSON.stringify(fixture));
}

test('v2 secure fill stays closed from browser_act through the existing signed act envelope', () => {
  const validatePublic = fixture => matchesInput(browserSecureFillInput,fixture);
  const validatePhone = phonePayload(secureFill.$defs.PhoneStep,secureFill.$id);
  const validateLegacy = phonePayload(legacyStep,legacyStep.$id);
  const act = legacyCommand.valid.find(command => command.kind === 'act');
  const {valid, invalid, validPhoneSteps, invalidPhoneSteps} = secureFillFixtures;
  checkFixtures(validatePublic, valid, invalid);
  checkFixtures(validatePhone, validPhoneSteps, invalidPhoneSteps);
  checkFixtures(validateLegacy, legacyStepFixtures.valid, legacyStepFixtures.invalid);

  for (const fixture of valid) {
    const {ref, kind} = fixture.secure_fill;
    const phoneArgs = phoneBrowserArgs('act',{steps:[fixture]});
    assert.deepEqual(phoneArgs,{steps:[{kind:'secure_fill',target_ref:ref,fill_kind:kind}]});
    assert.equal(validatePhone(phoneArgs.steps[0]),true);
  }
  for (const fixture of invalid) assert.equal(phoneBrowserArgs('act',{steps:[fixture]}),null);
  for (const fixture of [...valid, ...validPhoneSteps]) assert.equal(validateLegacy(fixture),false);
  for (const [expected, fixtures] of [[true, validPhoneSteps], [false, invalidPhoneSteps]]) {
    for (const fixture of fixtures) {
      const steps = [act.args.steps[0], fixture];
      assert.equal(validDeviceCommand({...act,args:{...act.args,steps}}),expected);
    }
  }
});

test('v2 safety receipts carry the six statuses and never a value', () => {
  const validate = phonePayload(safetyResult,safetyResult.$id);
  const validateWaiting = phonePayload(safetyResult.$defs.WaitingReason,safetyResult.$id);
  const validateLegacy = phonePayload(common.$defs.BrowserStepOutcome,common.$id);
  const {valid, invalid} = safetyFixtures;
  checkFixtures(validate, valid, invalid);
  assert.deepEqual(valid.map(row => row.outcome),[
    'passkey_required','code_waiting','your_turn_payment','filled','declined','expired',
  ]);
  assert.deepEqual(valid.map(row => row.outcome).filter(validateWaiting),[
    'passkey_required','code_waiting','your_turn_payment',
  ]);
  for (const fixture of valid) {
    assert.equal(validateLegacy(fixture),false);
    for (const field of ['value','password','code','pin','text','details','request_ref','audit']) {
      assert.equal(validate({...fixture,[field]:'fixture-secret'}),false,`${fixture.outcome}.${field}`);
    }
  }
});

test('signed v2 audit metadata keeps passkey evidence private and excludes secret values', () => {
  const validateAudit = phonePayload(safetyResult.$defs.Audit,safetyResult.$id);
  const validateAudits = phonePayload(safetyResult.$defs.AuditRecords,safetyResult.$id);
  const {validAudit, validFullAuditBatch, invalidAudit} = safetyFixtures;
  checkFixtures(validateAudit, validAudit, invalidAudit);
  assert.deepEqual(validAudit.map(row => row.event),[
    'code_filled','password_filled','approved_with_passkey',
  ]);
  assert.equal(validFullAuditBatch.length,10);
  checkFixtures(validateAudits,[validAudit,validFullAuditBatch],[
    [],[...validFullAuditBatch, validFullAuditBatch[0]],...invalidAudit.map(row => [row]),
  ]);
});

test('signed payment confirmation uses a result-only authority and never carries payment data', () => {
  const validateHandover = phonePayload(safetyResult.$defs.PaymentHandover,safetyResult.$id);
  const validateCompletion = phonePayload(safetyResult.$defs.PaymentCompletion,safetyResult.$id);
  const {validPaymentHandovers,invalidPaymentHandovers,validPaymentCompletions,invalidPaymentCompletions} = safetyFixtures;
  checkFixtures(validateHandover,validPaymentHandovers,invalidPaymentHandovers);
  checkFixtures(validateCompletion,validPaymentCompletions,invalidPaymentCompletions);
  const act = legacyCommand.valid.find(command => command.kind === 'act');
  const {device_id,session_id,protocol_version} = act;
  for (const completion of validPaymentCompletions) {
    const {command_id,payload:{step_index}} = completion;
    const authority = {kind:'payment_completion',device_id,session_id,command_id,protocol_version,step_index};
    assert.equal(validDeviceCommand(authority),true);
    assert.equal(validDeviceResult(completion),true);
    assert.equal(resultForBrowserCommand(authority,completion),true);
    assert.equal(resultForBrowserCommand({...authority,step_index:step_index+1},completion),false);
    assert.equal(resultForBrowserCommand({...act,command_id},completion),false);
  }
});

test('a full act receipt can carry a fill and a passkey approval for each step', () => {
  const act = legacyCommand.valid.find(command => command.kind === 'act');
  const steps = Array.from({length:5}, (_, index) => ({
    ...secureFillFixtures.validPhoneSteps[index % 2],target_ref:`e${index+1}`,
  }));
  const command = {...act,issued_at:'2026-12-03T09:59:58Z',args:{...act.args,steps}};
  const receipt = {
    outcome:'done',protocol_version:command.protocol_version,command_id:command.command_id,
    completed_at:act.issued_at,
    payload:{kind:'steps',results:steps.map((_, step_index) => ({step_index,outcome:'filled'}))},
  };
  const withAudit = audit => ({...receipt,payload:{...receipt.payload,audit}});
  const batch = safetyFixtures.validFullAuditBatch;
  assert.equal(resultForBrowserCommand(command,withAudit(batch)),true);
  assert.equal(validDeviceResult(withAudit([...batch,batch[0]])),false);
  assert.equal(resultForBrowserCommand(command,withAudit([...batch.slice(1),batch[2]])),false);
  const differentOrigin = {...batch[0],origin:'https://other.example.invalid'};
  assert.equal(resultForBrowserCommand(command,withAudit([differentOrigin,...batch.slice(1)])),false);
});
