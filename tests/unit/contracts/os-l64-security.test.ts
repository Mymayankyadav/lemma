import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
import {describe,it,expect} from 'vitest'
import manifest from '../../../contracts/manifest.json'

const require=createRequire(import.meta.url)
const Ajv2020=require('ajv/dist/2020.js').default
const read=(path:string)=>JSON.parse(readFileSync(path,'utf8'))
const combined=read('docs/current/drive-v7/lemma-security-appointment-v1.schema.json')
const all=new Ajv2020({strict:true}).compile(combined)

describe('OS-L64 Security contracts',()=>{
  for(const name of ['request','join','appointment-status','case','assess']){
    it('registers and closes the '+name+' payload including all bounds',()=>{
      const schema='v2/security-'+name+'.schema.json'
      const fixtures='v2/security-'+name+'.fixtures.json'
      expect(manifest.extensions[0].schemas).toContainEqual({schema,fixtures})
      const individual=read('contracts/'+schema)
      const body={...individual}
      delete body.$schema
      delete body.$id
      expect(combined.oneOf).toContainEqual(body)
      const validate=new Ajv2020({strict:true}).compile(individual)
      const {valid,invalid}=read('contracts/'+fixtures)
      expect(valid.length).toBeGreaterThan(0)
      expect(invalid.length).toBeGreaterThan(0)
      for(const value of valid){
        expect(validate(value)).toBe(true)
        expect(all(value)).toBe(true)
      }
      for(const value of invalid){
        expect(validate(value)).toBe(false)
        expect(all(value)).toBe(false)
      }
    })
  }
})
