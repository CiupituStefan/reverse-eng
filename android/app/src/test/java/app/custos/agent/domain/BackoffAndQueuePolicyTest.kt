package app.custos.agent.domain

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.random.Random

class BackoffAndQueuePolicyTest {
    @Test
    fun `ceiling doubles and caps`() {
        val p = BackoffPolicy(baseMs = 1000, capMs = 10_000)
        assertEquals(1000, p.ceilingFor(0))
        assertEquals(2000, p.ceilingFor(1))
        assertEquals(8000, p.ceilingFor(3))
        assertEquals(10_000, p.ceilingFor(4))
        assertEquals(10_000, p.ceilingFor(100))
    }

    @Test
    fun `jitter stays within ceiling and varies`() {
        val p = BackoffPolicy(baseMs = 1000, capMs = 60_000, random = Random(42))
        val samples = (0 until 200).map { p.delayMs(3) }
        assertTrue(samples.all { it in 0..8000 })
        assertTrue(samples.toSet().size > 50)
    }

    @Test
    fun `retry-after is a floor`() {
        val p = BackoffPolicy(baseMs = 1000, capMs = 2000, random = Random(1))
        repeat(50) { assertTrue(p.delayMs(0, retryAfterSec = 30) >= 30_000) }
        assertEquals(120L, BackoffPolicy.parseRetryAfter(" 120 "))
        assertNull(BackoffPolicy.parseRetryAfter("Wed, 21 Oct 2026 07:28:00 GMT"))
        assertNull(BackoffPolicy.parseRetryAfter(null))
        assertNull(BackoffPolicy.parseRetryAfter("-5"))
    }

    @Test
    fun `batches never exceed 500`() {
        val b = QueuePolicy.batches((1..1201).toList())
        assertEquals(listOf(500, 500, 201), b.map { it.size })
        assertEquals((1..1201).toList(), b.flatten())
    }

    @Test
    fun `evicts items older than 7 days and above the item cap`() {
        val now = 10L * 24 * 3600 * 1000
        val old = QueuePolicy.Item(1, now - QueuePolicy.MAX_AGE_MS - 1)
        val items = listOf(old) + (2L..6L).map { QueuePolicy.Item(it, now - 1000 + it) }
        val ev = QueuePolicy.evictions(items, now, maxItems = 3)
        assertEquals(setOf(1L, 2L, 3L), ev)
    }

    @Test
    fun `overflow for incoming items`() {
        assertEquals(0, QueuePolicy.overflowFor(49_999, 1))
        assertEquals(1, QueuePolicy.overflowFor(50_000, 1))
        assertEquals(10, QueuePolicy.overflowFor(50_000, 10))
    }
}
