// Run the same external module worker used by the browser in a Node thread.
import { parentPort } from 'node:worker_threads'

globalThis.self = {postMessage: message => parentPort.postMessage(message)}
await import('../../js/verification-worker.js')
parentPort.on('message', data => self.onmessage({data}))
