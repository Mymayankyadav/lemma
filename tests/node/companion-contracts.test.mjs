import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import common from '../../contracts/v1/common.schema.json' with {type:'json'};
import view from '../../contracts/v2/browser-view-step.schema.json' with {type:'json'};
import capture from '../../contracts/v2/owner-capture.schema.json' with {type:'json'};
import {generateContracts} from '../../contracts/generate.mjs';
import owner from '../../contracts/v2/owner-message.schema.json' with {type:'json'};
import handoff from '../../contracts/v2/handoff-turn.schema.json' with {type:'json'};
import viewFixtures from '../../contracts/v2/browser-view-step.fixtures.json' with {type:'json'};
import ownerFixtures from '../../contracts/v2/owner-message.fixtures.json' with {type:'json'};
import handoffFixtures from '../../contracts/v2/handoff-turn.fixtures.json' with {type:'json'};

const require = createRequire(import.meta.url);
const Ajv2020 = require('ajv/dist/2020.js').default;
const ajv = new Ajv2020({strict:true});
ajv.addFormat('uuid',/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/iu);
ajv.addFormat('date-time',value => Number.isFinite(Date.parse(value)));
ajv.addFormat('date',/^\d{4}-\d{2}-\d{2}$/u);
for (const schema of [common,view,capture,owner,handoff]) ajv.addSchema(schema);

test('standalone schemas admit old and new companion fixtures and reject malformed wire shapes', () => {
  for (const [schema,fixtures] of [[view,viewFixtures],[owner,ownerFixtures],[handoff,handoffFixtures]]) {
    const validate = ajv.getSchema(schema.$id);
    for (const valid of fixtures.valid) assert.equal(validate(valid),true,JSON.stringify(validate.errors));
    for (const invalid of fixtures.invalid) assert.equal(validate(invalid),false,JSON.stringify(invalid));
  }
  const message = ajv.getSchema(owner.$id);
  assert.equal(message({...ownerFixtures.valid[0],place:'web'}),true);
  assert.equal(message({...ownerFixtures.valid[0],place:'private'}),false);
  const noAnswer = ajv.getSchema(owner.$id+'#/$defs/NoAnswer');
  for (const valid of ownerFixtures.validNoAnswer) assert.equal(noAnswer(valid),true);
  for (const invalid of ownerFixtures.invalidNoAnswer) assert.equal(noAnswer(invalid),false);
});

test('generated declarations contain the companion additions without replacing existing types', () => {
  const source = readFileSync(new URL('../../src/contracts/index.ts',import.meta.url),'utf8');
  assert.equal(source,generateContracts().ts);
  for (const type of ['BrowserViewAskOwnerV2','CompanionTabV2','CompanionNoAnswerV2','CompanionLinkV2','OwnerMessageV2','HandoffTurnV2']) {
    assert.match(source,new RegExp('export (?:type|interface) '+type+'\\b'));
  }
});
