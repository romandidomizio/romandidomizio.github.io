// Stop siblings and ignore late results, including uncancelable imports.
export async function withDeadline(start, parent, ms = 9000) {
    if (parent?.aborted) throw parent.reason;
    const attempt = new AbortController();
    const { signal } = attempt;
    const abort = () => attempt.abort();
    parent?.addEventListener('abort', abort);
    const timer = setTimeout(abort, ms);
    try {
        const stopped = new Promise((_, reject) => {
            signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        });
        const ready = (async () => start(signal))();
        return await Promise.race([ready, stopped]);
    } catch (error) {
        abort();
        throw error;
    } finally {
        clearTimeout(timer);
        parent?.removeEventListener('abort', abort);
    }
}
