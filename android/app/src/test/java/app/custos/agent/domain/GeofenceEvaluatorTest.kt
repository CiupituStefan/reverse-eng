package app.custos.agent.domain

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class GeofenceEvaluatorTest {
    private val home = Geofence("g1", "Acasă", 44.4268, 26.1025, 150.0)
    private val ev = GeofenceEvaluator(hysteresisM = 20.0)

    @Test
    fun `haversine distance is accurate`() {
        // Bucharest -> Cluj-Napoca ~ 324 km
        val d = GeofenceEvaluator.distanceM(44.4268, 26.1025, 46.7712, 23.6236)
        assertTrue(d in 320_000.0..330_000.0)
        assertEquals(0.0, GeofenceEvaluator.distanceM(1.0, 1.0, 1.0, 1.0), 1e-6)
        // 0.001 deg latitude ~ 111 m
        assertEquals(111.2, GeofenceEvaluator.distanceM(44.0, 26.0, 44.001, 26.0), 0.5)
    }

    @Test
    fun `enter and exit with hysteresis`() {
        var state = emptyMap<String, Boolean>()
        // first fix inside -> ENTER
        var (ch, s) = ev.evaluate(listOf(home), 44.4268, 26.1025, 10.0, state)
        assertEquals(listOf(GeofenceChange("g1", GeofenceTransition.ENTER)), ch); state = s
        // 160 m away: outside radius but within hysteresis -> no change
        val lat160 = 44.4268 + 160.0 / 111_195.0
        ev.evaluate(listOf(home), lat160, 26.1025, 10.0, state).let { (c, st) -> assertTrue(c.isEmpty()); state = st }
        // 200 m away -> EXIT
        val lat200 = 44.4268 + 200.0 / 111_195.0
        ev.evaluate(listOf(home), lat200, 26.1025, 10.0, state).let { (c, st) ->
            assertEquals(listOf(GeofenceChange("g1", GeofenceTransition.EXIT)), c); state = st
        }
        // 160 m again -> stays outside (must be within radius to re-enter)
        ev.evaluate(listOf(home), lat160, 26.1025, 10.0, state).let { (c, _) -> assertTrue(c.isEmpty()) }
    }

    @Test
    fun `first fix outside produces no event and inaccurate fixes are ignored`() {
        val (c1, s1) = ev.evaluate(listOf(home), 45.0, 26.0, 10.0, emptyMap())
        assertTrue(c1.isEmpty()); assertEquals(false, s1["g1"])
        val (c2, s2) = ev.evaluate(listOf(home), 44.4268, 26.1025, 500.0, s1)
        assertTrue(c2.isEmpty()); assertEquals(s1, s2)
    }
}
