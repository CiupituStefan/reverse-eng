package app.custos.agent.domain

import app.custos.agent.domain.RawUsageEvent.Kind.END_ALL
import app.custos.agent.domain.RawUsageEvent.Kind.PAUSED
import app.custos.agent.domain.RawUsageEvent.Kind.RESUMED
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class UsageAggregatorTest {
    private fun ev(pkg: String, t: Long, k: RawUsageEvent.Kind, cls: String = "Main") = RawUsageEvent(pkg, cls, t, k)
    private val agg = UsageAggregator()

    @Test
    fun `simple sequential apps`() {
        val r = agg.aggregate(
            listOf(ev("a", 1_000, RESUMED), ev("a", 61_000, PAUSED), ev("b", 62_000, RESUMED), ev("b", 122_000, PAUSED)),
            0, 200_000,
        )
        assertEquals(listOf(UsageSession("a", 1_000, 61_000), UsageSession("b", 62_000, 122_000)), r.completed)
        assertEquals(60, r.completed[0].durationSec)
        assertTrue(r.open.isEmpty())
        assertEquals(200_000, r.nextCursor(200_000))
    }

    @Test
    fun `activity transitions inside one app are merged`() {
        val r = agg.aggregate(
            listOf(ev("a", 0, RESUMED, "A1"), ev("a", 10_000, PAUSED, "A1"), ev("a", 10_500, RESUMED, "A2"), ev("a", 30_000, PAUSED, "A2")),
            0, 60_000,
        )
        assertEquals(listOf(UsageSession("a", 0, 30_000)), r.completed)
    }

    @Test
    fun `overlapping resume of second activity keeps session open until last pause`() {
        val r = agg.aggregate(
            listOf(ev("a", 0, RESUMED, "A1"), ev("a", 5_000, RESUMED, "A2"), ev("a", 6_000, PAUSED, "A1"), ev("a", 20_000, PAUSED, "A2")),
            0, 60_000,
        )
        assertEquals(listOf(UsageSession("a", 0, 20_000)), r.completed)
    }

    @Test
    fun `screen off closes everything`() {
        val r = agg.aggregate(listOf(ev("a", 0, RESUMED), ev("android", 40_000, END_ALL)), 0, 60_000)
        assertEquals(listOf(UsageSession("a", 0, 40_000)), r.completed)
        assertTrue(r.open.isEmpty())
    }

    @Test
    fun `pause without resume counts from window start`() {
        val r = agg.aggregate(listOf(ev("a", 30_000, PAUSED)), 10_000, 60_000)
        assertEquals(listOf(UsageSession("a", 10_000, 30_000)), r.completed)
    }

    @Test
    fun `open session is clipped and moves the cursor back`() {
        val r = agg.aggregate(listOf(ev("a", 0, RESUMED), ev("a", 5_000, PAUSED), ev("b", 50_000, RESUMED)), 0, 90_000)
        assertEquals(listOf(UsageSession("a", 0, 5_000)), r.completed)
        assertEquals(listOf(UsageSession("b", 50_000, 90_000)), r.open)
        assertEquals(50_000, r.nextCursor(90_000))
        assertEquals(mapOf("a" to 5L, "b" to 40L), r.totalsByPackage())
    }

    @Test
    fun `split screen tracks both apps`() {
        val r = agg.aggregate(
            listOf(ev("a", 0, RESUMED), ev("b", 1_000, RESUMED), ev("a", 21_000, PAUSED), ev("b", 31_000, PAUSED)),
            0, 60_000,
        )
        assertEquals(listOf(UsageSession("a", 0, 21_000), UsageSession("b", 1_000, 31_000)), r.completed)
    }

    @Test
    fun `ignored packages and out-of-window events are skipped`() {
        val r = UsageAggregator(ignoredPackages = setOf("me")).aggregate(
            listOf(ev("me", 0, RESUMED), ev("me", 10_000, PAUSED), ev("x", 500_000, RESUMED)), 0, 60_000,
        )
        assertTrue(r.completed.isEmpty())
        assertTrue(r.open.isEmpty())
    }

    @Test
    fun `client event id is stable per session start`() {
        val s = UsageSession("a", 1000, 2000)
        assertEquals(UsageAggregator.clientEventId(s), UsageAggregator.clientEventId(s.copy(endMs = 9999)))
        assertNotEquals(UsageAggregator.clientEventId(s), UsageAggregator.clientEventId(s.copy(startMs = 1001)))
    }

    @Test
    fun `event type mapping`() {
        assertEquals(RESUMED, RawUsageEvent.kindOf(1))
        assertEquals(PAUSED, RawUsageEvent.kindOf(2))
        assertEquals(PAUSED, RawUsageEvent.kindOf(23))
        assertEquals(END_ALL, RawUsageEvent.kindOf(16))
        assertEquals(END_ALL, RawUsageEvent.kindOf(26))
        assertEquals(RawUsageEvent.Kind.OTHER, RawUsageEvent.kindOf(5))
    }
}
