package app.custos.agent.domain

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZonedDateTime

class PolicyViolationDetectorTest {
    private val zone = ZoneId.of("Europe/Bucharest")
    private fun at(h: Int, m: Int = 0) = ZonedDateTime.of(2026, 11, 29, h, m, 0, 0, zone).toInstant().toEpochMilli()
    private val detector = PolicyViolationDetector(zone)

    @Test
    fun `downtime parsing and midnight crossing`() {
        val dt = DowntimeWindow.parse(true, "22:00", "07:00", "Europe/Bucharest", ZoneId.of("UTC"))!!
        assertEquals(LocalTime.of(22, 0), dt.start)
        assertTrue(dt.contains(at(23)))
        assertTrue(dt.contains(at(3)))
        assertFalse(dt.contains(at(7)))
        assertFalse(dt.contains(at(12)))
        assertTrue(dt.contains(at(22)))
        assertTrue(dt.overlaps(at(21, 30), at(22, 30)))
        assertFalse(dt.overlaps(at(12), at(13)))
        assertNull(DowntimeWindow.parse(false, "22:00", "07:00", null, zone))
        assertNull(DowntimeWindow.parse(true, "25:00", "07:00", null, zone))
        // unknown timezone falls back
        assertEquals(zone, DowntimeWindow.parse(true, "08:00", "12:00", "Not/AZone", zone)!!.zone)
        // same-day window
        val day = DowntimeWindow.parse(true, "08:00", "12:00", null, zone)!!
        assertTrue(day.contains(at(9))); assertFalse(day.contains(at(13)))
    }

    @Test
    fun `detects blocked app, limit and downtime once per day`() {
        val rules = ParentalRules(
            dailyLimitsMinutes = mapOf("tiktok" to 60, "yt" to 30),
            blockedApps = setOf("game"),
            downtime = DowntimeWindow.parse(true, "22:00", "07:00", null, zone),
        )
        val sessions = listOf(
            UsageSession("game", at(15), at(15, 5)),
            UsageSession("chat", at(22, 10), at(22, 20)),
            UsageSession("launcher", at(23), at(23, 10)),
        )
        val totals = mapOf("tiktok" to 3600L, "yt" to 1000L)
        val v = detector.detect(rules, sessions, totals, at(23, 30), emptySet(), exempt = setOf("launcher"))
        assertEquals(
            setOf(ViolationRule.APP_BLOCKED to "game", ViolationRule.LIMIT_REACHED to "tiktok", ViolationRule.DOWNTIME to "chat"),
            v.map { it.rule to it.packageName }.toSet(),
        )
        assertTrue(v.all { it.dedupKey.endsWith("|2026-11-29") })
        // Already reported -> nothing new
        val again = detector.detect(rules, sessions, totals, at(23, 40), v.map { it.dedupKey }.toSet(), setOf("launcher"))
        assertTrue(again.isEmpty())
    }

    @Test
    fun `no rules means no violations and pruning keeps only today`() {
        assertTrue(detector.detect(ParentalRules(), listOf(UsageSession("a", at(1), at(2))), mapOf("a" to 99999L), at(3), emptySet(), emptySet()).isEmpty())
        val kept = PolicyViolationDetector.pruneReported(setOf("X|a|2026-11-28", "Y|b|2026-11-29"), LocalDate.of(2026, 11, 29))
        assertEquals(setOf("Y|b|2026-11-29"), kept)
    }
}
