package app.custos.agent.sync

import app.custos.agent.data.api.CommandDto
import app.custos.agent.domain.ConsentScope
import app.custos.agent.domain.UsageSession
import app.custos.agent.domain.Violation
import app.custos.agent.domain.ViolationRule
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class EventFactoryAndCommandRouterTest {
    @Test
    fun `event data contains exactly the contract fields`() {
        val u = EventFactory.appUsage(UsageSession("com.android.chrome", 0, 1_500_000), "Chrome")
        assertEquals("APP_USAGE", u.type)
        assertEquals(setOf("packageName", "appName", "durationSec"), u.data.keys)
        assertEquals(1500, u.data["durationSec"]!!.jsonPrimitive.content.toInt())
        assertEquals("1970-01-01T00:25:00.000Z", u.endedAt)

        assertEquals(setOf("level", "charging"), EventFactory.battery(1.2, true, 0).data.keys)
        assertEquals("1.0", EventFactory.battery(1.2, true, 0).data["level"]!!.jsonPrimitive.content)

        val v = EventFactory.policyViolation(Violation(ViolationRule.LIMIT_REACHED, "x", "d", "k"), 0)
        assertEquals(setOf("rule", "packageName", "detail"), v.data.keys)
        assertEquals(v.clientEventId, EventFactory.policyViolation(Violation(ViolationRule.LIMIT_REACHED, "x", "d", "k"), 99).clientEventId)

        assertEquals(setOf("geofenceId", "transition"), EventFactory.geofence("g", "ENTER", 0).data.keys)
        val a = EventFactory.agent("STARTED", null, 0)
        assertEquals(setOf("kind"), a.data.keys)
        assertNull(a.endedAt)

        val l = EventFactory.location(95.0, 200.0, null, null, null, 0, app.custos.agent.domain.LocationSource.FUSED)
        assertEquals(90.0, l.latitude, 0.0)
        assertEquals(180.0, l.longitude, 0.0)
        assertTrue(EventFactory.dataSizeOk(u.data))
    }

    private fun cmd(type: String, payload: kotlinx.serialization.json.JsonObject = buildJsonObject { }, expires: String? = null) =
        CommandDto("id", type, payload, null, expires)

    @Test
    fun `command routing respects consent and permission`() {
        val all = setOf(ConsentScope.DEVICE_INFO, ConsentScope.LOCATION)
        assertEquals(CommandAction.SyncNow, CommandRouter.route(cmd("SYNC_NOW"), all, true, 0))
        assertEquals(CommandAction.RefreshPolicy, CommandRouter.route(cmd("REFRESH_POLICY"), all, true, 0))
        assertEquals(CommandAction.LocateNow, CommandRouter.route(cmd("LOCATE_NOW"), all, true, 0))
        assertTrue(CommandRouter.route(cmd("LOCATE_NOW"), setOf(ConsentScope.DEVICE_INFO), true, 0) is CommandAction.Reject)
        assertTrue(CommandRouter.route(cmd("LOCATE_NOW"), all, false, 0) is CommandAction.Reject)
        assertTrue(CommandRouter.route(cmd("CAPTURE_SCREENSHOT"), all, true, 0) is CommandAction.Reject)
        assertTrue(CommandRouter.route(cmd("FOO"), all, true, 0) is CommandAction.Reject)
        assertEquals(
            CommandAction.ShowMessage("Hi", "Body"),
            CommandRouter.route(cmd("SHOW_MESSAGE", buildJsonObject { put("title", "Hi"); put("body", "Body") }), all, true, 0),
        )
        assertTrue(CommandRouter.route(cmd("SHOW_MESSAGE"), all, true, 0) is CommandAction.Reject)
        assertTrue(CommandRouter.route(cmd("SYNC_NOW", expires = "2020-01-01T00:00:00.000Z"), all, true, System.currentTimeMillis()) is CommandAction.Reject)
    }
}
