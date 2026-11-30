import { writeFile } from 'node:fs/promises'
import { moneyEngineSourceFingerprint } from './source.ts'
import { moneyEngineCodeSha256 } from '../../supabase/functions/money-engine/source.ts'
import type { Stage } from './worlds.ts'

const stage = (process.argv[2] ?? 'validation') as Stage
const output = process.argv[3]
const sourceSha256=await moneyEngineSourceFingerprint()
if(sourceSha256!==moneyEngineCodeSha256) throw new Error('Refresh the Money engine source manifest before generating a report.')
const {runWorlds}=await import('./worlds.ts')
const result = { ...runWorlds(stage), policyVersion:'money-prob-1',targetAlpha:.05,sourceSha256 }
if(sourceSha256!==await moneyEngineSourceFingerprint()) throw new Error('Money model code changed during the run.')
const json = JSON.stringify(result,null,2)+'\n'
if(output) await writeFile(output,json)
else process.stdout.write(json)
