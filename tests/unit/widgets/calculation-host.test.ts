import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {LIMITS, runCalculation} from '../../../src/widgets/calculation'

class ModuleWorker {
  static created: ModuleWorker[] = []
  onmessage?: (event: {data: unknown}) => void
  onerror?: () => void
  onmessageerror?: () => void
  postMessage = vi.fn()
  terminate = vi.fn()
  constructor(readonly url: URL, readonly options: WorkerOptions) {
    ModuleWorker.created.push(this)
  }
  emit(data: unknown) { this.onmessage?.({data}) }
}

const request = {
  source: JSON.stringify({version: 1, inputs: {}, expression: {op: 'literal', unit: 'none', value: 7}}),
  bindings: '{}',
}
const response = {ok: true, type: {shape: 'scalar', unit: 'none', nullable: false}, value: 7, steps: 2}
const original = window.location.href
const setFlag = (enabled: boolean) => window.history.replaceState({}, '', enabled ? '/?flags=customViews' : '/?flags=-customViews')
const error = (code: string, phase = 'runtime') => ({ok: false, value: 'unknown', error: {phase, code}})

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('Worker', ModuleWorker)
  setFlag(true)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  window.history.replaceState({}, '', original)
  ModuleWorker.created = []
})

it('waits for the isolated module, passes only bounded strings and retires the worker', async () => {
  const pending = runCalculation({...request, extra: 'never sent'} as typeof request)
  const [worker] = ModuleWorker.created
  expect(worker.options.type).toBe('module')
  expect(worker.postMessage).not.toHaveBeenCalled()
  vi.advanceTimersByTime(200)
  worker.emit('ready')
  expect(worker.postMessage).toHaveBeenCalledExactlyOnceWith(request)
  worker.emit(response)
  await expect(pending).resolves.toEqual(response)
  expect(worker.terminate).toHaveBeenCalledOnce()
})

it('denies disabled, revoked and oversized requests before creating a worker', async () => {
  setFlag(false)
  await expect(runCalculation(request)).resolves.toEqual(error('disabled'))
  setFlag(true)
  await expect(runCalculation(request, AbortSignal.abort())).resolves.toEqual(error('revoked'))
  await expect(runCalculation({...request, source: 'x'.repeat(65537)})).resolves.toEqual(error('input_limit', 'compile'))
  await expect(runCalculation({...request, bindings: '₹'.repeat(44000)})).resolves.toEqual(error('input_limit'))
  expect(ModuleWorker.created).toHaveLength(0)
})

it('never falls back to execution on the calling thread', async () => {
  vi.stubGlobal('Worker', undefined)
  await expect(runCalculation(request)).resolves.toEqual(error('unavailable'))
  vi.stubGlobal('Worker', class { constructor() { throw new Error('blocked') } })
  await expect(runCalculation(request)).resolves.toEqual(error('unavailable'))
})

it('interrupts a hung worker at the host deadline, ignoring a late success', async () => {
  const pending = runCalculation(request)
  const [worker] = ModuleWorker.created
  worker.emit('ready')
  vi.advanceTimersByTime(LIMITS.milliseconds - 1)
  expect(worker.terminate).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(worker.terminate).toHaveBeenCalledOnce()
  worker.emit(response)
  await expect(pending).resolves.toEqual(error('timeout'))
})

it('times out a worker that never becomes ready without disclosing bindings', async () => {
  const pending = runCalculation(request)
  const [worker] = ModuleWorker.created
  vi.runAllTimers()
  worker.emit('ready')
  expect(worker.postMessage).not.toHaveBeenCalled()
  expect(worker.terminate).toHaveBeenCalledOnce()
  await expect(pending).resolves.toEqual(error('timeout'))
})

it('honors revocation immediately and rechecks the flag before exposing values', async () => {
  const controller = new AbortController()
  const first = runCalculation(request, controller.signal)
  const second = runCalculation(request)
  const [revoked, disabled] = ModuleWorker.created
  revoked.emit('ready')
  disabled.emit('ready')
  controller.abort()
  setFlag(false)
  revoked.emit(response)
  disabled.emit(response)
  await expect(first).resolves.toEqual(error('revoked'))
  await expect(second).resolves.toEqual(error('disabled'))
  expect(revoked.terminate).toHaveBeenCalledOnce()
  expect(disabled.terminate).toHaveBeenCalledOnce()
})

it('terminates workers on transport errors and reported budget exhaustion', async () => {
  const first = runCalculation(request), second = runCalculation(request)
  const [failed, exhausted] = ModuleWorker.created
  failed.onmessageerror?.()
  exhausted.emit('ready')
  exhausted.emit(error('step_limit'))
  await expect(first).resolves.toEqual(error('unavailable'))
  await expect(second).resolves.toEqual(error('step_limit'))
  expect(failed.terminate).toHaveBeenCalledOnce()
  expect(exhausted.terminate).toHaveBeenCalledOnce()
})
