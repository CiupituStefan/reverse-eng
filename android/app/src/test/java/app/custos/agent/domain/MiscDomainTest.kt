package app.custos.agent.domain

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.UUID

class MiscDomainTest {
    @Test
    fun `deterministic ids are stable valid v4 uuids`() {
        val a = DeterministicIds.fromKey("k")
        assertEquals(a, DeterministicIds.fromKey("k"))
        val u = UUID.fromString(a)
        assertEquals(4, u.version())
        assertEquals(2, u.variant())
        assertFalse(a == DeterministicIds.fromKey("k2"))
        assertEquals(4, UUID.fromString(DeterministicIds.random()).version())
    }

    @Test
    fun `battery event policy`() {
        val p = BatteryEventPolicy()
        val s = BatterySample(0.80, false, 0)
        assertTrue(p.shouldEmit(null, s))
        assertFalse(p.shouldEmit(s, s.copy(level = 0.78, atMs = 60_000)))
        assertTrue(p.shouldEmit(s, s.copy(level = 0.75, atMs = 60_000)))
        assertTrue(p.shouldEmit(s, s.copy(charging = true, atMs = 60_000)))
        assertTrue(p.shouldEmit(BatterySample(0.17, false, 0), BatterySample(0.14, false, 1000)))
        assertTrue(p.shouldEmit(s, s.copy(atMs = 3_600_000)))
    }

    @Test
    fun `permission state mapping and heartbeat caps`() {
        assertEquals(PermissionState.UNAVAILABLE, PermissionStates.of(false, true, true))
        assertEquals(PermissionState.GRANTED, PermissionStates.of(true, true, false))
        assertEquals(PermissionState.DENIED, PermissionStates.of(true, false, true))
        assertEquals(PermissionState.NOT_REQUESTED, PermissionStates.of(true, false, false))
        assertEquals(PermissionState.RESTRICTED, PermissionStates.of(true, false, true, policyRestricted = true))
        val many = (1..100).map { "P$it" to PermissionState.GRANTED } + ("x".repeat(150) to PermissionState.DENIED) + ("P1" to PermissionState.DENIED)
        val capped = PermissionStates.capForHeartbeat(many)
        assertEquals(64, capped.size)
        assertTrue(capped.all { it.first.length <= 100 })
    }

    @Test
    fun `iso time format`() {
        assertEquals("2026-11-29T14:03:00.000Z", IsoTime.format(IsoTime.parseOrNull("2026-11-29T14:03:00.000Z")!!))
    }
}
