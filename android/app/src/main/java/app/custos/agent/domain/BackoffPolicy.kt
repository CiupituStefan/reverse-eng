package app.custos.agent.domain

import kotlin.random.Random

/**
 * Exponential backoff with "full jitter" (AWS architecture blog), honouring Retry-After.
 * delay = random(0 .. min(cap, base * 2^attempt)), but never less than Retry-After.
 */
class BackoffPolicy(
    private val baseMs: Long = 30_000,
    private val capMs: Long = 60 * 60_000,
    private val random: Random = Random.Default,
) {
    fun ceilingFor(attempt: Int): Long {
        val shift = attempt.coerceIn(0, 30)
        val exp = baseMs.toDouble() * (1L shl shift).toDouble()
        return minOf(capMs.toDouble(), exp).toLong()
    }

    /** @param attempt 0 for the first retry. @param retryAfterSec server hint (429/503). */
    fun delayMs(attempt: Int, retryAfterSec: Long? = null): Long {
        val ceiling = ceilingFor(attempt)
        val jittered = if (ceiling <= 0) 0 else random.nextLong(0, ceiling + 1)
        val floor = (retryAfterSec ?: 0).coerceAtLeast(0) * 1000
        return maxOf(jittered, floor)
    }

    companion object {
        /** Parses a Retry-After header: delta-seconds (HTTP-date form is treated as unknown). */
        fun parseRetryAfter(header: String?): Long? = header?.trim()?.toLongOrNull()?.takeIf { it >= 0 }
    }
}
