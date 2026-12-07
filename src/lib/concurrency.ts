/** Map over items with at most `limit` promises in flight. Preserves order. */
export const mapWithConcurrency = async <T, R>(
    items: readonly T[],
    limit: number,
    fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> => {
    const results = new Array<R>(items.length)
    let cursor = 0
    const worker = async () => {
        while (cursor < items.length) {
            const i = cursor++
            results[i] = await fn(items[i] as T, i)
        }
    }
    await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker))
    return results
}

export const chunk = <T>(items: readonly T[], size: number): T[][] => {
    const out: T[][] = []
    for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
    return out
}
