package app.custos.agent.domain

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ConsentGateTest {
    @Test
    fun `mapping matches the API table`() {
        val expected = mapOf(
            ActivityType.APP_USAGE to ConsentScope.APP_USAGE,
            ActivityType.APP_INSTALLED to ConsentScope.APP_INVENTORY,
            ActivityType.APP_REMOVED to ConsentScope.APP_INVENTORY,
            ActivityType.SESSION to ConsentScope.SESSIONS,
            ActivityType.USB to ConsentScope.USB,
            ActivityType.PRINT to ConsentScope.PRINT,
            ActivityType.FILE to ConsentScope.FILES,
            ActivityType.NETWORK to ConsentScope.NETWORK,
            ActivityType.WEB_VISIT to ConsentScope.WEB_HISTORY,
            ActivityType.BATTERY to ConsentScope.DEVICE_INFO,
            ActivityType.AGENT to ConsentScope.DEVICE_INFO,
            ActivityType.GEOFENCE to ConsentScope.LOCATION,
            ActivityType.POLICY_VIOLATION to ConsentScope.PARENTAL_CONTROLS,
        )
        assertEquals(ActivityType.entries.toSet(), expected.keys)
        expected.forEach { (t, s) -> assertEquals("$t", s, ConsentGate.requiredScope(t)) }
    }

    @Test
    fun `allows only consented types`() {
        val scopes = setOf(ConsentScope.DEVICE_INFO, ConsentScope.LOCATION)
        assertTrue(ConsentGate.allows(ActivityType.BATTERY, scopes))
        assertTrue(ConsentGate.allows(ActivityType.GEOFENCE, scopes))
        assertFalse(ConsentGate.allows(ActivityType.APP_USAGE, scopes))
        assertFalse(ConsentGate.allows(ActivityType.POLICY_VIOLATION, scopes))
        assertEquals(setOf(ActivityType.APP_USAGE, ActivityType.USB), ConsentGate.missing(listOf(ActivityType.APP_USAGE, ActivityType.USB, ActivityType.AGENT), scopes))
    }

    @Test
    fun `effective scopes intersect local and server and drop unsupported`() {
        val local = setOf(ConsentScope.DEVICE_INFO, ConsentScope.APP_USAGE, ConsentScope.LOCATION, ConsentScope.USB)
        assertEquals(setOf(ConsentScope.DEVICE_INFO, ConsentScope.APP_USAGE, ConsentScope.LOCATION), ConsentGate.effective(local, null))
        val server = setOf(ConsentScope.DEVICE_INFO, ConsentScope.LOCATION)
        assertEquals(server, ConsentGate.effective(local, server))
    }

    @Test
    fun `selection always contains DEVICE_INFO and no windows-only scope`() {
        val sel = ConsentGate.normaliseSelection(setOf(ConsentScope.SCREENSHOTS, ConsentScope.APP_USAGE))
        assertEquals(setOf(ConsentScope.DEVICE_INFO, ConsentScope.APP_USAGE), sel)
    }
}
