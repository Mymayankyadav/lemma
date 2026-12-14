import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import test from 'node:test';
import secureFill from '../../../contracts/v2/browser-step.fixtures.json' with {type:'json'};
import views from '../../../contracts/v2/browser-view-step.fixtures.json' with {type:'json'};
import sites from '../../../contracts/v2/site-access-request.fixtures.json' with {type:'json'};
import catalog from '../../fixtures/cobrowse/tools-list.json' with {type:'json'};
import {lifeTools} from '../../../supabase/functions/mcp/life-profile.ts';
import {matchesInput} from '../../../supabase/functions/mcp/life-schema.ts';
import {phoneBrowserArgs} from '../../../supabase/functions/mcp/browser-wire.ts';
import {session} from './cobrowse-fixture.mjs';

const require = createRequire(import.meta.url);
const Ajv2020 = require('ajv/dist/2020.js').default;
const validator = new Ajv2020({strict:true});
validator.addFormat('uuid',/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/iu);
validator.addFormat('date-time',value => Number.isFinite(Date.parse(value)));
validator.addFormat('date',/^\d{4}-\d{2}-\d{2}$/u);
const discovered = name => validator.compile(catalog.find(tool => tool.name === name).inputSchema);

function checkCases(name, valid, invalid) {
  const accepts = discovered(name);
  for (const [expected,examples] of [[true,valid],[false,invalid]]) {
    for (const [index,example] of examples.entries()) {
      const label = `${name} ${expected ? 'accepts' : 'rejects'} example ${index}`;
      assert.equal(matchesInput(lifeTools[name].inputSchema,example),expected,`call admission ${label}`);
      assert.equal(accepts(example),expected,`discovery ${label}`);
    }
  }
}

test('compact browser_read requires the exact fields of every old and new operation', () => {
  checkCases('browser_read',[
    {op:'attach',code:'QX7-K2P'},
    {op:'next',session},
    {op:'next',session,waitSec:25},
    {op:'snapshot',session},
    {op:'tabs',session},
    {op:'history',session},
    {op:'history',session,limit:20},
    {op:'capture',capture_id:session},
    {op:'captures'},
    {op:'captures',since:'2026-12-08T10:00:00Z'},
    {op:'turn',code:'QX7-K2P'},
    {op:'media_info'},
    {op:'media_info',tab:'tab-1'},
    {op:'media_info',session,tab:'t'.repeat(128)},
  ],[
    {op:'attach'},
    {op:'attach',code:'not-a-code'},
    {op:'attach',code:'QX7-K2P',session},
    {op:'next',session,waitSec:26},
    {op:'next',session,limit:1},
    {op:'snapshot'},
    {op:'snapshot',session,url:'https://example.invalid'},
    {op:'tabs',session,waitSec:1},
    {op:'history',session,limit:21},
    {op:'history',session,waitSec:1},
    {op:'capture'},
    {op:'capture',capture_id:session,session},
    {op:'captures',session},
    {op:'turn',code:'QX7-K2P',session},
    {op:'media_info',tab:''},
    {op:'media_info',tab:'t'.repeat(129)},
    {op:'media_info',limit:1},
  ]);
});

test('compact browser_act preserves the Drive step alternatives and secure-fill fields', () => {
  const act = steps => ({session,steps});
  const validSteps = [
    {navigate:'e1'},{click:'e1'},{scroll:'down'},{type:'e1',text:'💬'.repeat(300)},
    {select:'e1',value:'choice_1'},...secureFill.valid,
  ];
  checkCases('browser_act',[
    ...validSteps.map(step => act([step])),act(validSteps.slice(0,5)),
  ],[
    act([]),act([{}]),act([{navigate:'e1',click:'e2'}]),act([{navigate:'e1',text:'stray'}]),
    act([{type:'e1'}]),act([{type:'e1',text:''}]),act([{type:'e1',text:'💬'.repeat(301)}]),
    act([{type:'e1',text:'valid',submit:true}]),act([{select:'e1',value:'choice_1',ref:'e2'}]),
    act([{select:'e1',value:'x'.repeat(65)}]),act([{click:'e123456'}]),
    act([{type:'e1',text:'valid',kind:'say'}]),act(validSteps.slice(0,6)),
    ...secureFill.invalid.map(step => act([step])),
  ]);
});

test('discovery exposes bounded view fields and call admission enforces every view fixture', () => {
  const accepts = discovered('browser_act');
  const act = steps => ({session,steps});
  for (const step of views.valid) assert.equal(accepts(act([step])),true,step.kind);
  for (const step of [...views.invalid,...views.invalidSemantic]) assert.equal(phoneBrowserArgs('act',act([step])),null);

  const rectangle = {x:10,y:24,w:190,h:85};
  const mark = {type:'box',target:{capture_id:session,rect:rectangle},label:'Shown row'};
  assert.equal(accepts(act([{kind:'say',text:'💬'.repeat(4000)}])),true);
  assert.equal(accepts(act([{kind:'annotate',marks:[mark]}])),true);
  for (const step of [
    {kind:'evaluate',script:'fixture'},
    {kind:'say',text:'💬'.repeat(4001)},
    {kind:'say',refs:[{n:1,element_id:'pm:table',quote:'q'.repeat(201)}]},
    {kind:'annotate',marks:Array(13).fill(mark)},
    {kind:'annotate',marks:[{...mark,label:'x'.repeat(81)}]},
    {kind:'annotate',marks:[{...mark,target:{...mark.target,rect:{...rectangle,w:-1}}}]},
    {kind:'highlight',element_ids:Array(51).fill('pm:table')},
  ]) assert.equal(accepts(act([step])),false,step.kind);
  assert.equal(accepts(act(Array(6).fill(views.valid[0]))),false);
});

test('compacted site requests still enforce exact origin, UUID and reason boundaries', () => {
  const prototype = sites.valid[0];
  const label = 'a'.repeat(63);
  const longestHost = [label,label,label,'z'.repeat(61)].join('.');
  checkCases('browser_request_site',[
    ...sites.valid,{...prototype,origin:`https://${longestHost}:65535`},
  ],[
    ...sites.invalid,
    ...['https://-site.example','https://site-.example','https://site.example:65536',
      'https://site.example:443','https://site.example:00080',`https://a${longestHost}`,
    ].map(origin => ({...prototype,origin})),
    {...prototype,request_id:'A0000000-0000-4000-8000-000000000102'},
    {...prototype,request_id:`${prototype.request_id}\n`},
  ]);
});

test('shared discovery closure preserves the access discriminators and rejects fields from other branches', () => {
  checkCases('access',[
    {op:'status'},{op:'status',handle:session},{op:'stop'},
    {op:'request',kind:'watch',task:'Read the current tab'},
    {op:'request',kind:'drive',task:'Open the reference',minutes:15},
    {op:'request',kind:'lookup',sources:['catalog'],purpose:'Read prices',minutes:30},
  ],[
    {},{op:'stop',handle:session},{op:'status',kind:'lookup'},
    {op:'request',kind:'watch',task:'Read the current tab',sources:['catalog']},
    {op:'request',kind:'drive',task:'Open the reference',minutes:30},
    {op:'request',kind:'lookup',sources:['catalog'],purpose:'Read prices',task:'Extra'},
  ]);
});
