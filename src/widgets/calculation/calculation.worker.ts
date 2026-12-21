import {evaluateRequest} from './evaluate.ts'
import type {CalculationRequest} from './types.ts'

self.onmessage = (event: MessageEvent<CalculationRequest>) => {
  self.postMessage(evaluateRequest(event.data))
}
self.postMessage('ready')
