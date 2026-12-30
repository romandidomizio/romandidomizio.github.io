import { runBatch } from './verification-batch.js'

self.onmessage = ({data}) => {
    try {
        self.postMessage(data === 'ready' ? 'ready' : runBatch(data))
    } catch {
        self.postMessage(null)
    }
}
