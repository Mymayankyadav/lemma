// @vitest-environment node
import {once} from 'node:events'
import {resolve} from 'node:path'
import {Worker} from 'node:worker_threads'
import {expect, it} from 'vitest'

it('runs the worker entry in an isolated thread and reports only a typed result or a plain error', async () => {
  const worker = new Worker(resolve('tests/unit/widgets/worker-fixture.mjs'), {execArgv: ['--experimental-strip-types']})
  try {
    expect(await once(worker, 'message')).toEqual(['ready'])
    const execute = async (expression: unknown) => {
      const source = JSON.stringify({version: 1, inputs: {}, expression})
      worker.postMessage({source, bindings: '{}'})
      return (await once(worker, 'message'))[0]
    }
    expect(await execute({op: 'literal', value: 7, unit: 'none'})).toMatchObject({ok: true, value: 7})
    expect(await execute({op: 'fetch'})).toEqual({
      ok: false, value: 'unknown', error: {phase: 'compile', code: 'invalid_tree'},
    })
  } finally {
    await worker.terminate()
  }
})
