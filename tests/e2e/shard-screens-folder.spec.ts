import {test,expect} from '@playwright/test'
import {existsSync,mkdirSync,writeFileSync} from 'node:fs'

// Incident #1932. CI uploads test-results/screens/ from every e2e shard and fails the shard when that folder is
// missing. Which tests land in a shard moves whenever tests are added, so a shard can end up with no test that
// saves a screenshot (main run 46928533809, shard 7). Playwright clears test-results before it loads the spec files,
// and every shard loads every spec file before it picks its own tests, so this note is written in each run whatever
// tests that shard holds. Nothing reads it: the screenshot checks read only their own sub-folders, such as
// test-results/screens/stress.
const folder='test-results/screens'
const note=folder+'/README.txt'
mkdirSync(folder,{recursive:true})
writeFileSync(note,'Screenshots saved by this Playwright run. This note keeps the folder present when no test in a shard saves one.\n')

test('the screens folder is still there when tests run, so every shard can upload it',()=>{
 expect(existsSync(note)).toBe(true)
})
