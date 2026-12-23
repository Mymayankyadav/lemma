import assert from 'node:assert/strict'
import test from 'node:test'
import Ajv from 'ajv/dist/2020.js'
import schema from '../../contracts/v3/workflow-plan.schema.json' with {type:'json'}

const ajv = new Ajv({strict:false}).addSchema(schema)
const node = ajv.getSchema(schema.$id+'#/$defs/Node')
const resource = ajv.getSchema(schema.$id+'#/$defs/Resource')
const group = {node_id:'read_group',kind:'group',effect:'read',alias:'g_today',what:'date',
  changed_only:true,until:'all',if_missing:'skip',afterwards:'close'}

test('new groups are bounded closed read steps and do not extend the old phone contract',()=>{
  const old = structuredClone(schema)
  old.$defs.Node.oneOf = old.$defs.Node.oneOf.filter(n=>n.title!=='PlanGroup')
  const before = new Ajv({strict:false}).addSchema(old).getSchema(schema.$id+'#/$defs/Node')
  assert.equal(before(group),false)
  for(const verify of [node,before])assert.equal(verify({kind:'start',node_id:'start',effect:'none'}),true)
  for(const what of ['date','price','word','changes'])assert.equal(node({...group,what,...(what==='word'?{word:'fee'}:{})}),true)
  assert.equal(resource({alias:'g_today',kind:'tab_group',version:1,grant_ref:'g_today',ports:[]}),true)
  for(const invalid of [{effect:'write'},{count:5},{count:6},{count:0},{count:2.5},{private:true},{url:'https://example.org'},
    {what:'script'},{what:'word',word:'x\ny'},{changed_only:1},{until:'forever'},{afterwards:'press'},{if_missing:'retry'}]){
    assert.equal(node({...group,...invalid}),false,JSON.stringify(invalid))
  }
})
