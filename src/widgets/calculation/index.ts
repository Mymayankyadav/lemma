import {isFlagOn} from '../../flags'
import {LIMITS, failure, tooLarge, type CalculationRequest, type CalculationResult} from './types.ts'

export {LIMITS} from './types.ts'
export type {
  Bindings, Calculation, CalculationRequest, CalculationResult, CalculationValue,
  Expression, InputType, ResultType, Scalar, Unit,
} from './types.ts'

/**
 * The host supplies already-approved projections and aborts on loss of access.
 * The bootstrap timeout is separate so slow module loading never increases the
 * execution allowance. No worker means no calculation on the calling thread.
 */
export async function runCalculation(
  request: CalculationRequest,
  signal?: AbortSignal,
): Promise<CalculationResult> {
  if (signal?.aborted) return failure('revoked')
  if (!isFlagOn('customViews')) return failure('disabled')
  if (typeof Worker !== 'function') return failure('unavailable')
  if (typeof request?.source !== 'string') return failure('invalid_source', 'compile')
  const {source, bindings} = request
  if (tooLarge(source, LIMITS.sourceBytes)) return failure('input_limit', 'compile')
  if (typeof bindings !== 'string') return failure('invalid_input')
  if (tooLarge(bindings, LIMITS.inputBytes)) return failure('input_limit')

  let worker: Worker
  try {
    worker = new Worker(new URL('./calculation.worker.ts', import.meta.url), {type: 'module'})
  } catch {
    return failure('unavailable')
  }
  return new Promise(resolve => {
    let done = false
    let started: number | undefined
    const abort = () => finish(failure('revoked'))
    const timeout = () => finish(failure('timeout'))
    let timer = setTimeout(timeout, 2000)
    function finish(result: CalculationResult) {
      if (done) return
      done = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      worker.terminate()
      resolve(result)
    }
    signal?.addEventListener('abort', abort, {once: true})
    worker.onerror = worker.onmessageerror = () => finish(failure('unavailable'))
    worker.onmessage = ({data}: MessageEvent<'ready' | CalculationResult>) => {
      if (done) return
      if (signal?.aborted) return abort()
      if (!isFlagOn('customViews')) return finish(failure('disabled'))
      if (started === undefined) {
        if (data !== 'ready') return finish(failure('unavailable'))
        clearTimeout(timer)
        started = performance.now()
        timer = setTimeout(timeout, LIMITS.milliseconds)
        try { worker.postMessage({source, bindings}) }
        catch { finish(failure('unavailable')) }
        return
      }
      if (performance.now() - started >= LIMITS.milliseconds) return timeout()
      if (data === 'ready' || typeof data?.ok !== 'boolean') return finish(failure('unavailable'))
      finish(data)
    }
  })
}
