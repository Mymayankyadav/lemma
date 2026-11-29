import { writeFile } from 'node:fs/promises'
import { runWorlds } from './worlds.ts'
import type { Stage } from './worlds.ts'

const stage = (process.argv[2] ?? 'validation') as Stage
const output = process.argv[3]
const result = runWorlds(stage)
const json = JSON.stringify(result,null,2)+'\n'
if(output) await writeFile(output,json)
else process.stdout.write(json)
