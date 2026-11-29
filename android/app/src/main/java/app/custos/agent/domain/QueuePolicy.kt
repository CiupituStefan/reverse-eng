package app.custos.agent.domain

/** Bounds from API section 6.5 / 3.4. */
object QueuePolicy {
    const val MAX_BATCH = 500
    const val MAX_ITEMS = 50_000
    const val MAX_AGE_MS = 7L * 24 * 60 * 60 * 1000
    const val MAX_DATA_BYTES = 8 * 1024

    /** Splits [items] into batches of at most [max] while preserving order. */
    fun <T> batches(items: List<T>, max: Int = MAX_BATCH): List<List<T>> {
        require(max in 1..MAX_BATCH)
        return items.chunked(max)
    }

    data class Item(val id: Long, val createdAtMs: Long)

    /**
     * Returns the ids that must be evicted so the queue holds no item older than [MAX_AGE_MS]
     * and at most [MAX_ITEMS] items (oldest evicted first).
     */
    fun evictions(items: List<Item>, nowMs: Long, maxItems: Int = MAX_ITEMS, maxAgeMs: Long = MAX_AGE_MS): Set<Long> {
        val out = LinkedHashSet<Long>()
        val cutoff = nowMs - maxAgeMs
        items.filter { it.createdAtMs < cutoff }.forEach { out += it.id }
        val remaining = items.filter { it.id !in out }.sortedWith(compareBy({ it.createdAtMs }, { it.id }))
        val overflow = remaining.size - maxItems
        if (overflow > 0) remaining.take(overflow).forEach { out += it.id }
        return out
    }

    /** How many items to delete (oldest first) to make room for [incoming] new ones. */
    fun overflowFor(currentCount: Int, incoming: Int, maxItems: Int = MAX_ITEMS): Int =
        (currentCount + incoming - maxItems).coerceAtLeast(0)
}
