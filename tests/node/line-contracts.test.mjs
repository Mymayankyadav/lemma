import assert from 'node:assert/strict';
import test from 'node:test';
import Ajv from 'ajv/dist/2020.js';
import common from '../../contracts/v1/common.schema.json' with {type:'json'};
import legacy from '../../contracts/v1/browser-step.schema.json' with {type:'json'};
import views from '../../contracts/v2/browser-view-step.schema.json' with {type:'json'};
import batch from '../../contracts/v3/browser-step.schema.json' with {type:'json'};

const schema = new Ajv({strict:false,validateFormats:false}).addSchema(common);
const step = schema.compile(legacy), steps = schema.compile(batch), view = schema.compile(views);
const progress = {step:1,total:60,title:'Introduction',line:'Check your course title'};
const click = {kind:'click',target_ref:'e1'};

test('v1 and v3 accept old steps with optional bounded plain progress',()=>{
  for (const candidate of [click,{...click,progress}]) assert.equal(step(candidate),true);
  for (const candidate of [{kind:'back'},{kind:'back',progress}]) assert.equal(steps([candidate]),true);
  for (const invalid of [{step:0},{total:61},{step:1.5},{title:'a'.repeat(41)},{line:'a'.repeat(81)},
    {line:'https://help.example/'},{line:'[label](url)'},{line:'x\ny'},{text:'arbitrary'}]) {
    const bad = {...progress,...invalid};
    assert.equal(step({...click,progress:bad}),false);
    assert.equal(steps([{kind:'back',progress:bad}]),false);
  }
});

test('old view phone refuses the new kind and current phone validates every closed box',()=>{
  const old = new Ajv({strict:false,validateFormats:false}).addSchema(common)
    .compile({...views,oneOf:views.oneOf.filter(arm=>arm.properties.kind.const!=='guide')});
  const say = {kind:'say',text:'Ready'};
  assert.equal(old(say),true);
  assert.equal(view(say),true);
  const box = {element_id:'pm:1',from:'you',title:'Introduction',text:'Write a line'};
  const guide = boxes => ({kind:'guide',boxes});
  assert.equal(old(guide([box])),false);
  assert.equal(view(guide([box,{...box,element_id:'pm:2',from:'empty'},
    {...box,element_id:'pm:3',from:'lemma',words:'Welcome',link:{label:'Source',url:'https://example.org/'}}])),true);
  for (const bad of [[],Array(41).fill(box),[{...box,words:'No'}],[{...box,from:'lemma'}],
    [{...box,title:'a'.repeat(61)}],[{...box,text:'a'.repeat(201)}],[{...box,from:'lemma',words:'x'.repeat(2001)}],
    [{...box,element_id:'e1'}],[{...box,text:'<b>Title</b>'}],[{...box,link:[]}],[{...box,click:'e1'}]]) {
    assert.equal(view(guide(bad)),false);
  }
});
