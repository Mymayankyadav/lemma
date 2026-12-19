// Bridge only the two dedicated-worker messaging primitives to a real Node thread.
import {parentPort} from 'node:worker_threads'
globalThis.self = {postMessage: data => parentPort.postMessage(data)}
await import('../../../src/widgets/calculation/calculation.worker.ts')
parentPort.on('message', data => self.onmessage({data}))
